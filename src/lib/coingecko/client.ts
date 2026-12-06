/**
 * The live CoinGecko client.
 *
 * It issues the eight calls declared in `endpoints.ts` for one mint and returns a `TokenBundle`.
 * Three rules shape the whole file:
 *
 * - **The key is a header, never a URL.** It goes in `x-cg-pro-api-key`, it is never appended to a
 *   query string, and every string that leaves this module — recorded endpoint and error text
 *   alike — is run through `redactSecrets` before it is stored.
 * - **A failed call is data, not an exception.** `fetchTokenBundle` resolves unless something is
 *   wrong with the arguments themselves. One dead endpoint costs one part of a record.
 * - **No invented values.** A call that fails yields `data: null` and a reason. Nothing is
 *   defaulted to zero or to an empty object, because a reader cannot tell a real zero from a
 *   fabricated one.
 */

import {
  buildEndpoint,
  getEndpoint,
  MissingEndpointInputError,
  SKIPPED_ENDPOINT_PATHS,
  type EndpointContext,
  type EndpointSpec,
} from './endpoints';
import type {
  CoinDataResponse,
  EndpointResult,
  OnchainHoldersChartResponse,
  OnchainPoolLiquidityEventsResponse,
  OnchainTokenDataResponse,
  OnchainTokenInfoResponse,
  OnchainTokenTradesResponse,
  OnchainTopHoldersResponse,
  OnchainTopPoolsResponse,
  TokenBundle,
  TokenSource,
} from './types';

/** Default API base. Pro host only: the key header this client sends is the pro one. */
export const DEFAULT_BASE_URL = 'https://pro-api.coingecko.com/api/v3';

/** Default on-chain network slug. */
export const DEFAULT_NETWORK = 'solana';

/** The header the API key is sent in. Deliberately the only place the key appears. */
export const API_KEY_HEADER = 'x-cg-pro-api-key';

/**
 * The header a CoinGecko Demo key is sent in, with its matching base URL.
 *
 * Kept here so the pairing is documented in one place: a Demo key sent to the Pro host, or a Pro
 * key sent to the public host, fails with an unhelpful 401 that looks like a bad key.
 */
export const DEMO_API_KEY_HEADER = 'x-cg-demo-api-key';
export const DEMO_BASE_URL = 'https://api.coingecko.com/api/v3';

/** What a redacted secret is replaced with, in endpoints and in error text. */
export const REDACTED = '[redacted]';

/** How many calls may be in flight at once by default. */
export const DEFAULT_CONCURRENCY = 4;

/** First retry waits roughly this long; later ones double it. */
export const DEFAULT_BACKOFF_BASE_MS = 250;

/** Backoff is never allowed past this, however many retries are configured. */
export const DEFAULT_BACKOFF_CAP_MS = 8_000;

/** How much of an error response body is kept in the recorded reason. */
const ERROR_BODY_SNIPPET = 200;

/** Query parameter names that have ever carried a CoinGecko key; stripped if they turn up. */
const KEY_QUERY_PARAMS = ['x_cg_pro_api_key', 'x_cg_demo_api_key', 'api_key', 'apikey'];

/** A sleep, so tests can run the retry path without waiting. Resolves after `ms`. */
export type SleepFn = (ms: number) => Promise<void>;

/** Construction options. Everything but the key has a sensible default. */
export interface CoinGeckoClientOptions {
  /** The CoinGecko Pro API key. Sent as a header; never logged, never put in a URL. */
  apiKey: string;
  /**
   * Header the key is sent in. Defaults to {@link API_KEY_HEADER}, which is what a Pro or
   * Analyst key uses; a Demo key uses {@link DEMO_API_KEY_HEADER} and {@link DEMO_BASE_URL}.
   */
  apiKeyHeader?: string;
  /** API base, no trailing slash needed. Defaults to {@link DEFAULT_BASE_URL}. */
  baseUrl?: string;
  /** On-chain network slug. Defaults to `solana`. */
  network?: string;
  /** `fetch` to use. Injected by tests; defaults to the global. */
  fetchImpl?: typeof fetch;
  /** Retries after the first attempt, for 429 and 5xx only. Defaults to 2. */
  maxRetries?: number;
  /** Per-attempt timeout, enforced with an `AbortController`. Defaults to 10s. */
  timeoutMs?: number;
  /** Clock, used for `fetchedAt` and durations. Injected by tests. */
  now?: () => Date;
  /** Delay used between retries. Injected by tests so the retry path runs instantly. */
  sleep?: SleepFn;
  /** Jitter source in `[0, 1)`. Injected by tests to make backoff deterministic. */
  random?: () => number;
  /** How many calls may be in flight at once. Defaults to 4. */
  concurrency?: number;
  /** Base backoff in ms, doubled per retry. Defaults to 250. */
  backoffBaseMs?: number;
  /** Upper bound on a single backoff wait. Defaults to 8000. */
  backoffCapMs?: number;
}

/**
 * Remove anything key-shaped from a string that is about to be stored or shown.
 *
 * Two passes: the literal key, wherever it appears, and any of the query parameters CoinGecko
 * accepts a key in, in case a key ever reached a URL by another route. Called on both the
 * recorded endpoint and every error message. It does not sanitise anything else — it is a
 * credential filter, not an HTML escaper.
 */
export function redactSecrets(text: string, apiKey: string): string {
  let out = text;
  if (apiKey.length > 0) out = out.split(apiKey).join(REDACTED);
  for (const param of KEY_QUERY_PARAMS) {
    out = out.replace(new RegExp(`([?&]${param}=)[^&\\s]*`, 'gi'), `$1${REDACTED}`);
  }
  return out;
}

/**
 * A concurrency gate: run at most `limit` tasks at a time, in call order.
 *
 * Returned as a function so heterogeneous calls can be wrapped individually and handed to
 * `Promise.all`, which keeps each result's own type. Fair enough for eight calls; it is not a
 * priority queue.
 */
export function createGate(limit: number): <T>(task: () => Promise<T>) => Promise<T> {
  const max = Math.max(1, Math.floor(limit));
  let active = 0;
  const waiting: Array<() => void> = [];

  const release = (): void => {
    active -= 1;
    const next = waiting.shift();
    if (next) next();
  };

  return async <T>(task: () => Promise<T>): Promise<T> => {
    // Re-check after waking: another waiter may have taken the slot first.
    while (active >= max) {
      await new Promise<void>((resolve) => {
        waiting.push(resolve);
      });
    }
    active += 1;
    try {
      return await task();
    } finally {
      release();
    }
  };
}

/** True for the only two classes of failure worth repeating: rate limiting and server faults. */
/**
 * Does a failure mean the upstream does not track this data, rather than that something broke?
 *
 * CoinGecko answers `400 Liquidity events are not tracked for this network or DEX` for pools on
 * DEXes it does not index — on Solana, everything except pumpswap at the time of writing. That is
 * a coverage fact, not a fault: nothing failed, retrying cannot help, and the data does not exist
 * to be had. Recording it as an error would put a `source-call-failed` caveat on the majority of
 * tokens and train a reader to ignore the one signal that is supposed to mean something went
 * wrong.
 */
export function isNotTracked(status: number | null, error: string): boolean {
  return status === 400 && /\bnot tracked\b/i.test(error);
}

export function isRetryableStatus(status: number): boolean {
  return status === 429 || (status >= 500 && status <= 599);
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function messageOf(cause: unknown): string {
  if (cause instanceof Error) return cause.message || cause.name;
  return String(cause);
}

/**
 * The live `TokenSource`.
 *
 * One instance can serve many captures; it holds no per-capture state. It does not cache, and it
 * does not validate response bodies beyond parsing them as JSON — shaping and `null`-filling are
 * the normaliser's job, so that the raw response and the record stay separable.
 */
export class CoinGeckoClient implements TokenSource {
  readonly dataSource = 'live' as const;

  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly network: string;
  private readonly fetchImpl: typeof fetch;
  private readonly maxRetries: number;
  private readonly timeoutMs: number;
  private readonly now: () => Date;
  private readonly sleep: SleepFn;
  private readonly random: () => number;
  private readonly concurrency: number;
  private readonly apiKeyHeader: string;
  private readonly backoffBaseMs: number;
  private readonly backoffCapMs: number;

  constructor(options: CoinGeckoClientOptions) {
    if (!options.apiKey) throw new Error('CoinGeckoClient requires an apiKey');
    this.apiKey = options.apiKey;
    this.baseUrl = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, '');
    this.apiKeyHeader = options.apiKeyHeader?.trim() || API_KEY_HEADER;
    this.network = options.network ?? DEFAULT_NETWORK;
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch;
    this.maxRetries = options.maxRetries ?? 2;
    this.timeoutMs = options.timeoutMs ?? 10_000;
    this.now = options.now ?? (() => new Date());
    this.sleep = options.sleep ?? defaultSleep;
    this.random = options.random ?? Math.random;
    this.concurrency = options.concurrency ?? DEFAULT_CONCURRENCY;
    this.backoffBaseMs = options.backoffBaseMs ?? DEFAULT_BACKOFF_BASE_MS;
    this.backoffCapMs = options.backoffCapMs ?? DEFAULT_BACKOFF_CAP_MS;
  }

  /**
   * Issue all eight calls for one mint and return a complete bundle.
   *
   * Two waves. The six unconditional calls go first, under the concurrency gate. Then the two
   * conditional ones, which need an answer from the first wave: liquidity events need the largest
   * pool's address, and listed-coin data needs the token's CoinGecko id. When the first wave did
   * not supply what they need, they come back `ok: false` and `skipped: true` with the reason,
   * rather than being guessed at or quietly dropped.
   *
   * Resolves even if every call fails. It rejects only for a programming error, never for an
   * upstream one.
   */
  async fetchTokenBundle(mint: string): Promise<TokenBundle> {
    const ctx: EndpointContext = { network: this.network, address: mint };
    const gate = createGate(this.concurrency);

    const [tokenData, tokenInfo, topPools, topHolders, holdersChart, trades] = await Promise.all([
      gate(() => this.call<OnchainTokenDataResponse>(getEndpoint('onchain.token_data'), ctx)),
      gate(() => this.call<OnchainTokenInfoResponse>(getEndpoint('onchain.token_info'), ctx)),
      gate(() => this.call<OnchainTopPoolsResponse>(getEndpoint('onchain.top_pools'), ctx)),
      gate(() => this.call<OnchainTopHoldersResponse>(getEndpoint('onchain.top_holders'), ctx)),
      gate(() => this.call<OnchainHoldersChartResponse>(getEndpoint('onchain.holders_chart'), ctx)),
      gate(() => this.call<OnchainTokenTradesResponse>(getEndpoint('onchain.trades'), ctx)),
    ]);

    const coingeckoId = readCoingeckoId(tokenData.data);
    const poolAddress = readTopPoolAddress(topPools.data, this.network);
    const dependentCtx: EndpointContext = { ...ctx, coingeckoId, poolAddress };

    const liquidityEventsSpec = getEndpoint('onchain.pool_liquidity_events');
    const coinDataSpec = getEndpoint('coins.data');

    const [liquidityEvents, coinData] = await Promise.all([
      poolAddress
        ? gate(() =>
            this.call<OnchainPoolLiquidityEventsResponse>(liquidityEventsSpec, dependentCtx),
          )
        : Promise.resolve(
            this.skipped<OnchainPoolLiquidityEventsResponse>(
              liquidityEventsSpec,
              topPools.ok
                ? 'skipped: onchain.top_pools returned no pool to ask about'
                : 'skipped: onchain.top_pools failed, so no pool address was available',
            ),
          ),
      coingeckoId
        ? gate(() => this.call<CoinDataResponse>(coinDataSpec, dependentCtx))
        : Promise.resolve(
            this.skipped<CoinDataResponse>(
              coinDataSpec,
              tokenData.ok
                ? 'skipped: the token has no CoinGecko id, so there is no listed coin to read'
                : 'skipped: onchain.token_data failed, so no CoinGecko id was available',
            ),
          ),
    ]);

    return {
      tokenData,
      tokenInfo,
      topPools,
      topHolders,
      holdersChart,
      trades,
      liquidityEvents,
      coinData,
    };
  }

  /**
   * A result for a call that was deliberately not made.
   *
   * `endpoint` stays an unresolved template, because printing a concrete URL would suggest a
   * request that never happened. Always `ok: false`, `data: null`, `httpStatus: null`.
   */
  private skipped<T>(spec: EndpointSpec, reason: string): EndpointResult<T> {
    return {
      key: spec.key,
      endpoint: SKIPPED_ENDPOINT_PATHS[spec.key] ?? spec.key,
      ok: false,
      data: null,
      httpStatus: null,
      error: reason,
      fetchedAt: this.now().toISOString(),
      durationMs: 0,
      skipped: true,
    };
  }

  /**
   * Make one call, with retries, and return its result.
   *
   * Retries happen only for HTTP 429 and 5xx. A timeout, a DNS failure, a 404 or a malformed body
   * are all reported on the first attempt: repeating them would cost latency and change nothing.
   * Each attempt gets its own `AbortController`, so a stalled connection cannot outlive its
   * budget and the attempt after it starts clean.
   */
  private async call<T>(spec: EndpointSpec, ctx: EndpointContext): Promise<EndpointResult<T>> {
    const started = this.now().getTime();
    let endpoint: string;
    try {
      endpoint = redactSecrets(buildEndpoint(spec, ctx), this.apiKey);
    } catch (cause) {
      // Only reachable if a conditional call is issued without its dependency — a bug here, not
      // an upstream failure, so it is reported as a result rather than thrown at the caller.
      const reason = cause instanceof MissingEndpointInputError ? cause.message : messageOf(cause);
      return {
        key: spec.key,
        endpoint: SKIPPED_ENDPOINT_PATHS[spec.key] ?? spec.key,
        ok: false,
        data: null,
        httpStatus: null,
        error: redactSecrets(reason, this.apiKey),
        fetchedAt: this.now().toISOString(),
        durationMs: 0,
        skipped: true,
      };
    }

    const url = `${this.baseUrl}${endpoint}`;
    let lastStatus: number | null = null;
    let lastError = 'no attempt was made';

    for (let attempt = 0; attempt <= this.maxRetries; attempt += 1) {
      const outcome = await this.attempt<T>(url);

      if (outcome.kind === 'ok') {
        return {
          key: spec.key,
          endpoint,
          ok: true,
          data: outcome.data,
          httpStatus: outcome.status,
          error: null,
          fetchedAt: this.now().toISOString(),
          durationMs: Math.max(0, this.now().getTime() - started),
        };
      }

      lastStatus = outcome.status;
      lastError = redactSecrets(outcome.error, this.apiKey);

      const retryable = outcome.status !== null && isRetryableStatus(outcome.status);
      if (!retryable || attempt === this.maxRetries) break;
      await this.sleep(this.backoffFor(attempt, outcome.retryAfterMs));
    }

    return {
      key: spec.key,
      endpoint,
      ok: false,
      data: null,
      httpStatus: lastStatus,
      error: lastError,
      fetchedAt: this.now().toISOString(),
      durationMs: Math.max(0, this.now().getTime() - started),
      // Not tracked upstream is a gap in coverage, not a failed call, and the record says so.
      ...(isNotTracked(lastStatus, lastError) ? { skipped: true } : {}),
    };
  }

  /**
   * Exponential backoff with jitter, capped.
   *
   * The wait is a random point in the lower half-to-full window of `base * 2^attempt`, which
   * spreads a burst of retries instead of lining them up. A `Retry-After` header wins when the
   * server sent one, because it is better information than our guess, still capped.
   */
  private backoffFor(attempt: number, retryAfterMs: number | null): number {
    if (retryAfterMs !== null && retryAfterMs >= 0) {
      return Math.min(retryAfterMs, this.backoffCapMs);
    }
    const ceiling = Math.min(this.backoffBaseMs * 2 ** attempt, this.backoffCapMs);
    return Math.round(ceiling / 2 + this.random() * (ceiling / 2));
  }

  /** One HTTP attempt: timeout, status check and JSON parse, with no retry logic of its own. */
  private async attempt<T>(url: string): Promise<AttemptOutcome<T>> {
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, this.timeoutMs);

    try {
      const response = await this.fetchImpl(url, {
        method: 'GET',
        headers: { [this.apiKeyHeader]: this.apiKey, accept: 'application/json' },
        signal: controller.signal,
      });

      const status = response.status;
      const bodyText = await response.text();

      if (!response.ok) {
        const snippet = bodyText.slice(0, ERROR_BODY_SNIPPET).replace(/\s+/g, ' ').trim();
        return {
          kind: 'error',
          status,
          error: snippet
            ? `HTTP ${status} ${response.statusText || ''}`.trim() + `: ${snippet}`
            : `HTTP ${status} ${response.statusText || ''}`.trim(),
          retryAfterMs: parseRetryAfter(response.headers.get('retry-after')),
        };
      }

      try {
        return { kind: 'ok', status, data: JSON.parse(bodyText) as T };
      } catch (cause) {
        return {
          kind: 'error',
          status,
          error: `response was not valid JSON: ${messageOf(cause)}`,
          retryAfterMs: null,
        };
      }
    } catch (cause) {
      if (timedOut) {
        return {
          kind: 'error',
          status: null,
          error: `timed out after ${this.timeoutMs}ms`,
          retryAfterMs: null,
        };
      }
      return {
        kind: 'error',
        status: null,
        error: `request failed: ${messageOf(cause)}`,
        retryAfterMs: null,
      };
    } finally {
      clearTimeout(timer);
    }
  }
}

/** Internal result of a single HTTP attempt. */
type AttemptOutcome<T> =
  | { kind: 'ok'; status: number; data: T }
  | { kind: 'error'; status: number | null; error: string; retryAfterMs: number | null };

/** `Retry-After` in seconds, converted to ms. `null` when absent or not a number of seconds. */
function parseRetryAfter(value: string | null): number | null {
  if (!value) return null;
  const seconds = Number(value.trim());
  if (!Number.isFinite(seconds) || seconds < 0) return null;
  return Math.round(seconds * 1000);
}

/**
 * The token's CoinGecko id from a token-data response, or `null`.
 *
 * `null` is the normal answer for the long tail. An empty string counts as absent, so a blank
 * field cannot turn into a request for `/coins/`.
 */
export function readCoingeckoId(data: OnchainTokenDataResponse | null): string | null {
  const id = data?.data?.attributes?.coingecko_coin_id;
  return typeof id === 'string' && id.trim().length > 0 ? id : null;
}

/**
 * The address of the first pool in a top-pools response, or `null`.
 *
 * Prefers `attributes.address`. Falls back to the resource id, which is prefixed with the network
 * slug (`solana_<address>`), and strips that prefix. Returns `null` rather than a half-parsed
 * value, so the liquidity-events call is skipped instead of being sent a wrong address.
 */
export function readTopPoolAddress(
  data: OnchainTopPoolsResponse | null,
  network: string,
): string | null {
  const first = data?.data?.[0];
  if (!first) return null;
  const address = first.attributes?.address;
  if (typeof address === 'string' && address.trim().length > 0) return address;
  const id = first.id;
  if (typeof id !== 'string' || id.trim().length === 0) return null;
  const prefix = `${network}_`;
  return id.startsWith(prefix) ? id.slice(prefix.length) || null : id;
}

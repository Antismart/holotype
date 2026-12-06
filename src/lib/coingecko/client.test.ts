import { describe, expect, it } from 'vitest';

import {
  API_KEY_HEADER,
  CoinGeckoClient,
  createGate,
  isNotTracked,
  isRetryableStatus,
  readCoingeckoId,
  readTopPoolAddress,
  REDACTED,
  redactSecrets,
  type CoinGeckoClientOptions,
} from './client';
import type { EndpointKey } from './endpoints';
import type { EndpointResult, TokenBundle } from './types';

const KEY = 'CG-testkey-do-not-use-0000';
const MINT = 'HoLotypeSpecimenTokencMefPcy3UGJCvqexAAG8zNw';
const POOL_A = 'HoLoPooLAaaQtAqFFahPaNqAjdJTpC1ttky8DKi4DJd7';
const POOL_B = 'HoLoPooLBbbSJyzhedFTUU8p5rkhjvRULF49jc5Jb5PD';

/** Which call a URL belongs to. Ordered so the more specific suffixes win. */
function keyOf(url: string): EndpointKey {
  if (url.includes('/liquidity_events')) return 'onchain.pool_liquidity_events';
  if (url.includes('/top_holders')) return 'onchain.top_holders';
  if (url.includes('/holders_chart')) return 'onchain.holders_chart';
  if (url.includes('/trades')) return 'onchain.trades';
  if (url.includes('/pools')) return 'onchain.top_pools';
  if (url.includes('/info')) return 'onchain.token_info';
  if (url.includes('/coins/')) return 'coins.data';
  return 'onchain.token_data';
}

type Reply =
  | { status: number; body?: unknown; rawBody?: string; headers?: Record<string, string> }
  | { throws: string }
  | { hang: true }
  | { slowMs: number };

const OK_TOKEN_DATA = {
  data: { attributes: { address: MINT, name: 'Specimen', coingecko_coin_id: null } },
};
const OK_TOP_POOLS = {
  data: [
    { id: `solana_${POOL_A}`, attributes: { address: POOL_A } },
    { id: `solana_${POOL_B}`, attributes: { address: POOL_B } },
  ],
};

const DEFAULT_PLAN: Partial<Record<EndpointKey, Reply[]>> = {
  'onchain.token_data': [{ status: 200, body: OK_TOKEN_DATA }],
  'onchain.top_pools': [{ status: 200, body: OK_TOP_POOLS }],
};

interface FakeFetch {
  fetchImpl: typeof fetch;
  /** Every request made, in order. */
  calls: Array<{ url: string; apiKeyHeader: string | null }>;
  /** Attempts per call key. */
  counts: Map<EndpointKey, number>;
  /** Highest number of requests in flight at once. */
  maxInFlight: number;
}

/**
 * A `fetch` that answers from a plan instead of the network.
 *
 * A key's plan is consumed one reply per attempt; once exhausted the last reply repeats, so
 * "fails forever" is a single-element plan.
 */
function makeFetch(
  plan: Partial<Record<EndpointKey, Reply[]>> = DEFAULT_PLAN,
  fallback: Reply = { status: 200, body: { data: {} } },
): FakeFetch {
  const state: FakeFetch = {
    calls: [],
    counts: new Map(),
    maxInFlight: 0,
    fetchImpl: async (input, init) => {
      const url = String(input);
      const key = keyOf(url);
      const attempt = state.counts.get(key) ?? 0;
      state.counts.set(key, attempt + 1);
      state.calls.push({
        url,
        apiKeyHeader: new Headers(init?.headers).get(API_KEY_HEADER),
      });
      inFlight += 1;
      state.maxInFlight = Math.max(state.maxInFlight, inFlight);
      try {
        const replies = plan[key];
        const reply =
          replies && replies.length > 0
            ? (replies[Math.min(attempt, replies.length - 1)] ?? fallback)
            : fallback;

        if ('throws' in reply) throw new Error(reply.throws);
        if ('hang' in reply) {
          return await new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => {
              reject(new Error('This operation was aborted'));
            });
          });
        }
        if ('slowMs' in reply) {
          await new Promise((resolve) => setTimeout(resolve, reply.slowMs));
          return new Response(JSON.stringify({ data: {} }), { status: 200 });
        }
        const body =
          'rawBody' in reply && reply.rawBody !== undefined
            ? reply.rawBody
            : JSON.stringify(reply.body ?? {});
        return new Response(body, { status: reply.status, headers: reply.headers });
      } finally {
        inFlight -= 1;
      }
    },
  };
  let inFlight = 0;
  return state;
}

function client(
  fake: FakeFetch,
  overrides: Partial<CoinGeckoClientOptions> = {},
): { instance: CoinGeckoClient; sleeps: number[] } {
  const sleeps: number[] = [];
  const instance = new CoinGeckoClient({
    apiKey: KEY,
    fetchImpl: fake.fetchImpl,
    sleep: async (ms) => {
      sleeps.push(ms);
    },
    random: () => 0,
    now: () => new Date('2026-12-02T09:41:07.000Z'),
    timeoutMs: 50,
    ...overrides,
  });
  return { instance, sleeps };
}

function allResults(bundle: TokenBundle): Array<EndpointResult<unknown>> {
  return [
    bundle.tokenData,
    bundle.tokenInfo,
    bundle.topPools,
    bundle.topHolders,
    bundle.holdersChart,
    bundle.trades,
    bundle.liquidityEvents,
    bundle.coinData,
  ];
}

describe('redactSecrets', () => {
  it('replaces the literal key wherever it appears', () => {
    expect(redactSecrets(`error for ${KEY} at ${KEY}`, KEY)).toBe(
      `error for ${REDACTED} at ${REDACTED}`,
    );
  });

  it('strips every query parameter a CoinGecko key has been accepted in', () => {
    const text =
      'https://x/y?x_cg_pro_api_key=abc&a=1 and ?X_CG_DEMO_API_KEY=def&b=2 and ?api_key=ghi';
    const out = redactSecrets(text, 'unused-key');
    expect(out).not.toContain('abc');
    expect(out).not.toContain('def');
    expect(out).not.toContain('ghi');
    expect(out).toContain('a=1');
    expect(out).toContain('b=2');
  });

  it('leaves text without a credential untouched', () => {
    expect(redactSecrets('HTTP 404 Not Found', KEY)).toBe('HTTP 404 Not Found');
  });
});

describe('isRetryableStatus', () => {
  it('is true only for rate limiting and server faults', () => {
    expect([429, 500, 502, 503, 599].map(isRetryableStatus)).toEqual([
      true,
      true,
      true,
      true,
      true,
    ]);
    expect([200, 304, 400, 401, 403, 404, 422, 600].map(isRetryableStatus)).toEqual([
      false,
      false,
      false,
      false,
      false,
      false,
      false,
      false,
    ]);
  });
});

describe('createGate', () => {
  it('runs at most the given number of tasks at a time', async () => {
    const gate = createGate(2);
    let inFlight = 0;
    let max = 0;
    await Promise.all(
      Array.from({ length: 8 }, () =>
        gate(async () => {
          inFlight += 1;
          max = Math.max(max, inFlight);
          await new Promise((resolve) => setTimeout(resolve, 1));
          inFlight -= 1;
        }),
      ),
    );
    expect(max).toBe(2);
  });
});

describe('CoinGeckoClient construction', () => {
  it('refuses to be built without an api key', () => {
    expect(() => new CoinGeckoClient({ apiKey: '' })).toThrow(/requires an apiKey/);
  });

  it('reports itself as a live source', () => {
    expect(new CoinGeckoClient({ apiKey: KEY }).dataSource).toBe('live');
  });
});

describe('the api key', () => {
  it('goes in the x-cg-pro-api-key header on every request', async () => {
    const fake = makeFetch();
    await client(fake).instance.fetchTokenBundle(MINT);
    expect(fake.calls.length).toBeGreaterThan(0);
    for (const call of fake.calls) {
      expect(call.apiKeyHeader).toBe(KEY);
    }
  });

  it('never appears in a requested URL', async () => {
    const fake = makeFetch();
    await client(fake).instance.fetchTokenBundle(MINT);
    for (const call of fake.calls) {
      expect(call.url).not.toContain(KEY);
      expect(call.url.toLowerCase()).not.toContain('api_key');
      expect(call.url.toLowerCase()).not.toContain('x_cg');
    }
  });

  it('never appears in a recorded endpoint string', async () => {
    const fake = makeFetch();
    const bundle = await client(fake).instance.fetchTokenBundle(MINT);
    for (const result of allResults(bundle)) {
      expect(result.endpoint).not.toContain(KEY);
      expect(result.endpoint.toLowerCase()).not.toContain('api_key');
      expect(result.endpoint.toLowerCase()).not.toContain('x_cg');
    }
  });

  it('is redacted out of an error body that echoes it back', async () => {
    const fake = makeFetch({
      ...DEFAULT_PLAN,
      'onchain.token_info': [
        { status: 401, rawBody: `{"error":"invalid key ${KEY} for this plan"}` },
      ],
    });
    const bundle = await client(fake).instance.fetchTokenBundle(MINT);
    expect(bundle.tokenInfo.ok).toBe(false);
    expect(bundle.tokenInfo.error).not.toContain(KEY);
    expect(bundle.tokenInfo.error).toContain(REDACTED);
  });

  it('is redacted out of a transport error that mentions it', async () => {
    const fake = makeFetch({
      ...DEFAULT_PLAN,
      'onchain.trades': [{ throws: `connect ECONNREFUSED while sending ${KEY}` }],
    });
    const bundle = await client(fake).instance.fetchTokenBundle(MINT);
    expect(bundle.trades.ok).toBe(false);
    expect(bundle.trades.error).not.toContain(KEY);
    expect(bundle.trades.error).toContain(REDACTED);
  });
});

describe('retrying', () => {
  it('retries a 429 and then succeeds', async () => {
    const fake = makeFetch({
      ...DEFAULT_PLAN,
      'onchain.token_info': [
        { status: 429, rawBody: '{"status":{"error_message":"throttled"}}' },
        { status: 200, body: { data: { attributes: { gt_score: 54.3 } } } },
      ],
    });
    const { instance } = client(fake);
    const bundle = await instance.fetchTokenBundle(MINT);

    expect(fake.counts.get('onchain.token_info')).toBe(2);
    expect(bundle.tokenInfo.ok).toBe(true);
    expect(bundle.tokenInfo.httpStatus).toBe(200);
    expect(bundle.tokenInfo.error).toBeNull();
    expect(bundle.tokenInfo.data).toEqual({ data: { attributes: { gt_score: 54.3 } } });
  });

  it('retries a 503 and then succeeds', async () => {
    const fake = makeFetch({
      ...DEFAULT_PLAN,
      'onchain.top_holders': [{ status: 503 }, { status: 200, body: { data: { id: 'h' } } }],
    });
    const bundle = await client(fake).instance.fetchTokenBundle(MINT);
    expect(fake.counts.get('onchain.top_holders')).toBe(2);
    expect(bundle.topHolders.ok).toBe(true);
  });

  it('does not retry a 404', async () => {
    const fake = makeFetch({
      ...DEFAULT_PLAN,
      'onchain.token_info': [{ status: 404, rawBody: '{"errors":[{"status":"404"}]}' }],
    });
    const { instance, sleeps } = client(fake);
    const bundle = await instance.fetchTokenBundle(MINT);

    expect(fake.counts.get('onchain.token_info')).toBe(1);
    expect(sleeps).toEqual([]);
    expect(bundle.tokenInfo.ok).toBe(false);
    expect(bundle.tokenInfo.httpStatus).toBe(404);
    expect(bundle.tokenInfo.data).toBeNull();
    expect(bundle.tokenInfo.error).toMatch(/HTTP 404/);
  });

  it('does not retry a 401', async () => {
    const fake = makeFetch({ ...DEFAULT_PLAN, 'onchain.holders_chart': [{ status: 401 }] });
    const fakeResult = await client(fake).instance.fetchTokenBundle(MINT);
    expect(fake.counts.get('onchain.holders_chart')).toBe(1);
    expect(fakeResult.holdersChart.httpStatus).toBe(401);
  });

  it('gives up after maxRetries and reports the last status', async () => {
    const fake = makeFetch({ ...DEFAULT_PLAN, 'onchain.trades': [{ status: 429 }] });
    const { instance, sleeps } = client(fake, { maxRetries: 2 });
    const bundle = await instance.fetchTokenBundle(MINT);

    expect(fake.counts.get('onchain.trades')).toBe(3);
    expect(sleeps).toHaveLength(2);
    expect(bundle.trades.ok).toBe(false);
    expect(bundle.trades.httpStatus).toBe(429);
  });

  it('backs off exponentially, jittered within the window', async () => {
    const fake = makeFetch({ ...DEFAULT_PLAN, 'onchain.trades': [{ status: 500 }] });
    const floor = client(fake, { maxRetries: 2, backoffBaseMs: 200, random: () => 0 });
    await floor.instance.fetchTokenBundle(MINT);
    expect(floor.sleeps).toEqual([100, 200]);

    const fake2 = makeFetch({ ...DEFAULT_PLAN, 'onchain.trades': [{ status: 500 }] });
    const ceiling = client(fake2, {
      maxRetries: 2,
      backoffBaseMs: 200,
      random: () => 0.999999,
    });
    await ceiling.instance.fetchTokenBundle(MINT);
    expect(ceiling.sleeps).toEqual([200, 400]);
  });

  it('caps the backoff', async () => {
    const fake = makeFetch({ ...DEFAULT_PLAN, 'onchain.trades': [{ status: 500 }] });
    const { instance, sleeps } = client(fake, {
      maxRetries: 3,
      backoffBaseMs: 1_000,
      backoffCapMs: 1_500,
      random: () => 0.999999,
    });
    await instance.fetchTokenBundle(MINT);
    expect(Math.max(...sleeps)).toBeLessThanOrEqual(1_500);
  });

  it('prefers the server Retry-After when one is sent', async () => {
    const fake = makeFetch({
      ...DEFAULT_PLAN,
      'onchain.trades': [
        { status: 429, headers: { 'retry-after': '2' } },
        { status: 200, body: { data: [] } },
      ],
    });
    const { instance, sleeps } = client(fake);
    await instance.fetchTokenBundle(MINT);
    expect(sleeps).toEqual([2_000]);
  });
});

describe('timeouts', () => {
  it('aborts a stalled request, reports it and does not retry', async () => {
    const fake = makeFetch({ ...DEFAULT_PLAN, 'onchain.trades': [{ hang: true }] });
    const { instance, sleeps } = client(fake, { timeoutMs: 15 });
    const bundle = await instance.fetchTokenBundle(MINT);

    expect(bundle.trades.ok).toBe(false);
    expect(bundle.trades.httpStatus).toBeNull();
    expect(bundle.trades.error).toBe('timed out after 15ms');
    expect(fake.counts.get('onchain.trades')).toBe(1);
    expect(sleeps).toEqual([]);
  });

  it('lets a request that finishes inside the budget through', async () => {
    const fake = makeFetch({ ...DEFAULT_PLAN, 'onchain.trades': [{ slowMs: 5 }] });
    const bundle = await client(fake, { timeoutMs: 200 }).instance.fetchTokenBundle(MINT);
    expect(bundle.trades.ok).toBe(true);
  });
});

describe('a bundle with failures in it', () => {
  it('is still complete when one endpoint dies', async () => {
    const fake = makeFetch({
      ...DEFAULT_PLAN,
      'onchain.top_holders': [{ status: 503, rawBody: 'upstream unavailable' }],
    });
    const bundle = await client(fake).instance.fetchTokenBundle(MINT);

    expect(allResults(bundle)).toHaveLength(8);
    expect(bundle.topHolders.ok).toBe(false);
    expect(bundle.topHolders.data).toBeNull();
    expect(bundle.topHolders.error).toMatch(/upstream unavailable/);
    expect(bundle.tokenData.ok).toBe(true);
    expect(bundle.tokenInfo.ok).toBe(true);
    expect(bundle.topPools.ok).toBe(true);
    expect(bundle.holdersChart.ok).toBe(true);
    expect(bundle.trades.ok).toBe(true);
    expect(bundle.liquidityEvents.ok).toBe(true);
  });

  it('is still complete when every endpoint dies', async () => {
    const fake = makeFetch({}, { status: 500, rawBody: 'everything is on fire' });
    const bundle = await client(fake, { maxRetries: 0 }).instance.fetchTokenBundle(MINT);

    const results = allResults(bundle);
    expect(results).toHaveLength(8);
    for (const result of results) {
      expect(result.ok).toBe(false);
      expect(result.data).toBeNull();
      expect(result.error).not.toBeNull();
    }
    expect(bundle.coinData.skipped).toBe(true);
    expect(bundle.liquidityEvents.skipped).toBe(true);
  });

  it('reports a body that is not JSON without retrying', async () => {
    const fake = makeFetch({
      ...DEFAULT_PLAN,
      'onchain.trades': [{ status: 200, rawBody: '<html>gateway</html>' }],
    });
    const fakeBundle = await client(fake).instance.fetchTokenBundle(MINT);
    expect(fake.counts.get('onchain.trades')).toBe(1);
    expect(fakeBundle.trades.ok).toBe(false);
    expect(fakeBundle.trades.httpStatus).toBe(200);
    expect(fakeBundle.trades.error).toMatch(/not valid JSON/);
  });

  it('stamps every result with the key, a fetchedAt and a duration', async () => {
    const fake = makeFetch();
    const bundle = await client(fake).instance.fetchTokenBundle(MINT);
    for (const result of allResults(bundle)) {
      expect(result.key).toMatch(/^(onchain|coins)\./);
      expect(result.fetchedAt).toBe('2026-12-02T09:41:07.000Z');
      expect(result.durationMs).toBeGreaterThanOrEqual(0);
    }
  });
});

describe('the conditional listed-coin call', () => {
  it('is skipped when the token has no CoinGecko id', async () => {
    const fake = makeFetch();
    const bundle = await client(fake).instance.fetchTokenBundle(MINT);

    expect(bundle.coinData.ok).toBe(false);
    expect(bundle.coinData.skipped).toBe(true);
    expect(bundle.coinData.data).toBeNull();
    expect(bundle.coinData.httpStatus).toBeNull();
    expect(bundle.coinData.error).toMatch(/no CoinGecko id/);
    expect(bundle.coinData.endpoint).toBe('/coins/{coingecko_id}');
    expect(fake.calls.some((call) => call.url.includes('/coins/'))).toBe(false);
  });

  it('is skipped when the token-data call itself failed', async () => {
    const fake = makeFetch({ ...DEFAULT_PLAN, 'onchain.token_data': [{ status: 404 }] });
    const bundle = await client(fake, { maxRetries: 0 }).instance.fetchTokenBundle(MINT);
    expect(bundle.coinData.skipped).toBe(true);
    expect(bundle.coinData.error).toMatch(/onchain\.token_data failed/);
  });

  it('is made when the token has a CoinGecko id', async () => {
    const fake = makeFetch({
      ...DEFAULT_PLAN,
      'onchain.token_data': [
        {
          status: 200,
          body: { data: { attributes: { coingecko_coin_id: 'specimen-coin' } } },
        },
      ],
      'coins.data': [{ status: 200, body: { id: 'specimen-coin', name: 'Specimen' } }],
    });
    const bundle = await client(fake).instance.fetchTokenBundle(MINT);

    expect(bundle.coinData.ok).toBe(true);
    expect(bundle.coinData.skipped).toBeUndefined();
    expect(bundle.coinData.endpoint).toMatch(/^\/coins\/specimen-coin\?/);
    expect(bundle.coinData.data).toEqual({ id: 'specimen-coin', name: 'Specimen' });
    expect(fake.calls.some((call) => call.url.includes('/coins/specimen-coin'))).toBe(true);
  });

  it('treats a blank CoinGecko id as no id at all', async () => {
    const fake = makeFetch({
      ...DEFAULT_PLAN,
      'onchain.token_data': [
        { status: 200, body: { data: { attributes: { coingecko_coin_id: '  ' } } } },
      ],
    });
    const bundle = await client(fake).instance.fetchTokenBundle(MINT);
    expect(bundle.coinData.skipped).toBe(true);
    expect(fake.calls.some((call) => call.url.includes('/coins/'))).toBe(false);
  });
});

describe('the conditional liquidity-events call', () => {
  it('asks about the first pool the pools call returned', async () => {
    const fake = makeFetch();
    const bundle = await client(fake).instance.fetchTokenBundle(MINT);

    expect(bundle.liquidityEvents.ok).toBe(true);
    expect(bundle.liquidityEvents.endpoint).toBe(
      `/onchain/networks/solana/pools/${POOL_A}/liquidity_events`,
    );
    const call = fake.calls.find((candidate) => candidate.url.includes('/liquidity_events'));
    expect(call?.url).toContain(POOL_A);
    expect(call?.url).not.toContain(POOL_B);
  });

  it('is skipped when the token has no pools', async () => {
    const fake = makeFetch({
      ...DEFAULT_PLAN,
      'onchain.top_pools': [{ status: 200, body: { data: [] } }],
    });
    const bundle = await client(fake).instance.fetchTokenBundle(MINT);

    expect(bundle.liquidityEvents.ok).toBe(false);
    expect(bundle.liquidityEvents.skipped).toBe(true);
    expect(bundle.liquidityEvents.error).toMatch(/no pool to ask about/);
    expect(fake.calls.some((candidate) => candidate.url.includes('/liquidity_events'))).toBe(false);
  });

  it('is skipped when the pools call failed', async () => {
    const fake = makeFetch({ ...DEFAULT_PLAN, 'onchain.top_pools': [{ status: 500 }] });
    const bundle = await client(fake, { maxRetries: 0 }).instance.fetchTokenBundle(MINT);
    expect(bundle.liquidityEvents.skipped).toBe(true);
    expect(bundle.liquidityEvents.error).toMatch(/onchain\.top_pools failed/);
  });
});

describe('concurrency', () => {
  it('keeps at most the configured number of calls in flight', async () => {
    const fake = makeFetch({}, { slowMs: 5 });
    await client(fake, { concurrency: 2, timeoutMs: 500 }).instance.fetchTokenBundle(MINT);
    expect(fake.maxInFlight).toBe(2);
    expect(fake.calls.length).toBeGreaterThanOrEqual(6);
  });

  it('issues the six independent calls before the two dependent ones', async () => {
    const fake = makeFetch(DEFAULT_PLAN, { slowMs: 2 });
    await client(fake, { concurrency: 8, timeoutMs: 500 }).instance.fetchTokenBundle(MINT);
    const order = fake.calls.map((call) => keyOf(call.url));
    const dependentAt = order.indexOf('onchain.pool_liquidity_events');
    expect(dependentAt).toBeGreaterThanOrEqual(6);
  });
});

describe('reading the dependent inputs out of a response', () => {
  it('finds a CoinGecko id, and reports its absence as null', () => {
    expect(readCoingeckoId({ data: { attributes: { coingecko_coin_id: 'abc' } } })).toBe('abc');
    expect(readCoingeckoId({ data: { attributes: { coingecko_coin_id: null } } })).toBeNull();
    expect(readCoingeckoId({ data: { attributes: {} } })).toBeNull();
    expect(readCoingeckoId({})).toBeNull();
    expect(readCoingeckoId(null)).toBeNull();
  });

  it('prefers the pool address attribute', () => {
    expect(
      readTopPoolAddress(
        { data: [{ id: `solana_${POOL_B}`, attributes: { address: POOL_A } }] },
        'solana',
      ),
    ).toBe(POOL_A);
  });

  it('falls back to the resource id with the network prefix stripped', () => {
    expect(readTopPoolAddress({ data: [{ id: `solana_${POOL_A}` }] }, 'solana')).toBe(POOL_A);
    expect(readTopPoolAddress({ data: [{ id: POOL_A }] }, 'solana')).toBe(POOL_A);
  });

  it('reports no pool rather than a half-parsed one', () => {
    expect(readTopPoolAddress({ data: [] }, 'solana')).toBeNull();
    expect(readTopPoolAddress({ data: [{}] }, 'solana')).toBeNull();
    expect(readTopPoolAddress({ data: [{ id: 'solana_' }] }, 'solana')).toBeNull();
    expect(readTopPoolAddress(null, 'solana')).toBeNull();
  });
});

describe('the header the key is sent in', () => {
  it('defaults to the Pro/Analyst header', async () => {
    const seen: Array<Record<string, string>> = [];
    const fetchImpl = (async (_url: string, init?: RequestInit) => {
      seen.push((init?.headers ?? {}) as Record<string, string>);
      return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });
    }) as unknown as typeof fetch;

    const client = new CoinGeckoClient({ apiKey: 'CG-secret', fetchImpl, maxRetries: 0 });
    await client.fetchTokenBundle('So11111111111111111111111111111111111111112');

    expect(seen.length).toBeGreaterThan(0);
    for (const headers of seen) {
      expect(headers['x-cg-pro-api-key']).toBe('CG-secret');
      expect(headers['x-cg-demo-api-key']).toBeUndefined();
    }
  });

  it('uses a configured header instead, for a Demo key', async () => {
    const seen: Array<Record<string, string>> = [];
    const fetchImpl = (async (_url: string, init?: RequestInit) => {
      seen.push((init?.headers ?? {}) as Record<string, string>);
      return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });
    }) as unknown as typeof fetch;

    const client = new CoinGeckoClient({
      apiKey: 'CG-demo-secret',
      apiKeyHeader: 'x-cg-demo-api-key',
      baseUrl: 'https://api.coingecko.com/api/v3',
      fetchImpl,
      maxRetries: 0,
    });
    await client.fetchTokenBundle('So11111111111111111111111111111111111111112');

    expect(seen.length).toBeGreaterThan(0);
    for (const headers of seen) {
      expect(headers['x-cg-demo-api-key']).toBe('CG-demo-secret');
      expect(headers['x-cg-pro-api-key']).toBeUndefined();
    }
  });

  it('keeps the key out of the URL whichever header is used', async () => {
    const urls: string[] = [];
    const fetchImpl = (async (url: string) => {
      urls.push(String(url));
      return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });
    }) as unknown as typeof fetch;

    const client = new CoinGeckoClient({
      apiKey: 'CG-demo-secret',
      apiKeyHeader: 'x-cg-demo-api-key',
      fetchImpl,
      maxRetries: 0,
    });
    const bundle = await client.fetchTokenBundle('So11111111111111111111111111111111111111112');

    expect(urls.length).toBeGreaterThan(0);
    for (const url of urls) expect(url).not.toContain('CG-demo-secret');
    expect(JSON.stringify(bundle)).not.toContain('CG-demo-secret');
  });
});

describe('data the upstream does not track', () => {
  const notTracked = {
    status: 400,
    body: {
      status: {
        error_code: 400,
        error_message: 'Liquidity events are not tracked for this network or DEX.',
      },
    },
  };

  it('records it as skipped, not as a failed call', async () => {
    const fake = makeFetch({
      ...DEFAULT_PLAN,
      'onchain.pool_liquidity_events': [notTracked],
    });
    const client = new CoinGeckoClient({ apiKey: KEY, fetchImpl: fake.fetchImpl, maxRetries: 0 });
    const bundle = await client.fetchTokenBundle(MINT);

    // Every Raydium and Orca pool answers this way. Treating it as a failure would put a
    // source-call-failed caveat on most records and devalue the one signal that should mean
    // something actually went wrong.
    expect(bundle.liquidityEvents.httpStatus).toBe(400);
    expect(bundle.liquidityEvents.ok).toBe(false);
    expect(bundle.liquidityEvents.skipped).toBe(true);
    expect(bundle.liquidityEvents.error).toMatch(/not tracked/i);
  });

  it('still treats other 400s as real failures', async () => {
    const fake = makeFetch({
      ...DEFAULT_PLAN,
      'onchain.pool_liquidity_events': [
        { status: 400, body: { status: { error_message: 'Invalid pool address' } } },
      ],
    });
    const client = new CoinGeckoClient({ apiKey: KEY, fetchImpl: fake.fetchImpl, maxRetries: 0 });
    const bundle = await client.fetchTokenBundle(MINT);

    expect(bundle.liquidityEvents.httpStatus).toBe(400);
    expect(bundle.liquidityEvents.ok).toBe(false);
    expect(bundle.liquidityEvents.skipped).toBeUndefined();
  });

  it('classifies by message and status together', () => {
    expect(isNotTracked(400, 'Liquidity events are not tracked for this network or DEX.')).toBe(
      true,
    );
    expect(isNotTracked(404, 'not tracked')).toBe(false);
    expect(isNotTracked(400, 'Invalid pool address')).toBe(false);
    expect(isNotTracked(null, 'not tracked')).toBe(false);
  });
});

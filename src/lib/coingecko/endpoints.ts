/**
 * The eight CoinGecko calls behind one record, declared in one place.
 *
 * Each spec says: the stable key that will appear in the record's `capture.sources`, which bundle
 * field it fills, the path and query to request, the plan tier it needs, whether it is
 * conditional, and which other call it depends on. The client walks this list; it does not build
 * URLs of its own. Adding or renaming a call is therefore a one-file change, and the record's
 * source keys cannot drift away from the calls that produced them.
 *
 * Two things are deliberately not here: the base URL and the API key. The key is a header, set
 * once by the client, so no path builder in this file can leak it into a query string.
 */

import type { TokenBundle } from './types';

/**
 * CoinGecko subscription tier a call needs, recorded so a 401 or 403 can be explained rather
 * than merely reported.
 *
 * These annotations are documentation, not enforcement — nothing in this module gates a call on
 * them, and a wrong annotation cannot change what is requested. They reflect CoinGecko's plan
 * matrix as understood when this module was written; the on-chain endpoints in particular have
 * moved between tiers, so treat them as a hint to check the current plan page, not as fact.
 */
export type PlanTier = 'analyst' | 'lite' | 'pro' | 'enterprise';

/** Stable call ids. These appear verbatim in `SourceCall.key` and must not be renamed. */
export type EndpointKey =
  | 'onchain.token_data'
  | 'onchain.token_info'
  | 'onchain.top_pools'
  | 'onchain.top_holders'
  | 'onchain.holders_chart'
  | 'onchain.trades'
  | 'onchain.pool_liquidity_events'
  | 'coins.data';

/**
 * Everything a path and query builder may read.
 *
 * `poolAddress` and `coingeckoId` are learned from earlier calls, which is why the two specs that
 * need them are marked conditional: they cannot be issued in the first wave.
 */
export interface EndpointContext {
  /** On-chain network slug, `solana` for this product. */
  network: string;
  /** The token mint. */
  address: string;
  /** Address of the pool to ask about, from the top-pools result. */
  poolAddress?: string | null;
  /** The token's CoinGecko id, from the token-data result. */
  coingeckoId?: string | null;
}

/** Raised when a spec is built without the input it depends on. Never thrown for a live call. */
export class MissingEndpointInputError extends Error {
  readonly key: EndpointKey;
  readonly missing: string;

  constructor(key: EndpointKey, missing: string) {
    super(`endpoint ${key} needs ${missing}, which was not available`);
    this.name = 'MissingEndpointInputError';
    this.key = key;
    this.missing = missing;
  }
}

/** One declared call. Immutable; the client reads it and never mutates it. */
export interface EndpointSpec {
  /** Stable id, recorded in the record. */
  readonly key: EndpointKey;
  /** Which `TokenBundle` property this call fills. */
  readonly field: keyof TokenBundle;
  /** One line on what the call is for, used in comments and error text, not in the record. */
  readonly describe: string;
  /** Plan tier the call is believed to need. Informational only — see `PlanTier`. */
  readonly planTier: PlanTier;
  /** True when the call is only issued if an earlier result supplies something. */
  readonly conditional: boolean;
  /** The call whose result this one needs, or `null` when it can be issued immediately. */
  readonly dependsOn: EndpointKey | null;
  /** Path below the API base, leading slash included. Throws if a dependency is missing. */
  readonly path: (ctx: EndpointContext) => string;
  /** Query parameters. Rendered in sorted order so the recorded endpoint string is stable. */
  readonly query: (ctx: EndpointContext) => Record<string, string>;
}

/** How many holders the top-holders call asks for; Solana's own ceiling is the same number. */
export const TOP_HOLDERS_LIMIT = 40;

/** How many trades the trades call asks for. */
export const TRADES_LIMIT = 50;

/** How many days of holder history the chart call asks for. */
export const HOLDERS_CHART_DAYS = 7;

function requirePoolAddress(key: EndpointKey, ctx: EndpointContext): string {
  if (!ctx.poolAddress) throw new MissingEndpointInputError(key, 'a pool address');
  return ctx.poolAddress;
}

function requireCoingeckoId(key: EndpointKey, ctx: EndpointContext): string {
  if (!ctx.coingeckoId) throw new MissingEndpointInputError(key, 'a CoinGecko coin id');
  return ctx.coingeckoId;
}

/**
 * The eight calls, in the order they are issued.
 *
 * The first six need nothing but the mint and go out together. The last two are conditional:
 * liquidity events need a pool address from `onchain.top_pools`, and listed-coin data needs the
 * CoinGecko id from `onchain.token_data` — a long-tail token usually has none, and then the call
 * is skipped and the record says so.
 */
export const ENDPOINTS: readonly EndpointSpec[] = [
  {
    key: 'onchain.token_data',
    field: 'tokenData',
    describe: 'on-chain token data: price, FDV, total pool reserve, 24h volume',
    planTier: 'analyst',
    conditional: false,
    dependsOn: null,
    path: (ctx) => `/onchain/networks/${ctx.network}/tokens/${ctx.address}`,
    query: () => ({ include: 'top_pools' }),
  },
  {
    key: 'onchain.token_info',
    field: 'tokenInfo',
    describe: 'on-chain token info: description, links, GT score, holder distribution',
    planTier: 'analyst',
    conditional: false,
    dependsOn: null,
    path: (ctx) => `/onchain/networks/${ctx.network}/tokens/${ctx.address}/info`,
    query: () => ({}),
  },
  {
    key: 'onchain.top_pools',
    field: 'topPools',
    describe: "the token's pools, largest first",
    planTier: 'analyst',
    conditional: false,
    dependsOn: null,
    path: (ctx) => `/onchain/networks/${ctx.network}/tokens/${ctx.address}/pools`,
    query: () => ({ page: '1', sort: 'h24_volume_usd_liquidity_desc' }),
  },
  {
    key: 'onchain.top_holders',
    field: 'topHolders',
    describe: 'top holders of the token, capped at 40 on Solana',
    planTier: 'enterprise',
    conditional: false,
    dependsOn: null,
    path: (ctx) => `/onchain/networks/${ctx.network}/tokens/${ctx.address}/top_holders`,
    query: () => ({ holders: String(TOP_HOLDERS_LIMIT) }),
  },
  {
    key: 'onchain.holders_chart',
    field: 'holdersChart',
    describe: 'holder count over time',
    planTier: 'enterprise',
    conditional: false,
    dependsOn: null,
    path: (ctx) => `/onchain/networks/${ctx.network}/tokens/${ctx.address}/holders_chart`,
    query: () => ({ days: String(HOLDERS_CHART_DAYS) }),
  },
  {
    key: 'onchain.trades',
    field: 'trades',
    describe: 'recent trades in the token, most recent first',
    planTier: 'pro',
    conditional: false,
    dependsOn: null,
    path: (ctx) => `/onchain/networks/${ctx.network}/tokens/${ctx.address}/trades`,
    query: () => ({ limit: String(TRADES_LIMIT) }),
  },
  {
    key: 'onchain.pool_liquidity_events',
    field: 'liquidityEvents',
    describe: 'liquidity added to and removed from the largest pool',
    planTier: 'enterprise',
    conditional: true,
    dependsOn: 'onchain.top_pools',
    path: (ctx) =>
      `/onchain/networks/${ctx.network}/pools/${requirePoolAddress(
        'onchain.pool_liquidity_events',
        ctx,
      )}/liquidity_events`,
    query: () => ({}),
  },
  {
    key: 'coins.data',
    field: 'coinData',
    describe: 'listed-coin data, for tokens that have a CoinGecko id',
    planTier: 'analyst',
    conditional: true,
    dependsOn: 'onchain.token_data',
    path: (ctx) => `/coins/${requireCoingeckoId('coins.data', ctx)}`,
    query: () => ({
      community_data: 'false',
      developer_data: 'false',
      localization: 'false',
      market_data: 'true',
      sparkline: 'false',
      tickers: 'false',
    }),
  },
];

/** The eight keys, in issue order. Handy for asserting a bundle is complete. */
export const ENDPOINT_KEYS: readonly EndpointKey[] = ENDPOINTS.map((spec) => spec.key);

/**
 * The path used in place of a real one when a conditional call is skipped.
 *
 * It is an unresolved template on purpose: nothing was requested, so showing a concrete URL would
 * imply a call that never happened.
 */
export const SKIPPED_ENDPOINT_PATHS: Readonly<Record<string, string>> = {
  'coins.data': '/coins/{coingecko_id}',
  'onchain.pool_liquidity_events':
    '/onchain/networks/{network}/pools/{pool_address}/liquidity_events',
};

/** Look a spec up by key. Throws on an unknown key rather than returning `undefined`. */
export function getEndpoint(key: EndpointKey): EndpointSpec {
  const spec = ENDPOINTS.find((candidate) => candidate.key === key);
  if (!spec) throw new Error(`unknown endpoint key: ${key}`);
  return spec;
}

/**
 * Render a spec's path and query into the string recorded as `SourceCall.endpoint`.
 *
 * Query keys are sorted and values percent-encoded, so the same inputs always produce the same
 * string — records of the same token stay byte-comparable. The API key is a header and is never
 * part of this string; see `client.ts` for the redaction that enforces that.
 */
export function buildEndpoint(spec: EndpointSpec, ctx: EndpointContext): string {
  const path = spec.path(ctx);
  const entries = Object.entries(spec.query(ctx)).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  if (entries.length === 0) return path;
  const search = entries
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`)
    .join('&');
  return `${path}?${search}`;
}

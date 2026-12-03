/**
 * The normaliser: eight CoinGecko responses plus one Solana mint read in, one `TokenRecord` out.
 *
 * This is the only place that decides what a record says, so it is the place the product's rules
 * are enforced in code:
 *
 * - **Pure and deterministic.** No clock, no randomness, no network, no dependence on object
 *   iteration order. The same inputs with the same `recordId` and `capturedAt` canonicalise to
 *   the same bytes and therefore the same hash, which is what makes a record verifiable at all.
 * - **Null, never zero.** A field whose source call failed, or whose value is absent or
 *   unreadable, is `null`. A `0` in a record means a source reported zero.
 * - **Read, never infer.** Figures are copied from whichever named source call reported them,
 *   following a documented precedence. The only arithmetic is the top-ten share, and only when
 *   the source does not publish it and every one of the ten shares is present.
 *
 * Upstream shapes are read defensively through the small accessors below rather than trusted,
 * because these responses are JSON from someone else's API: fields come and go, numbers arrive
 * as strings, and a shape change must produce `null` rather than a crash or a wrong number.
 */

import type { TokenBundle } from '@/lib/coingecko/types';
import type { MintReadResult } from '@/lib/solana/types';

import type {
  Caveat,
  ChainFacts,
  DataSource,
  HolderConcentration,
  HolderSnapshot,
  Iso8601,
  LiquidityEvent,
  MarketSnapshot,
  PoolSnapshot,
  QualitySignals,
  SourceCall,
  TokenIdentity,
  TokenRecord,
  TradeSnapshot,
} from './types';
import { computeCaveats, CAVEAT_THRESHOLDS } from './caveats';
import { toIso8601Utc } from './time';

/** Attribution carried by every record, and quoted by every citation. */
export const COINGECKO_ATTRIBUTION: TokenRecord['attribution'] = {
  provider: 'CoinGecko',
  url: 'https://www.coingecko.com',
  note: 'Data provided by CoinGecko',
};

/**
 * Caps on the list-shaped parts of a record.
 *
 * A record is stored, served and hashed as one document, so the unbounded lists are bounded.
 * Trades and liquidity events are the most recent N by timestamp; the holder-count chart keeps
 * its most recent N points. Nothing else is trimmed — pools and holders are kept in full, since
 * those are what the record is about.
 */
export const NORMALISE_LIMITS = {
  trades: 50,
  liquidityEvents: 50,
  holderCountHistory: 365,
} as const;

/** The shape of one entry in a `TokenBundle`, read structurally so the generics stay theirs. */
interface EndpointResultLike {
  key: string;
  endpoint: string;
  ok: boolean;
  data: unknown;
  httpStatus: number | null;
  error: string | null;
  fetchedAt: string;
  durationMs: number;
  /** Set by the CoinGecko client when a call was deliberately not made. */
  skipped?: boolean;
}

/** Fixed order of the eight CoinGecko calls, with the fallback `SourceCall.key` for each. */
const BUNDLE_ORDER: ReadonlyArray<readonly [keyof TokenBundle, string]> = [
  ['tokenData', 'coingecko.onchain.token_data'],
  ['tokenInfo', 'coingecko.onchain.token_info'],
  ['topPools', 'coingecko.onchain.top_pools'],
  ['topHolders', 'coingecko.onchain.top_holders'],
  ['holdersChart', 'coingecko.onchain.holders_chart'],
  ['trades', 'coingecko.onchain.trades'],
  ['liquidityEvents', 'coingecko.onchain.liquidity_events'],
  ['coinData', 'coingecko.coin_data'],
];

/** `SourceCall.key` used for the Solana mint account read. */
export const CHAIN_SOURCE_KEY = 'solana.mint_account';

/* ------------------------------------------------------------------ accessors */

function asObject(value: unknown): Record<string, unknown> | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

/** Walk a path of object keys, returning `undefined` as soon as the path leaves the data. */
function at(value: unknown, ...path: readonly string[]): unknown {
  let current: unknown = value;
  for (const key of path) {
    const object = asObject(current);
    if (object === null) return undefined;
    current = object[key];
  }
  return current;
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

/** A finite number from a number or a numeric string; `null` for anything else. */
function toFiniteNumber(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed === '' || !/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(trimmed)) return null;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

/** A non-negative integer, rounded only when the source sent an integral float. */
function toNonNegativeInt(value: unknown): number | null {
  const numeric = toFiniteNumber(value);
  if (numeric === null || numeric < 0) return null;
  const rounded = Math.round(numeric);
  return Number.isSafeInteger(rounded) ? rounded : null;
}

/** A non-empty trimmed string; `null` for anything else, including the empty string. */
function toText(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

/** Only absolute http(s) URLs survive, which also filters upstream placeholders like `missing.png`. */
function toHttpUrl(value: unknown): string | null {
  const text = toText(value);
  if (text === null) return null;
  return /^https?:\/\/[^\s]+$/i.test(text) ? text : null;
}

/**
 * A non-negative decimal string, so a token amount never passes through a float's rounding.
 *
 * A numeric string is kept verbatim. A number is accepted only when it can be written without an
 * exponent — an amount we cannot write exactly is recorded as `null` rather than approximated.
 */
function toDecimalString(value: unknown): string | null {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return /^\d+(?:\.\d+)?$/.test(trimmed) ? trimmed : null;
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value < 0) return null;
    if (Number.isInteger(value)) {
      return Number.isSafeInteger(value) ? String(value) : BigInt(value).toString();
    }
    const text = String(value);
    return /^\d+(?:\.\d+)?$/.test(text) ? text : null;
  }
  return null;
}

/** Base-unit supply: integral decimal string only. */
function toBaseUnitString(value: unknown): string | null {
  const decimal = toDecimalString(value);
  if (decimal === null) return null;
  return /^\d+$/.test(decimal) ? decimal : null;
}

/* --------------------------------------------------------- JSON:API unwrapping */

interface Resource {
  id: string | null;
  attributes: Record<string, unknown>;
  relationships: Record<string, unknown>;
}

const EMPTY_RESOURCE: Resource = { id: null, attributes: {}, relationships: {} };

function toResource(raw: unknown): Resource {
  const object = asObject(raw);
  if (object === null) return EMPTY_RESOURCE;
  const inner = asObject(object['data']) ?? object;
  const attributes = asObject(inner['attributes']);
  return {
    id: toText(inner['id']),
    attributes: attributes ?? (inner === object ? object : {}),
    relationships: asObject(inner['relationships']) ?? {},
  };
}

/** The `data` array of a JSON:API collection, or a bare array, as resources. */
function toCollection(raw: unknown): Resource[] {
  const object = asObject(raw);
  const list = Array.isArray(raw) ? raw : asArray(object?.['data']);
  return list.map((item) => {
    const inner = asObject(item);
    if (inner === null) return EMPTY_RESOURCE;
    return {
      id: toText(inner['id']),
      attributes: asObject(inner['attributes']) ?? inner,
      relationships: asObject(inner['relationships']) ?? {},
    };
  });
}

/** GeckoTerminal prefixes pool and token ids with the network: `solana_<address>`. */
function stripNetworkPrefix(id: string | null): string | null {
  if (id === null) return null;
  const parts = id.split('_');
  const last = parts[parts.length - 1];
  return toText(last ?? null);
}

/* ------------------------------------------------------------- source calls */

/**
 * Read one bundle entry structurally.
 *
 * Narrow boundary cast: `TokenBundle`'s per-endpoint payload types belong to the CoinGecko
 * module, and this module reads every payload as `unknown` anyway. Casting here, once, keeps the
 * normaliser independent of which response interface is attached to which endpoint.
 */
function endpointOf(bundle: TokenBundle, key: keyof TokenBundle): EndpointResultLike {
  return bundle[key] as unknown as EndpointResultLike;
}

/**
 * Status of one upstream call.
 *
 * `skipped` means the call was deliberately not made, which the CoinGecko client states with its
 * `skipped` flag; that flag is the authority. The two fallbacks behind it exist because the
 * distinction decides whether a caveat is raised, and a record must not accuse an endpoint of
 * failing when nobody asked it anything: the CoinGecko-wide coin endpoint is a skip when the
 * token has no CoinGecko id, and a result with no HTTP status and no reason was never attempted.
 * Everything else that did not succeed is an `error`, and so ends up in the caveats.
 */
function sourceStatus(
  result: EndpointResultLike,
  options: { isCoinData: boolean; hasCoingeckoId: boolean },
): SourceCall['status'] {
  if (result.ok) return 'ok';
  if (result.skipped === true) return 'skipped';
  if (options.isCoinData && !options.hasCoingeckoId) return 'skipped';
  if (result.httpStatus === null && (result.error === null || /skip/i.test(result.error))) {
    return 'skipped';
  }
  return 'error';
}

function toSourceCall(
  result: EndpointResultLike,
  fallbackKey: string,
  capturedAt: Iso8601,
  options: { isCoinData: boolean; hasCoingeckoId: boolean },
): SourceCall {
  const duration = toFiniteNumber(result.durationMs);
  const httpStatus = toFiniteNumber(result.httpStatus);
  return {
    key: toText(result.key) ?? fallbackKey,
    endpoint: toText(result.endpoint) ?? '',
    status: sourceStatus(result, options),
    httpStatus: httpStatus === null ? null : Math.trunc(httpStatus),
    error: toText(result.error),
    fetchedAt: toIso8601Utc(result.fetchedAt) ?? capturedAt,
    durationMs: duration !== null && duration >= 0 ? duration : 0,
  };
}

/**
 * The mint account read, recorded as a source call like any other.
 *
 * `ok` with no facts is treated as a failure: whatever happened upstream, this record has no
 * chain facts, and a reader must see why rather than find seven nulls with nothing to explain
 * them.
 */
function chainSourceCall(chain: MintReadResult, mint: string, capturedAt: Iso8601): SourceCall {
  const missingFacts = chain.ok && chain.facts === null;
  const duration = toFiniteNumber(chain.durationMs);
  return {
    key: CHAIN_SOURCE_KEY,
    endpoint: `getAccountInfo(${mint})`,
    status: chain.ok && !missingFacts ? 'ok' : 'error',
    httpStatus: null,
    error: missingFacts ? 'mint account read reported success with no facts' : toText(chain.error),
    fetchedAt: toIso8601Utc(chain.fetchedAt) ?? capturedAt,
    durationMs: duration !== null && duration >= 0 ? duration : 0,
  };
}

/* ------------------------------------------------------------------- sections */

function normaliseIdentity(
  mint: string,
  tokenData: Resource,
  tokenInfo: Resource,
  coin: Record<string, unknown>,
  coingeckoId: string | null,
  chainDecimals: number | null,
): TokenIdentity {
  const websites = [
    ...asArray(tokenInfo.attributes['websites']),
    ...asArray(at(coin, 'links', 'homepage')),
  ]
    .map(toHttpUrl)
    .filter((url): url is string => url !== null);

  const discordFromCoin =
    asArray(at(coin, 'links', 'chat_url'))
      .map(toHttpUrl)
      .find((url): url is string => url !== null && /discord/i.test(url)) ?? null;

  return {
    mint,
    network: 'solana',
    name:
      toText(tokenData.attributes['name']) ??
      toText(tokenInfo.attributes['name']) ??
      toText(coin['name']),
    symbol:
      toText(tokenData.attributes['symbol']) ??
      toText(tokenInfo.attributes['symbol']) ??
      toText(coin['symbol']),
    decimals: toNonNegativeInt(tokenData.attributes['decimals']) ?? chainDecimals,
    coingeckoId,
    imageUrl:
      toHttpUrl(tokenData.attributes['image_url']) ??
      toHttpUrl(tokenInfo.attributes['image_url']) ??
      toHttpUrl(at(coin, 'image', 'large')) ??
      toHttpUrl(at(coin, 'image', 'small')),
    description:
      toText(tokenInfo.attributes['description']) ?? toText(at(coin, 'description', 'en')),
    websites: [...new Set(websites)],
    socials: {
      twitter:
        toText(tokenInfo.attributes['twitter_handle']) ??
        toText(at(coin, 'links', 'twitter_screen_name')),
      telegram:
        toText(tokenInfo.attributes['telegram_handle']) ??
        toText(at(coin, 'links', 'telegram_channel_identifier')),
      discord: toHttpUrl(tokenInfo.attributes['discord_url']) ?? discordFromCoin,
    },
  };
}

function normaliseMarket(tokenData: Resource, coin: Record<string, unknown>): MarketSnapshot {
  const attributes = tokenData.attributes;
  return {
    priceUsd:
      toFiniteNumber(attributes['price_usd']) ??
      toFiniteNumber(at(coin, 'market_data', 'current_price', 'usd')),
    priceChange24hPct:
      toFiniteNumber(at(attributes, 'price_change_percentage', 'h24')) ??
      toFiniteNumber(at(coin, 'market_data', 'price_change_percentage_24h')),
    fdvUsd:
      toFiniteNumber(attributes['fdv_usd']) ??
      toFiniteNumber(at(coin, 'market_data', 'fully_diluted_valuation', 'usd')),
    marketCapUsd:
      toFiniteNumber(attributes['market_cap_usd']) ??
      toFiniteNumber(at(coin, 'market_data', 'market_cap', 'usd')),
    totalReserveUsd: toFiniteNumber(attributes['total_reserve_in_usd']),
    volume24hUsd:
      toFiniteNumber(at(attributes, 'volume_usd', 'h24')) ??
      toFiniteNumber(at(coin, 'market_data', 'total_volume', 'usd')),
  };
}

function normalisePools(resources: readonly Resource[]): PoolSnapshot[] {
  const pools: PoolSnapshot[] = [];
  for (const resource of resources) {
    const address =
      toText(resource.attributes['address']) ?? stripNetworkPrefix(resource.id) ?? null;
    if (address === null) continue;
    pools.push({
      address,
      name: toText(resource.attributes['name']),
      dex:
        toText(at(resource.relationships, 'dex', 'data', 'id')) ??
        toText(resource.attributes['dex_id']),
      reserveUsd: toFiniteNumber(resource.attributes['reserve_in_usd']),
      volume24hUsd: toFiniteNumber(at(resource.attributes, 'volume_usd', 'h24')),
      priceChange24hPct: toFiniteNumber(at(resource.attributes, 'price_change_percentage', 'h24')),
      createdAt: toIso8601Utc(resource.attributes['pool_created_at']),
    });
  }
  return pools;
}

function normaliseHolderList(topHolders: Resource): HolderSnapshot[] {
  const raw = asArray(topHolders.attributes['holders']);
  const holders: HolderSnapshot[] = [];
  raw.forEach((item, index) => {
    const object = asObject(item);
    if (object === null) return;
    const address = toText(object['address']) ?? toText(object['holder_address']);
    if (address === null) return;
    holders.push({
      rank: toNonNegativeInt(object['rank']) ?? index + 1,
      address,
      label: toText(object['label']),
      amount: toDecimalString(object['amount']) ?? toDecimalString(object['balance']),
      sharePct:
        toFiniteNumber(object['percentage']) ??
        toFiniteNumber(object['percentage_of_supply']) ??
        toFiniteNumber(object['share']),
    });
  });
  return holders;
}

function normaliseHolderHistory(holdersChart: Resource): Array<{ at: Iso8601; count: number }> {
  const raw = asArray(
    holdersChart.attributes['holders_chart'] ?? holdersChart.attributes['holders'],
  );
  const byTimestamp = new Map<Iso8601, number>();
  for (const item of raw) {
    let timestamp: unknown;
    let count: unknown;
    if (Array.isArray(item)) {
      timestamp = item[0];
      count = item[1];
    } else {
      const object = asObject(item);
      if (object === null) continue;
      timestamp = object['timestamp'] ?? object['at'] ?? object['time'];
      count = object['count'] ?? object['holders'] ?? object['value'];
    }
    const iso = toIso8601Utc(timestamp);
    const value = toNonNegativeInt(count);
    if (iso === null || value === null) continue;
    byTimestamp.set(iso, value);
  }
  return [...byTimestamp.entries()]
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
    .slice(-NORMALISE_LIMITS.holderCountHistory)
    .map(([timestamp, count]) => ({ at: timestamp, count }));
}

/**
 * Top-ten share: the published aggregate when there is one, otherwise the sum of the ten
 * published shares.
 *
 * The sum is only taken when all ten are present and finite, and when the list demonstrably
 * covers the top ten — a truncated or short list would otherwise produce a figure that reads as
 * a total but is not one.
 */
function computeTop10SharePct(
  published: unknown,
  holders: readonly HolderSnapshot[],
  holderCount: number | null,
): number | null {
  const reported = toFiniteNumber(published);
  if (reported !== null) return reported;

  const topTen = holders.slice(0, 10);
  const covers = holders.length >= 10 || (holderCount !== null && holderCount <= holders.length);
  if (!covers || topTen.length === 0) return null;
  let total = 0;
  for (const holder of topTen) {
    if (holder.sharePct === null) return null;
    total += holder.sharePct;
  }
  return total;
}

function normaliseHolders(
  topHolders: Resource,
  holdersChart: Resource,
  tokenInfo: Resource,
): HolderConcentration {
  const list = normaliseHolderList(topHolders);
  const history = normaliseHolderHistory(holdersChart);
  const lastPoint = history[history.length - 1];
  const holderCount =
    toNonNegativeInt(at(tokenInfo.attributes, 'holders', 'count')) ?? lastPoint?.count ?? null;

  return {
    holderCount,
    holderCountHistory: history,
    topHolders: list,
    topHoldersReturned: list.length,
    topHoldersCapped: list.length >= CAVEAT_THRESHOLDS.topHoldersListCap,
    top10SharePct: computeTop10SharePct(
      at(tokenInfo.attributes, 'holders', 'distribution_percentage', 'top_10'),
      list,
      holderCount,
    ),
  };
}

function tradeKind(value: unknown): TradeSnapshot['kind'] {
  const text = toText(value)?.toLowerCase();
  if (text === 'buy' || text === 'sell') return text;
  return 'unknown';
}

function normaliseTrades(resources: readonly Resource[]): TradeSnapshot[] {
  const trades: TradeSnapshot[] = [];
  for (const resource of resources) {
    const timestamp = toIso8601Utc(
      resource.attributes['block_timestamp'] ??
        resource.attributes['at'] ??
        resource.attributes['block_time'],
    );
    if (timestamp === null) continue;
    trades.push({
      at: timestamp,
      kind: tradeKind(resource.attributes['kind'] ?? resource.attributes['side']),
      amountUsd:
        toFiniteNumber(resource.attributes['volume_in_usd']) ??
        toFiniteNumber(resource.attributes['amount_usd']),
      priceUsd:
        toFiniteNumber(resource.attributes['price_to_in_usd']) ??
        toFiniteNumber(resource.attributes['price_usd']) ??
        toFiniteNumber(resource.attributes['price_from_in_usd']),
      txHash: toText(resource.attributes['tx_hash']) ?? toText(resource.attributes['signature']),
    });
  }
  return sortNewestFirst(trades).slice(0, NORMALISE_LIMITS.trades);
}

function liquidityKind(value: unknown): LiquidityEvent['kind'] {
  const text = toText(value)?.toLowerCase();
  if (text === 'add' || text === 'mint' || text === 'deposit') return 'add';
  if (text === 'remove' || text === 'burn' || text === 'withdraw') return 'remove';
  return 'unknown';
}

function normaliseLiquidityEvents(resources: readonly Resource[]): LiquidityEvent[] {
  const events: LiquidityEvent[] = [];
  for (const resource of resources) {
    const timestamp = toIso8601Utc(
      resource.attributes['block_timestamp'] ??
        resource.attributes['at'] ??
        resource.attributes['block_time'],
    );
    if (timestamp === null) continue;
    events.push({
      at: timestamp,
      kind: liquidityKind(resource.attributes['kind'] ?? resource.attributes['type']),
      amountUsd:
        toFiniteNumber(resource.attributes['amount_usd']) ??
        toFiniteNumber(resource.attributes['total_usd']) ??
        toFiniteNumber(resource.attributes['volume_in_usd']),
      poolAddress:
        toText(resource.attributes['pool_address']) ??
        stripNetworkPrefix(toText(at(resource.relationships, 'pool', 'data', 'id'))),
      txHash: toText(resource.attributes['tx_hash']) ?? toText(resource.attributes['signature']),
    });
  }
  return sortNewestFirst(events).slice(0, NORMALISE_LIMITS.liquidityEvents);
}

/**
 * Newest first, with the transaction hash as a tie-break.
 *
 * Upstream order is not guaranteed and two events can share a timestamp, so the order is fixed
 * here rather than inherited — a record whose list order varied would hash differently each time.
 */
function sortNewestFirst<T extends { at: Iso8601; txHash: string | null }>(items: T[]): T[] {
  return [...items].sort((a, b) => {
    if (a.at !== b.at) return a.at < b.at ? 1 : -1;
    const left = a.txHash ?? '';
    const right = b.txHash ?? '';
    return left < right ? -1 : left > right ? 1 : 0;
  });
}

function normaliseQuality(
  tokenInfo: Resource,
  pools: readonly PoolSnapshot[],
  poolsOk: boolean,
): QualitySignals {
  const rawDetails = asObject(tokenInfo.attributes['gt_score_details']);
  let details: Record<string, number | null> | null = null;
  if (rawDetails !== null) {
    details = {};
    for (const key of Object.keys(rawDetails).sort()) {
      details[key] = toFiniteNumber(rawDetails[key]);
    }
  }
  return {
    gtScore: toFiniteNumber(tokenInfo.attributes['gt_score']),
    gtScoreDetails: details,
    poolCount:
      toNonNegativeInt(tokenInfo.attributes['pool_count']) ?? (poolsOk ? pools.length : null),
  };
}

/** Chain facts, or all nulls when the mint read did not come back with any. */
function normaliseChain(chain: MintReadResult): ChainFacts {
  const facts = chain.ok ? chain.facts : null;
  if (facts === null) {
    return {
      programId: null,
      mintAuthority: null,
      freezeAuthority: null,
      supplyRaw: null,
      decimals: null,
      isInitialized: null,
      slot: null,
    };
  }
  return {
    programId: toText(facts.programId),
    mintAuthority: toText(facts.mintAuthority),
    freezeAuthority: toText(facts.freezeAuthority),
    supplyRaw: toBaseUnitString(facts.supplyRaw),
    decimals: toNonNegativeInt(facts.decimals),
    isInitialized: typeof facts.isInitialized === 'boolean' ? facts.isInitialized : null,
    slot: toNonNegativeInt(facts.slot),
  };
}

/* ---------------------------------------------------------------- entry point */

/** Everything the normaliser needs. Identifiers and timings are supplied, never derived here. */
export interface NormaliseInput {
  mint: string;
  recordId: string;
  capturedAt: Iso8601;
  dataSource: DataSource;
  durationMs: number;
  coingecko: TokenBundle;
  chain: MintReadResult;
}

/**
 * Build a `TokenRecord` from one capture's raw responses.
 *
 * Pure: it reads only `input`, and `recordId`, `capturedAt`, `dataSource` and `durationMs` are
 * passed in so that re-running a capture over stored raw responses reproduces the record exactly.
 * Caveats are computed last, from the finished record, so they describe what the record says
 * rather than what the inputs implied.
 */
export function normalise(input: NormaliseInput): TokenRecord {
  const bundle = input.coingecko;
  const mint = input.mint.trim();

  const tokenData = toResource(endpointOf(bundle, 'tokenData').data);
  const tokenInfo = toResource(endpointOf(bundle, 'tokenInfo').data);
  const topHolders = toResource(endpointOf(bundle, 'topHolders').data);
  const holdersChart = toResource(endpointOf(bundle, 'holdersChart').data);
  const coin = asObject(endpointOf(bundle, 'coinData').data) ?? {};
  const poolResources = toCollection(endpointOf(bundle, 'topPools').data);
  const tradeResources = toCollection(endpointOf(bundle, 'trades').data);
  const liquidityResources = toCollection(endpointOf(bundle, 'liquidityEvents').data);

  const coingeckoId =
    toText(tokenData.attributes['coingecko_coin_id']) ??
    toText(tokenInfo.attributes['coingecko_coin_id']) ??
    toText(coin['id']);

  const sources: SourceCall[] = BUNDLE_ORDER.map(([key, fallbackKey]) =>
    toSourceCall(endpointOf(bundle, key), fallbackKey, input.capturedAt, {
      isCoinData: key === 'coinData',
      hasCoingeckoId: coingeckoId !== null,
    }),
  );
  sources.push(chainSourceCall(input.chain, mint, input.capturedAt));

  const chainFacts = normaliseChain(input.chain);
  const pools = normalisePools(poolResources);

  const withoutCaveats: Omit<TokenRecord, 'caveats'> = {
    schema: 'holotype.record.v1',
    recordId: input.recordId,
    capturedAt: input.capturedAt,
    capture: {
      dataSource: input.dataSource,
      durationMs: input.durationMs,
      sources,
    },
    identity: normaliseIdentity(mint, tokenData, tokenInfo, coin, coingeckoId, chainFacts.decimals),
    market: normaliseMarket(tokenData, coin),
    pools,
    holders: normaliseHolders(topHolders, holdersChart, tokenInfo),
    trades: normaliseTrades(tradeResources),
    liquidityEvents: normaliseLiquidityEvents(liquidityResources),
    quality: normaliseQuality(tokenInfo, pools, endpointOf(bundle, 'topPools').ok),
    chain: chainFacts,
    attribution: { ...COINGECKO_ATTRIBUTION },
  };

  const caveats: Caveat[] = computeCaveats(withoutCaveats);
  return { ...withoutCaveats, caveats };
}

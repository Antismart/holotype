/**
 * Types for the CoinGecko side of a capture.
 *
 * Two layers live here:
 *
 * 1. `EndpointResult` / `TokenBundle` / `TokenSource` — the contract between this module and the
 *    normaliser. A bundle is always complete: eight results, one per call, each either carrying
 *    data or carrying the reason it does not.
 * 2. One response interface per endpoint, describing the JSON we expect back.
 *
 * The response interfaces are deliberately permissive: almost every field is optional, because
 * CoinGecko omits large parts of these payloads for tokens that are hours old — exactly the
 * tokens this product is for. They describe what we are prepared to read, not a guarantee of what
 * arrives. Nothing here validates: a response that does not match is simply read as missing
 * fields, and the normaliser turns missing into `null` rather than into a default.
 *
 * Union-typed enums (trade side, liquidity event kind) are typed as plain `string` here on
 * purpose. Upstream is free to add a value, and widening a union later is a breaking change for
 * every consumer; mapping a string to our own union is the normaliser's job.
 */

/**
 * The outcome of one upstream call: data if it worked, the reason if it did not.
 *
 * `ok: false` is a normal, expected outcome and never an exception — a single failed endpoint
 * degrades one part of a record instead of failing the capture. `endpoint` is the path and query
 * that were requested with the API key removed; it is safe to store and to display.
 */
export interface EndpointResult<T> {
  /** Stable call id, e.g. `onchain.token_data`. Matches `SourceCall.key` in the record. */
  key: string;
  /** Path and query as requested, API key stripped. Never contains a credential. */
  endpoint: string;
  ok: boolean;
  /** Parsed body on success, `null` on failure or skip. Never a partial or defaulted object. */
  data: T | null;
  /** HTTP status when a response was received, `null` on transport failure, timeout or skip. */
  httpStatus: number | null;
  /** Failure reason, `null` on success. Set, with an explanation, when a call was skipped. */
  error: string | null;
  /** When the attempt finished, ISO 8601 UTC. */
  fetchedAt: string;
  durationMs: number;
  /**
   * True when the call was deliberately not made, e.g. listed-coin data for a token that has no
   * CoinGecko id. A skipped result is always `ok: false`; this flag is what separates "we chose
   * not to ask" from "we asked and it failed", and maps to `SourceCall.status === 'skipped'`.
   * Absent means the call was attempted.
   */
  skipped?: boolean;
}

/**
 * The eight calls behind one record, keyed by what they describe rather than by URL.
 *
 * Property names are part of the cross-module contract and must not be renamed. Every property
 * is always present; emptiness is expressed inside the `EndpointResult`, never by omission.
 */
export interface TokenBundle {
  tokenData: EndpointResult<OnchainTokenDataResponse>;
  tokenInfo: EndpointResult<OnchainTokenInfoResponse>;
  topPools: EndpointResult<OnchainTopPoolsResponse>;
  topHolders: EndpointResult<OnchainTopHoldersResponse>;
  holdersChart: EndpointResult<OnchainHoldersChartResponse>;
  trades: EndpointResult<OnchainTokenTradesResponse>;
  liquidityEvents: EndpointResult<OnchainPoolLiquidityEventsResponse>;
  coinData: EndpointResult<CoinDataResponse>;
}

/**
 * Anything that can produce a `TokenBundle` for a mint.
 *
 * Implemented twice: against the live API and against checked-in fixtures. `dataSource` is
 * recorded in the record so a reader can always tell which one produced it. Implementations do
 * not throw for upstream failures; they report them inside the bundle.
 */
export interface TokenSource {
  readonly dataSource: 'live' | 'fixture';
  fetchTokenBundle(mint: string): Promise<TokenBundle>;
}

/* ------------------------------------------------------------------------------------------- *
 * Shared JSON:API fragments
 *
 * The on-chain endpoints answer in a JSON:API-shaped envelope: a `data` member holding `id`,
 * `type` and `attributes`, optional `relationships` pointing at other resources by id, and an
 * optional top-level `included` array carrying those resources inline.
 * ------------------------------------------------------------------------------------------- */

/** A JSON:API resource pointer: a type and an id, no attributes. */
export interface ResourceIdentifier {
  id?: string;
  type?: string;
}

/** A relationship member, which may hold one pointer or a list of them. */
export interface RelationshipRef {
  data?: ResourceIdentifier | ResourceIdentifier[] | null;
}

/** A resource appearing in a top-level `included` array. Attributes are not narrowed. */
export interface IncludedResource {
  id?: string;
  type?: string;
  attributes?: Record<string, unknown>;
}

/* ------------------------------------------------------------------------------------------- *
 * 1. On-chain token data
 * ------------------------------------------------------------------------------------------- */

/**
 * Attributes of a token as the on-chain token endpoint reports them.
 *
 * Money and supply figures arrive as strings and are left as strings here, so that no precision
 * is lost before the normaliser decides what to do with them.
 */
export interface OnchainTokenAttributes {
  address?: string;
  name?: string | null;
  symbol?: string | null;
  decimals?: number | null;
  image_url?: string | null;
  /** The token's id on CoinGecko proper. `null` for the long tail that is only known on-chain. */
  coingecko_coin_id?: string | null;
  /** Supply in base units, decimal string. */
  total_supply?: string | null;
  /** Supply divided by 10^decimals, decimal string. */
  normalized_total_supply?: string | null;
  price_usd?: string | null;
  fdv_usd?: string | null;
  market_cap_usd?: string | null;
  /** Combined USD held across the token's pools — the figure that moves first when liquidity goes. */
  total_reserve_in_usd?: string | null;
  volume_usd?: { h24?: string | null } | null;
}

/** Response of the on-chain token endpoint. `included` carries the top pools when requested. */
export interface OnchainTokenDataResponse {
  data?: {
    id?: string;
    type?: string;
    attributes?: OnchainTokenAttributes;
    relationships?: { top_pools?: RelationshipRef | null } | null;
  } | null;
  included?: IncludedResource[] | null;
}

/* ------------------------------------------------------------------------------------------- *
 * 2. On-chain token info
 * ------------------------------------------------------------------------------------------- */

/** The holder-distribution block of the token info endpoint, in percent of supply. */
export interface OnchainHolderDistribution {
  top_10?: number | null;
  '11_30'?: number | null;
  '31_50'?: number | null;
  rest?: number | null;
}

/**
 * Attributes of the token info endpoint: the metadata and quality side of a token.
 *
 * `gt_score` and `gt_score_details` are GeckoTerminal's own figures. We pass them through and
 * label them as theirs; we neither reinterpret them nor build a score of our own.
 */
export interface OnchainTokenInfoAttributes {
  address?: string;
  name?: string | null;
  symbol?: string | null;
  decimals?: number | null;
  image_url?: string | null;
  coingecko_coin_id?: string | null;
  websites?: string[] | null;
  description?: string | null;
  discord_url?: string | null;
  telegram_handle?: string | null;
  twitter_handle?: string | null;
  categories?: string[] | null;
  gt_score?: number | null;
  gt_score_details?: Record<string, number | null> | null;
  /** Reported as a short string such as `yes` / `no`; the authoritative read is the mint account. */
  mint_authority?: string | null;
  /** Reported as a short string such as `yes` / `no`; the authoritative read is the mint account. */
  freeze_authority?: string | null;
  holders?: {
    count?: number | null;
    distribution_percentage?: OnchainHolderDistribution | null;
  } | null;
}

/** Response of the on-chain token info endpoint. */
export interface OnchainTokenInfoResponse {
  data?: {
    id?: string;
    type?: string;
    attributes?: OnchainTokenInfoAttributes;
  } | null;
}

/* ------------------------------------------------------------------------------------------- *
 * 3. Top pools for the token
 * ------------------------------------------------------------------------------------------- */

/** Attributes of one liquidity pool. Percentages are numbers; money arrives as strings. */
export interface OnchainPoolAttributes {
  address?: string;
  name?: string | null;
  base_token_price_usd?: string | null;
  quote_token_price_usd?: string | null;
  base_token_price_quote_token?: string | null;
  /** USD value held in the pool. */
  reserve_in_usd?: string | null;
  /** ISO 8601 timestamp of pool creation. */
  pool_created_at?: string | null;
  fdv_usd?: string | null;
  market_cap_usd?: string | null;
  price_change_percentage?: { m5?: string | null; h1?: string | null; h24?: string | null } | null;
  volume_usd?: { m5?: string | null; h1?: string | null; h24?: string | null } | null;
  transactions?: Record<
    string,
    { buys?: number | null; sells?: number | null; buyers?: number | null; sellers?: number | null }
  > | null;
}

/** One pool resource, with relationships naming its tokens and its DEX. */
export interface OnchainPoolResource {
  id?: string;
  type?: string;
  attributes?: OnchainPoolAttributes;
  relationships?: {
    base_token?: RelationshipRef | null;
    quote_token?: RelationshipRef | null;
    dex?: RelationshipRef | null;
  } | null;
}

/**
 * Response of the token's pools endpoint, newest-and-largest first per the `sort` query.
 *
 * The first element is what the liquidity-events call is asked about, so order matters.
 */
export interface OnchainTopPoolsResponse {
  data?: OnchainPoolResource[] | null;
  included?: IncludedResource[] | null;
}

/* ------------------------------------------------------------------------------------------- *
 * 4. Top holders
 * ------------------------------------------------------------------------------------------- */

/**
 * One entry of the top-holders list.
 *
 * `label` is whatever CoinGecko published, often `null`. We never add a label and never guess who
 * an address belongs to.
 */
export interface OnchainTopHolderEntry {
  address?: string;
  label?: string | null;
  /** Holding as a decimal string in whole tokens. */
  amount?: string | null;
  /** Share of supply in percent. */
  percentage?: string | number | null;
  rank?: number | null;
}

/** Response of the top-holders endpoint. Solana lists at most 40 holders. */
export interface OnchainTopHoldersResponse {
  data?: {
    id?: string;
    type?: string;
    attributes?: {
      holders?: OnchainTopHolderEntry[] | null;
      last_updated_at?: string | null;
    };
  } | null;
}

/* ------------------------------------------------------------------------------------------- *
 * 5. Holder-count chart
 * ------------------------------------------------------------------------------------------- */

/**
 * Response of the holder-count chart endpoint.
 *
 * Points are `[unixSeconds, count]` pairs. Typed as a nested array of `number | string` rather
 * than as a tuple because the count has been seen as both, and a tuple type would make a
 * perfectly readable response fail to typecheck.
 */
export interface OnchainHoldersChartResponse {
  data?: {
    id?: string;
    type?: string;
    attributes?: {
      holders_chart?: ReadonlyArray<ReadonlyArray<number | string>> | null;
    };
  } | null;
  meta?: Record<string, unknown> | null;
}

/* ------------------------------------------------------------------------------------------- *
 * 6. Token trades
 * ------------------------------------------------------------------------------------------- */

/** Attributes of one trade. `kind` is the upstream side label, left as a raw string. */
export interface OnchainTradeAttributes {
  block_number?: number | null;
  tx_hash?: string | null;
  tx_from_address?: string | null;
  from_token_amount?: string | null;
  to_token_amount?: string | null;
  price_from_in_currency_token?: string | null;
  price_to_in_currency_token?: string | null;
  price_from_in_usd?: string | null;
  price_to_in_usd?: string | null;
  /** ISO 8601 timestamp of the block. */
  block_timestamp?: string | null;
  /** Upstream side label, e.g. `buy` or `sell`. Mapped to our own union by the normaliser. */
  kind?: string | null;
  volume_in_usd?: string | null;
  from_token_address?: string | null;
}

/** Response of the token trades endpoint, most recent first. */
export interface OnchainTokenTradesResponse {
  data?: Array<{ id?: string; type?: string; attributes?: OnchainTradeAttributes }> | null;
}

/* ------------------------------------------------------------------------------------------- *
 * 7. Pool liquidity events
 * ------------------------------------------------------------------------------------------- */

/**
 * Attributes of one liquidity add or remove.
 *
 * This is the least firmly documented of the eight responses in the material this module was
 * written against, so the interface is wider than the others: two plausible spellings of the USD
 * amount are accepted and everything is optional. If upstream turns out to use a third name, the
 * normaliser reads `null` and the record says the figure was not available — it does not guess.
 */
export interface OnchainLiquidityEventAttributes {
  /** Upstream label, e.g. `add` / `remove` (also seen as `mint` / `burn`). Mapped, not trusted. */
  kind?: string | null;
  tx_hash?: string | null;
  tx_from_address?: string | null;
  block_number?: number | null;
  /** ISO 8601 timestamp of the block. */
  block_timestamp?: string | null;
  amount_usd?: string | null;
  /** Alternative spelling of the USD amount. */
  total_usd?: string | null;
  base_token_amount?: string | null;
  quote_token_amount?: string | null;
}

/** Response of the pool liquidity-events endpoint, most recent first. */
export interface OnchainPoolLiquidityEventsResponse {
  data?: Array<{
    id?: string;
    type?: string;
    attributes?: OnchainLiquidityEventAttributes;
    relationships?: { pool?: RelationshipRef | null } | null;
  }> | null;
}

/* ------------------------------------------------------------------------------------------- *
 * 8. Listed-coin data
 * ------------------------------------------------------------------------------------------- */

/** The market-data block of the listed-coin endpoint. Each figure is keyed by currency. */
export interface CoinMarketData {
  current_price?: Record<string, number | null> | null;
  market_cap?: Record<string, number | null> | null;
  fully_diluted_valuation?: Record<string, number | null> | null;
  total_volume?: Record<string, number | null> | null;
  price_change_percentage_24h?: number | null;
  total_supply?: number | string | null;
  circulating_supply?: number | string | null;
  last_updated?: string | null;
}

/**
 * Response of the listed-coin endpoint.
 *
 * Only reachable for a token that has a CoinGecko id; for everything else the call is skipped and
 * the record says so. This is the one endpoint of the eight that is not on-chain data.
 */
export interface CoinDataResponse {
  id?: string;
  symbol?: string | null;
  name?: string | null;
  asset_platform_id?: string | null;
  description?: Record<string, string | null> | null;
  links?: {
    homepage?: Array<string | null> | null;
    twitter_screen_name?: string | null;
    telegram_channel_identifier?: string | null;
    chat_url?: Array<string | null> | null;
    official_forum_url?: Array<string | null> | null;
  } | null;
  image?: { thumb?: string | null; small?: string | null; large?: string | null } | null;
  market_data?: CoinMarketData | null;
  detail_platforms?: Record<
    string,
    { decimal_place?: number | null; contract_address?: string | null }
  > | null;
  last_updated?: string | null;
}

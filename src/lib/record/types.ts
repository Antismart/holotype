/**
 * The shape of a Holotype record, version 1.
 *
 * A record is the single artefact this product exists to produce: what CoinGecko and the Solana
 * chain said about one token at one moment, written down in a form that can be hashed, anchored
 * and re-checked later. Every field is either a value traced to a named source call or `null`;
 * nothing here is inferred, scored or predicted.
 *
 * These declarations are a published contract. Adding an optional field is a minor change; the
 * meaning, name or type of an existing field is not, because changing one changes the hash of
 * every record ever captured. A breaking change gets a new schema id (`holotype.record.v2`) and
 * a new normaliser, so old records keep verifying.
 */

/** An instant in UTC, ISO 8601 with milliseconds, e.g. `2026-12-02T09:41:07.000Z`. */
export type Iso8601 = string;

/** The Solana clusters anchoring can target. */
export type SolanaCluster = 'mainnet-beta' | 'devnet' | 'testnet' | 'localnet';

/** Where a capture's data came from. `fixture` means checked-in synthetic data, not the API. */
export type DataSource = 'live' | 'fixture';

/**
 * One upstream call made while building a record, kept whether it succeeded or not.
 *
 * Recording failures is the point: a reader needs to know that the holder list is empty because
 * the endpoint returned 404, and not because the token has no holders.
 */
export interface SourceCall {
  /** Stable identifier for the call, e.g. `onchain.token_data`. Safe to rely on across versions. */
  key: string;
  /** The path and query that were requested, with any API key removed. */
  endpoint: string;
  status: 'ok' | 'error' | 'skipped';
  httpStatus: number | null;
  /** Human-readable failure reason. `null` when the call succeeded or was skipped. */
  error: string | null;
  fetchedAt: Iso8601;
  durationMs: number;
}

/** Who the token says it is. All of it is reported, none of it is verified by us. */
export interface TokenIdentity {
  mint: string;
  network: 'solana';
  name: string | null;
  symbol: string | null;
  decimals: number | null;
  /** The token's id on CoinGecko proper, or `null` when it is only known on-chain. */
  coingeckoId: string | null;
  imageUrl: string | null;
  description: string | null;
  websites: string[];
  socials: { twitter: string | null; telegram: string | null; discord: string | null };
}

/** Price and size figures as reported at capture time. */
export interface MarketSnapshot {
  priceUsd: number | null;
  priceChange24hPct: number | null;
  fdvUsd: number | null;
  marketCapUsd: number | null;
  /** Total value held in the token's pools, the figure that collapses first when liquidity goes. */
  totalReserveUsd: number | null;
  volume24hUsd: number | null;
}

/** One liquidity pool holding the token. */
export interface PoolSnapshot {
  address: string;
  name: string | null;
  dex: string | null;
  reserveUsd: number | null;
  volume24hUsd: number | null;
  priceChange24hPct: number | null;
  createdAt: Iso8601 | null;
}

/**
 * One entry in the top-holders list.
 *
 * `label` is carried through exactly as CoinGecko published it. We never add a label, and never
 * suggest which person or company an address belongs to.
 */
export interface HolderSnapshot {
  rank: number;
  address: string;
  label: string | null;
  /** Token amount as a decimal string. A string, not a number, so no precision is lost. */
  amount: string | null;
  sharePct: number | null;
}

/** How concentrated the token's ownership was at capture time. */
export interface HolderConcentration {
  holderCount: number | null;
  holderCountHistory: Array<{ at: Iso8601; count: number }>;
  topHolders: HolderSnapshot[];
  topHoldersReturned: number;
  /** True when the upstream list was cut short — Solana tops out at 40 holders. */
  topHoldersCapped: boolean;
  top10SharePct: number | null;
}

/** A single trade, as reported. */
export interface TradeSnapshot {
  at: Iso8601;
  kind: 'buy' | 'sell' | 'unknown';
  amountUsd: number | null;
  priceUsd: number | null;
  txHash: string | null;
}

/** Liquidity added to or removed from a pool. */
export interface LiquidityEvent {
  at: Iso8601;
  kind: 'add' | 'remove' | 'unknown';
  amountUsd: number | null;
  poolAddress: string | null;
  txHash: string | null;
}

/**
 * Third-party quality signals, passed through untouched.
 *
 * We report the GeckoTerminal score; we do not interpret it, weight it or build a score of our own.
 */
export interface QualitySignals {
  gtScore: number | null;
  gtScoreDetails: Record<string, number | null> | null;
  poolCount: number | null;
}

/**
 * Facts read straight off the mint account, which no API can soften.
 *
 * A live mint authority means more tokens can still be minted; a live freeze authority means
 * balances can be frozen. Both are stated, neither is judged.
 */
export interface ChainFacts {
  /** Owning program: SPL Token or Token-2022. */
  programId: string | null;
  mintAuthority: string | null;
  freezeAuthority: string | null;
  /** Supply in base units as a decimal string. */
  supplyRaw: string | null;
  decimals: number | null;
  isInitialized: boolean | null;
  slot: number | null;
}

export type CaveatSeverity = 'info' | 'notice' | 'warning';

/**
 * A caveat is a reading aid, not a verdict.
 *
 * `message` states what was observed and `evidence` gives the numbers behind it. Words like
 * "rug", "scam" or "fraud" never appear, and no caveat tells a reader what to do.
 */
export interface Caveat {
  /** Stable kebab-case code, e.g. `top-10-concentration`. */
  code: string;
  severity: CaveatSeverity;
  message: string;
  evidence: string;
}

/** A complete record: the hashed, anchored, citable unit of this product. */
export interface TokenRecord {
  schema: 'holotype.record.v1';
  /** Catalogue number, e.g. `HT-20261202-7KQ3F2`. Assigned before hashing and never reused. */
  recordId: string;
  capturedAt: Iso8601;
  capture: {
    dataSource: DataSource;
    durationMs: number;
    sources: SourceCall[];
  };
  identity: TokenIdentity;
  market: MarketSnapshot;
  pools: PoolSnapshot[];
  holders: HolderConcentration;
  trades: TradeSnapshot[];
  liquidityEvents: LiquidityEvent[];
  quality: QualitySignals;
  chain: ChainFacts;
  caveats: Caveat[];
  attribution: { provider: 'CoinGecko'; url: string; note: string };
}

/**
 * The on-chain anchor for a record's hash.
 *
 * `mode: 'none'` is a legitimate, fully-formed anchor: the hash was computed but deliberately not
 * broadcast. It exists so that running without a funded keypair degrades honestly instead of
 * pretending a transaction happened.
 */
export interface Anchor {
  mode: 'memo' | 'none';
  cluster: SolanaCluster;
  /** The memo payload, `holotype:v1:<hash>`. */
  memo: string;
  signature: string | null;
  slot: number | null;
  blockTime: Iso8601 | null;
  explorerUrl: string | null;
  error: string | null;
}

/**
 * A record together with its hash and anchor — what gets stored and served.
 *
 * The hash covers `record` only. Anchor details are deliberately outside it, because they are
 * learned after hashing and must not change the value they commit to.
 */
export interface StoredRecord {
  record: TokenRecord;
  /** Lowercase SHA-256 hex of the record's canonical (RFC 8785) JSON. */
  hash: string;
  hashAlgorithm: 'sha256';
  canonicalBytes: number;
  anchor: Anchor | null;
}

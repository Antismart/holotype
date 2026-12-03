/**
 * The Record core: the shape of a record, how it is built, hashed, validated, compared and cited.
 *
 * Everything another module should need is re-exported here, so `@/lib/record` is the only
 * import path anyone outside this directory uses. The internal helpers that are not part of the
 * contract (upstream response unwrapping, the caveat rule functions) stay private to their files.
 */

export type {
  Anchor,
  Caveat,
  CaveatSeverity,
  ChainFacts,
  DataSource,
  HolderConcentration,
  HolderSnapshot,
  Iso8601,
  LiquidityEvent,
  MarketSnapshot,
  PoolSnapshot,
  QualitySignals,
  SolanaCluster,
  SourceCall,
  StoredRecord,
  TokenIdentity,
  TokenRecord,
  TradeSnapshot,
} from './types';

export {
  anchorSchema,
  parseStoredRecord,
  parseTokenRecord,
  storedRecordSchema,
  tokenRecordSchema,
} from './schema';

export {
  canonicalize,
  canonicalizeRecord,
  hashRecord,
  sha256Hex,
  verifyRecordIntegrity,
} from './canonical';

export { CROCKFORD_ALPHABET, isRecordId, makeRecordId, RECORD_ID_PATTERN } from './id';

export type { NormaliseInput } from './normalise';
export { CHAIN_SOURCE_KEY, COINGECKO_ATTRIBUTION, normalise, NORMALISE_LIMITS } from './normalise';

export { CAVEAT_THRESHOLDS, computeCaveats } from './caveats';

export type { ChangeKind, DiffField, RecordDiff } from './diff';
export { diffRecords } from './diff';

export type { CitationSet } from './citation';
export { buildCitations } from './citation';

export { daysBetween, isIso8601Utc, parseIso8601Utc, toIso8601Utc, utcParts } from './time';

export {
  formatCount,
  formatNumber,
  formatPercent,
  formatSignedPercent,
  formatUsd,
  roundTo,
  shortAddress,
} from './format';

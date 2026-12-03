/**
 * Runtime schemas mirroring `types.ts`, for everything that crosses a trust boundary: a row read
 * back out of Postgres, a record pasted into the verify page, a JSON file on disk.
 *
 * Two decisions are worth knowing about.
 *
 * Unknown keys are an **error**, not something to strip. Zod's default is to drop them, which
 * would silently change the bytes that get hashed and turn a record into a different record with
 * the same hash written beside it. Loud rejection is the only safe option for a hashed artefact.
 *
 * Numbers must be finite. Zod rejects `NaN` and the infinities for `z.number()`, which matches
 * the canonicaliser: a value that cannot be canonicalised must never be storable.
 *
 * These schemas validate shape, not truth. They cannot tell whether a price was real, only
 * whether it is a finite number or `null`.
 */

import { z } from 'zod';

import type { Anchor, StoredRecord, TokenRecord } from './types';
import { isIso8601Utc } from './time';

/** UTC ISO 8601 with milliseconds — the only timestamp spelling a record uses. */
const isoTimestamp = z.string().refine(isIso8601Utc, {
  message: 'expected a UTC ISO 8601 timestamp, e.g. 2026-12-02T09:41:07.000Z',
});

/** A non-negative integer: counts, slots, byte lengths. */
const nonNegativeInt = z.int().min(0);

/** Elapsed milliseconds; fractional because high-resolution clocks report fractions. */
const durationMs = z.number().min(0);

/** A decimal string, so token amounts never pass through a float. */
const decimalString = z.string().regex(/^\d+(?:\.\d+)?$/, 'expected a non-negative decimal string');

/** Base-unit supply: integral, no decimal point. */
const baseUnitString = z.string().regex(/^\d+$/, 'expected a non-negative integer string');

/** Lowercase SHA-256 hex. */
const sha256HexString = z.string().regex(/^[0-9a-f]{64}$/, 'expected 64 lowercase hex characters');

const sourceCallSchema = z.strictObject({
  key: z.string().min(1),
  endpoint: z.string(),
  status: z.enum(['ok', 'error', 'skipped']),
  httpStatus: z.int().nullable(),
  error: z.string().nullable(),
  fetchedAt: isoTimestamp,
  durationMs,
});

const tokenIdentitySchema = z.strictObject({
  mint: z.string().min(1),
  network: z.literal('solana'),
  name: z.string().nullable(),
  symbol: z.string().nullable(),
  decimals: z.int().min(0).max(255).nullable(),
  coingeckoId: z.string().nullable(),
  imageUrl: z.string().nullable(),
  description: z.string().nullable(),
  websites: z.array(z.string()),
  socials: z.strictObject({
    twitter: z.string().nullable(),
    telegram: z.string().nullable(),
    discord: z.string().nullable(),
  }),
});

const marketSnapshotSchema = z.strictObject({
  priceUsd: z.number().nullable(),
  priceChange24hPct: z.number().nullable(),
  fdvUsd: z.number().nullable(),
  marketCapUsd: z.number().nullable(),
  totalReserveUsd: z.number().nullable(),
  volume24hUsd: z.number().nullable(),
});

const poolSnapshotSchema = z.strictObject({
  address: z.string().min(1),
  name: z.string().nullable(),
  dex: z.string().nullable(),
  reserveUsd: z.number().nullable(),
  volume24hUsd: z.number().nullable(),
  priceChange24hPct: z.number().nullable(),
  createdAt: isoTimestamp.nullable(),
});

const holderSnapshotSchema = z.strictObject({
  rank: z.int().min(1),
  address: z.string().min(1),
  label: z.string().nullable(),
  amount: decimalString.nullable(),
  sharePct: z.number().nullable(),
});

const holderConcentrationSchema = z.strictObject({
  holderCount: nonNegativeInt.nullable(),
  holderCountHistory: z.array(z.strictObject({ at: isoTimestamp, count: nonNegativeInt })),
  topHolders: z.array(holderSnapshotSchema),
  topHoldersReturned: nonNegativeInt,
  topHoldersCapped: z.boolean(),
  top10SharePct: z.number().nullable(),
});

const tradeSnapshotSchema = z.strictObject({
  at: isoTimestamp,
  kind: z.enum(['buy', 'sell', 'unknown']),
  amountUsd: z.number().nullable(),
  priceUsd: z.number().nullable(),
  txHash: z.string().nullable(),
});

const liquidityEventSchema = z.strictObject({
  at: isoTimestamp,
  kind: z.enum(['add', 'remove', 'unknown']),
  amountUsd: z.number().nullable(),
  poolAddress: z.string().nullable(),
  txHash: z.string().nullable(),
});

const qualitySignalsSchema = z.strictObject({
  gtScore: z.number().nullable(),
  gtScoreDetails: z.record(z.string(), z.number().nullable()).nullable(),
  poolCount: nonNegativeInt.nullable(),
});

const chainFactsSchema = z.strictObject({
  programId: z.string().nullable(),
  mintAuthority: z.string().nullable(),
  freezeAuthority: z.string().nullable(),
  supplyRaw: baseUnitString.nullable(),
  decimals: z.int().min(0).max(255).nullable(),
  isInitialized: z.boolean().nullable(),
  slot: nonNegativeInt.nullable(),
});

const caveatSchema = z.strictObject({
  code: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'expected a kebab-case code'),
  severity: z.enum(['info', 'notice', 'warning']),
  message: z.string().min(1),
  evidence: z.string().min(1),
});

const tokenRecordObject = z.strictObject({
  schema: z.literal('holotype.record.v1'),
  recordId: z.string().min(1),
  capturedAt: isoTimestamp,
  capture: z.strictObject({
    dataSource: z.enum(['live', 'fixture']),
    durationMs,
    sources: z.array(sourceCallSchema),
  }),
  identity: tokenIdentitySchema,
  market: marketSnapshotSchema,
  pools: z.array(poolSnapshotSchema),
  holders: holderConcentrationSchema,
  trades: z.array(tradeSnapshotSchema),
  liquidityEvents: z.array(liquidityEventSchema),
  quality: qualitySignalsSchema,
  chain: chainFactsSchema,
  caveats: z.array(caveatSchema),
  attribution: z.strictObject({
    provider: z.literal('CoinGecko'),
    url: z.string().min(1),
    note: z.string().min(1),
  }),
});

const anchorObject = z.strictObject({
  mode: z.enum(['memo', 'none']),
  cluster: z.enum(['mainnet-beta', 'devnet', 'testnet', 'localnet']),
  memo: z.string(),
  signature: z.string().nullable(),
  slot: nonNegativeInt.nullable(),
  blockTime: isoTimestamp.nullable(),
  explorerUrl: z.string().nullable(),
  error: z.string().nullable(),
});

const storedRecordObject = z.strictObject({
  record: tokenRecordObject,
  hash: sha256HexString,
  hashAlgorithm: z.literal('sha256'),
  canonicalBytes: nonNegativeInt,
  anchor: anchorObject.nullable(),
});

/** Validates a `TokenRecord`: the hashed artefact itself, without hash or anchor. */
export const tokenRecordSchema: z.ZodType<TokenRecord> = tokenRecordObject;

/** Validates an `Anchor`, including the honest `mode: 'none'` form. */
export const anchorSchema: z.ZodType<Anchor> = anchorObject;

/** Validates a `StoredRecord`: a record plus its hash, byte count and anchor. */
export const storedRecordSchema: z.ZodType<StoredRecord> = storedRecordObject;

/**
 * Parse an untrusted value as a `StoredRecord`, throwing `ZodError` when it is not one.
 *
 * It does not verify the hash against the record — that is `verifyRecordIntegrity`, and keeping
 * the two apart means a storage-layer bug and a tampered record read as different failures.
 */
export function parseStoredRecord(value: unknown): StoredRecord {
  return storedRecordObject.parse(value);
}

/**
 * Parse an untrusted value as a `TokenRecord`, throwing `ZodError` when it is not one.
 *
 * For the verify path, where a reader supplies record JSON on its own and the hash is checked
 * separately.
 */
export function parseTokenRecord(value: unknown): TokenRecord {
  return tokenRecordObject.parse(value);
}

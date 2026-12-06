import { createTokenSource } from '@/lib/coingecko';
import { canonicalizeRecord, makeRecordId, normalise } from '@/lib/record';
import type { StoredRecord, TokenRecord } from '@/lib/record/types';
import { createAnchorer, createMintReader, isValidSolanaAddress } from '@/lib/solana';
import { getStore } from '@/lib/store';
import type { RecordStore } from '@/lib/store';
import { getConfig } from '@/lib/config/env';
import type { AppConfig } from '@/lib/config/env';

import { CaptureError } from './errors';

/** Collaborators a capture needs. Injectable so the pipeline can be tested without network or disk. */
export interface CaptureDependencies {
  config: AppConfig;
  store: RecordStore;
  /** Clock, injectable so a test can assert a known `capturedAt`. */
  now: () => Date;
  /** Catalogue-number entropy, injectable so a test can assert a known record id. */
  entropy?: string;
  /** Overrides the configured fixture variant. Ignored for live captures. */
  fixtureVariant?: string;
}

/**
 * Capture one Solana token: read it, write it down, hash it, anchor it, store it.
 *
 * The order matters and is the heart of the product:
 *
 *  1. Validate the mint before spending any API credits on it.
 *  2. Fetch from CoinGecko and read the mint account, recording every call's outcome.
 *  3. Normalise into a record — deterministically, so the same inputs always hash the same.
 *  4. Canonicalise and hash. From this point the record is fixed; nothing may touch it again.
 *  5. Anchor the hash on Solana. A failure here is attached to the record, not thrown: a record
 *     with an unanchored hash is still a real record, and the next step can anchor it.
 *  6. Store it.
 */
export async function captureToken(
  input: { mint: string },
  dependencies?: Partial<CaptureDependencies>,
): Promise<StoredRecord> {
  const mint = input.mint.trim();
  if (!isValidSolanaAddress(mint)) {
    throw new CaptureError(
      'invalid-mint',
      `"${mint}" is not a Solana address. A mint is 32 bytes, base58 encoded.`,
    );
  }

  const config = dependencies?.config ?? getConfig();
  const store = dependencies?.store ?? getStore();
  const now = dependencies?.now ?? (() => new Date());

  // One variant feeds both sources, so a fixture record's market data and chain facts describe
  // the same moment rather than two different days.
  const fixtureVariant = dependencies?.fixtureVariant ?? config.fixtureVariant ?? undefined;
  const source = createTokenSource({
    dataSource: config.dataSource,
    apiKey: config.coingecko.apiKey ?? undefined,
    baseUrl: config.coingecko.baseUrl,
    apiKeyHeader: config.coingecko.apiKeyHeader,
    variant: fixtureVariant,
  });
  // Reads go to the cluster the token lives on, which is not the cluster the hash is anchored
  // to. Using the anchor's RPC here asked devnet about a mainnet mint and lost every chain fact.
  const mintReader = createMintReader({
    dataSource: config.dataSource,
    rpcUrl: config.solanaReadRpcUrl,
    variant: fixtureVariant,
    now,
  });
  const anchorer = createAnchorer({
    mode: config.anchor.mode,
    cluster: config.anchor.cluster,
    rpcUrl: config.anchor.rpcUrl,
    secretKeyBase58: config.anchor.secretKeyBase58 ?? undefined,
  });

  const startedAt = now();
  const capturedAt = startedAt.toISOString();
  const recordId = makeRecordId(capturedAt, dependencies?.entropy);

  let record: TokenRecord;
  try {
    const [coingecko, chain] = await Promise.all([
      source.fetchTokenBundle(mint),
      mintReader.readMint(mint),
    ]);
    record = normalise({
      mint,
      recordId,
      capturedAt,
      dataSource: source.dataSource,
      durationMs: now().getTime() - startedAt.getTime(),
      coingecko,
      chain,
    });
  } catch (cause) {
    throw new CaptureError('source-failure', `Could not capture ${mint}.`, cause);
  }

  // One pass gives the canonical text, its hash and its UTF-8 length. The byte count has to be
  // measured in bytes, not characters: a non-ASCII token name would make string.length undercount.
  const { hash, canonicalBytes } = canonicalizeRecord(record);

  const stored: StoredRecord = {
    record,
    hash,
    hashAlgorithm: 'sha256',
    canonicalBytes,
    anchor: await anchorer.anchor(hash),
  };

  try {
    await store.put(stored);
  } catch (cause) {
    throw new CaptureError(
      'store-failure',
      `Captured ${mint} but could not store the record.`,
      cause,
    );
  }

  return stored;
}

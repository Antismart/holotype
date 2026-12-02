/**
 * Checking an anchoring transaction against a record hash.
 *
 * This answers one question — does the chain carry this hash under this signature — and
 * distinguishes the ways the answer can be no, because "the transaction does not exist" and "it
 * exists and commits to a different hash" mean very different things to a reader.
 */

import { Connection } from '@solana/web3.js';

import type { Iso8601 } from '@/lib/record/types';

import { unixSecondsToIso } from './anchor';
import { extractMemoTexts, isMemoProgramId, parseMemoPayload } from './memo';
import type {
  AnchorTxFetcher,
  AnchorVerification,
  RawAnchorTransaction,
  RawInstruction,
} from './types';

const HASH_PATTERN = /^[0-9a-fA-F]{64}$/;

/** The reasons verification can fail, as stable text for `AnchorVerification.error`. */
export const VERIFY_ERRORS = {
  badHash: 'The expected hash is not a 64-character hex SHA-256 digest',
  notFound: 'No transaction with this signature was found on the cluster',
  noMemo: 'The transaction contains no memo instruction',
  notHolotype: 'The transaction has a memo, but it carries no holotype:v1 hash',
  mismatch: 'The memo hash does not match the expected hash',
} as const;

/** Describes an unknown thrown value in one short sentence, for `AnchorVerification.error`. */
function describeError(error: unknown): string {
  if (error instanceof Error && error.message.length > 0) return error.message;
  return typeof error === 'string' && error.length > 0 ? error : 'unknown error';
}

/**
 * Builds an {@link AnchorTxFetcher} backed by `@solana/web3.js`.
 *
 * Relies on `connection.getTransaction(signature, { commitment, maxSupportedTransactionVersion })`
 * as declared by 3.2.1: it resolves to `null` for an unknown signature, its `slot` and `blockTime`
 * are `bigint`, and `transaction.message` exposes `staticAccountKeys` and `compiledInstructions`
 * (`{ programIdIndex, accountKeyIndexes, data: Uint8Array }`) for legacy and versioned messages
 * alike. Reading the compiled instructions keeps the memo bytes raw, so the UTF-8 decoding happens
 * here and not in a node's `jsonParsed` formatter.
 */
export function createConnectionTxFetcher(rpcUrl: string): AnchorTxFetcher {
  const connection = new Connection(rpcUrl, 'confirmed');
  return {
    async fetchTransaction(signature: string): Promise<RawAnchorTransaction | null> {
      const response = await connection.getTransaction(signature, {
        commitment: 'confirmed',
        maxSupportedTransactionVersion: 0,
      });
      if (response === null) return null;
      const message = response.transaction.message;
      const keys = message.staticAccountKeys;
      const instructions: RawInstruction[] = message.compiledInstructions.map((instruction) => ({
        programId: keys[instruction.programIdIndex]?.toBase58() ?? '',
        data: instruction.data,
        parsedText: null,
      }));
      return {
        slot: Number(response.slot),
        blockTimeUnix:
          response.blockTime === null || response.blockTime === undefined
            ? null
            : Number(response.blockTime),
        instructions,
      };
    },
  };
}

/** Options for {@link verifyAnchor}. */
export interface VerifyAnchorOptions {
  rpcUrl: string;
  signature: string;
  /** The hash the record is expected to commit to, 64 hex characters, any case. */
  expectedHash: string;
  /**
   * The node to read through. Defaults to a `@solana/web3.js` connection on `rpcUrl`; tests pass
   * a double so that no unit test touches the network.
   */
  fetcher?: AnchorTxFetcher;
}

/**
 * Fetches an anchoring transaction and compares its memo with `expectedHash`.
 *
 * Never throws: an unreachable node becomes `ok: false` with the node's message. The outcomes are
 * kept apart deliberately — an unusable expected hash, no such transaction, a transaction with no
 * memo, a memo that is not ours, a Holotype memo whose hash differs (reported with `memoHash` set
 * so the two can be compared), and a match. `slot` and `blockTime` are filled in whenever the
 * transaction was found, match or not.
 */
export async function verifyAnchor(opts: VerifyAnchorOptions): Promise<AnchorVerification> {
  const signature = opts.signature;
  const expectedHash = (opts.expectedHash ?? '').trim().toLowerCase();

  const result = (
    extra: Partial<AnchorVerification> & Pick<AnchorVerification, 'ok' | 'error'>,
  ): AnchorVerification => ({
    signature,
    expectedHash,
    memoHash: null,
    slot: null,
    blockTime: null,
    ...extra,
  });

  if (!HASH_PATTERN.test(expectedHash)) {
    return result({ ok: false, error: VERIFY_ERRORS.badHash });
  }

  const fetcher = opts.fetcher ?? createConnectionTxFetcher(opts.rpcUrl);

  let transaction: RawAnchorTransaction | null;
  try {
    transaction = await fetcher.fetchTransaction(signature);
  } catch (error) {
    return result({ ok: false, error: describeError(error) });
  }

  if (transaction === null) {
    return result({ ok: false, error: VERIFY_ERRORS.notFound });
  }

  const slot = transaction.slot;
  const blockTime: Iso8601 | null = unixSecondsToIso(transaction.blockTimeUnix);
  const hasMemoInstruction = transaction.instructions.some((instruction) =>
    isMemoProgramId(instruction.programId),
  );
  if (!hasMemoInstruction) {
    return result({ ok: false, error: VERIFY_ERRORS.noMemo, slot, blockTime });
  }

  const memoHashes = extractMemoTexts(transaction)
    .map((text) => parseMemoPayload(text))
    .filter((hash): hash is string => hash !== null);

  if (memoHashes.length === 0) {
    return result({ ok: false, error: VERIFY_ERRORS.notHolotype, slot, blockTime });
  }

  const match = memoHashes.find((hash) => hash === expectedHash);
  if (match === undefined) {
    return result({
      ok: false,
      error: VERIFY_ERRORS.mismatch,
      memoHash: memoHashes[0] ?? null,
      slot,
      blockTime,
    });
  }

  return result({ ok: true, error: null, memoHash: match, slot, blockTime });
}

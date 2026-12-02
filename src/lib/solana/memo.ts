/**
 * The memo payload: how a record hash is written into an SPL Memo instruction and read back out.
 *
 * The payload is deliberately dull — a fixed prefix and a lowercase SHA-256 hex digest — so that
 * anyone can check an anchor with a block explorer and a copy of the record, with no knowledge of
 * this codebase.
 */

import type { MemoInstructionSpec, RawAnchorTransaction } from './types';

/** The SPL Memo program (v2), the program a Holotype anchor invokes. */
export const MEMO_PROGRAM_ID = 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr';

/** The retired SPL Memo v1 program, still recognised when reading old transactions. */
export const MEMO_PROGRAM_ID_V1 = 'Memo1UhkJRfHyvLMcVucJwxXeuD728EqVDDwQDxFMNo';

/** Every program id whose instruction data is treated as a memo when reading a transaction. */
export const MEMO_PROGRAM_IDS: readonly string[] = [MEMO_PROGRAM_ID, MEMO_PROGRAM_ID_V1];

/** The fixed prefix of every Holotype memo. Changing it would orphan every existing anchor. */
export const MEMO_PREFIX = 'holotype:v1:';

/** A lowercase SHA-256 hex digest. Accepts uppercase on the way in; output is always lowercase. */
const HASH_PATTERN = /^[0-9a-fA-F]{64}$/;

/**
 * Returns the memo payload for a record hash: `holotype:v1:<hash>`.
 *
 * Throws `TypeError` when `hash` is not 64 hex characters, because an unreadable anchor is worse
 * than no anchor. The returned hash is lowercased; nothing else is normalised.
 */
export function buildMemoPayload(hash: string): string {
  const candidate = typeof hash === 'string' ? hash.trim() : '';
  if (!HASH_PATTERN.test(candidate)) {
    throw new TypeError('A Holotype memo needs a 64-character hex SHA-256 hash');
  }
  return `${MEMO_PREFIX}${candidate.toLowerCase()}`;
}

/**
 * Returns the lowercase hash carried by a memo, or `null` when the memo is not a Holotype payload.
 *
 * `null` covers every malformed case: a different prefix, no prefix, a truncated or over-long
 * digest, and non-hex characters. Surrounding whitespace is tolerated because explorers and RPC
 * nodes sometimes add it; nothing inside the payload is.
 */
export function parseMemoPayload(memo: string): string | null {
  if (typeof memo !== 'string') return null;
  const trimmed = memo.trim();
  if (!trimmed.startsWith(MEMO_PREFIX)) return null;
  const hash = trimmed.slice(MEMO_PREFIX.length);
  if (!HASH_PATTERN.test(hash)) return null;
  return hash.toLowerCase();
}

/** True when `programId` is one of the SPL Memo programs. */
export function isMemoProgramId(programId: string): boolean {
  return MEMO_PROGRAM_IDS.includes(programId);
}

/**
 * Describes the memo instruction for `payload`, signed and paid for by `payerAddress` alone.
 *
 * The memo program reads its message from the instruction data and treats every signer account as
 * a co-signature of that message, so the fee payer is listed once, as the single signer. No
 * account is written to, so nothing is marked writable.
 */
export function buildMemoInstruction(payload: string, payerAddress: string): MemoInstructionSpec {
  return {
    programId: MEMO_PROGRAM_ID,
    keys: [{ pubkey: payerAddress, isSigner: true, isWritable: false }],
    data: new TextEncoder().encode(payload),
  };
}

/**
 * Returns the UTF-8 text of every memo-program instruction in a fetched transaction, in order.
 *
 * Instructions belonging to other programs are ignored, as is any memo whose bytes are not valid
 * UTF-8 — an undecodable memo cannot have been written by us. Inner (CPI) instructions are not
 * inspected, because this module only ever anchors a memo at the top level.
 */
export function extractMemoTexts(transaction: RawAnchorTransaction): string[] {
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const texts: string[] = [];
  for (const instruction of transaction.instructions) {
    if (!isMemoProgramId(instruction.programId)) continue;
    if (instruction.parsedText !== null) {
      texts.push(instruction.parsedText);
      continue;
    }
    if (instruction.data === null) continue;
    try {
      texts.push(decoder.decode(instruction.data));
    } catch {
      // Not UTF-8, so not a Holotype memo. Skip it rather than guess at an encoding.
    }
  }
  return texts;
}

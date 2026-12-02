import { describe, expect, it } from 'vitest';

import { MEMO_PREFIX, MEMO_PROGRAM_ID, MEMO_PROGRAM_ID_V1 } from './memo';
import type { AnchorTxFetcher, RawAnchorTransaction, RawInstruction } from './types';
import { VERIFY_ERRORS, verifyAnchor } from './verify';

const HASH = '9f2c4e1b7d3a58600f1e2d3c4b5a69788796a5b4c3d2e1f00112233445566778';
const OTHER_HASH = '0011223344556677889900aabbccddeeff00112233445566778899aabbccddee';
const SIGNATURE =
  '5VERv8NMvzbJMEkV8xnrLkEaWRtSz9CosKDYjCJjBRnbJLgp8uirBgmQpjKhoR4tjF3ZpRzrFmBV6UjKdiSZkQUW';
const TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const SLOT = 301_044_112;
const BLOCK_TIME_UNIX = 1_764_668_467;

function memoInstruction(text: string, programId: string = MEMO_PROGRAM_ID): RawInstruction {
  return { programId, data: new TextEncoder().encode(text), parsedText: null };
}

function tx(instructions: RawInstruction[]): RawAnchorTransaction {
  return { slot: SLOT, blockTimeUnix: BLOCK_TIME_UNIX, instructions };
}

/** A fetcher double: answers from memory and never touches the network. */
function fetcherFor(
  transaction: RawAnchorTransaction | null,
  options: { throws?: unknown; seen?: string[] } = {},
): AnchorTxFetcher {
  return {
    async fetchTransaction(signature: string): Promise<RawAnchorTransaction | null> {
      options.seen?.push(signature);
      if (options.throws !== undefined) throw options.throws;
      return transaction;
    },
  };
}

const base = { rpcUrl: 'http://example.invalid', signature: SIGNATURE };

describe('verifyAnchor', () => {
  it('matches when the memo carries the expected hash', async () => {
    const seen: string[] = [];
    const result = await verifyAnchor({
      ...base,
      expectedHash: HASH,
      fetcher: fetcherFor(tx([memoInstruction(`${MEMO_PREFIX}${HASH}`)]), { seen }),
    });

    expect(seen).toEqual([SIGNATURE]);
    expect(result).toEqual({
      ok: true,
      signature: SIGNATURE,
      expectedHash: HASH,
      memoHash: HASH,
      slot: SLOT,
      blockTime: '2025-12-02T09:41:07.000Z',
      error: null,
    });
  });

  it('matches an uppercase expected hash, comparing lowercase', async () => {
    const result = await verifyAnchor({
      ...base,
      expectedHash: `  ${HASH.toUpperCase()}  `,
      fetcher: fetcherFor(tx([memoInstruction(`${MEMO_PREFIX}${HASH}`)])),
    });
    expect(result.ok).toBe(true);
    expect(result.expectedHash).toBe(HASH);
  });

  it('finds the memo among other instructions, including a v1 memo', async () => {
    const result = await verifyAnchor({
      ...base,
      expectedHash: HASH,
      fetcher: fetcherFor(
        tx([
          memoInstruction('unrelated', TOKEN_PROGRAM),
          memoInstruction(`${MEMO_PREFIX}${HASH}`, MEMO_PROGRAM_ID_V1),
        ]),
      ),
    });
    expect(result.ok).toBe(true);
    expect(result.memoHash).toBe(HASH);
  });

  it('reports a transaction that does not exist', async () => {
    const result = await verifyAnchor({
      ...base,
      expectedHash: HASH,
      fetcher: fetcherFor(null),
    });
    expect(result.ok).toBe(false);
    expect(result.error).toBe(VERIFY_ERRORS.notFound);
    expect(result.memoHash).toBeNull();
    expect(result.slot).toBeNull();
    expect(result.blockTime).toBeNull();
  });

  it('reports a transaction with no memo instruction, keeping slot and block time', async () => {
    const result = await verifyAnchor({
      ...base,
      expectedHash: HASH,
      fetcher: fetcherFor(tx([memoInstruction('transfer', TOKEN_PROGRAM)])),
    });
    expect(result.ok).toBe(false);
    expect(result.error).toBe(VERIFY_ERRORS.noMemo);
    expect(result.memoHash).toBeNull();
    expect(result.slot).toBe(SLOT);
    expect(result.blockTime).toBe('2025-12-02T09:41:07.000Z');
  });

  it('reports a memo that is not a Holotype payload', async () => {
    const result = await verifyAnchor({
      ...base,
      expectedHash: HASH,
      fetcher: fetcherFor(tx([memoInstruction('gm')])),
    });
    expect(result.ok).toBe(false);
    expect(result.error).toBe(VERIFY_ERRORS.notHolotype);
    expect(result.memoHash).toBeNull();
    expect(result.slot).toBe(SLOT);
  });

  it('reports a Holotype memo whose hash differs, and says which hash it found', async () => {
    const result = await verifyAnchor({
      ...base,
      expectedHash: HASH,
      fetcher: fetcherFor(tx([memoInstruction(`${MEMO_PREFIX}${OTHER_HASH}`)])),
    });
    expect(result.ok).toBe(false);
    expect(result.error).toBe(VERIFY_ERRORS.mismatch);
    expect(result.memoHash).toBe(OTHER_HASH);
    expect(result.expectedHash).toBe(HASH);
    expect(result.slot).toBe(SLOT);
  });

  it('refuses an expected hash that is not a 64-character digest, without fetching', async () => {
    const seen: string[] = [];
    for (const bad of ['', 'deadbeef', `${HASH}00`, 'z'.repeat(64)]) {
      const result = await verifyAnchor({
        ...base,
        expectedHash: bad,
        fetcher: fetcherFor(tx([memoInstruction(`${MEMO_PREFIX}${HASH}`)]), { seen }),
      });
      expect(result.ok).toBe(false);
      expect(result.error).toBe(VERIFY_ERRORS.badHash);
    }
    expect(seen).toEqual([]);
  });

  it('turns an unreachable node into an error result instead of throwing', async () => {
    const result = await verifyAnchor({
      ...base,
      expectedHash: HASH,
      fetcher: fetcherFor(null, { throws: new Error('fetch failed') }),
    });
    expect(result.ok).toBe(false);
    expect(result.error).toBe('fetch failed');
    expect(result.slot).toBeNull();
  });

  it('describes a non-Error rejection', async () => {
    const result = await verifyAnchor({
      ...base,
      expectedHash: HASH,
      fetcher: fetcherFor(null, { throws: 'rpc node returned nothing' }),
    });
    expect(result.error).toBe('rpc node returned nothing');
  });

  it('keeps a missing block time null', async () => {
    const result = await verifyAnchor({
      ...base,
      expectedHash: HASH,
      fetcher: fetcherFor({
        slot: SLOT,
        blockTimeUnix: null,
        instructions: [memoInstruction(`${MEMO_PREFIX}${HASH}`)],
      }),
    });
    expect(result.ok).toBe(true);
    expect(result.blockTime).toBeNull();
  });

  it('matches when one of several memos carries the hash', async () => {
    const result = await verifyAnchor({
      ...base,
      expectedHash: HASH,
      fetcher: fetcherFor(
        tx([
          memoInstruction(`${MEMO_PREFIX}${OTHER_HASH}`),
          memoInstruction(`${MEMO_PREFIX}${HASH}`),
        ]),
      ),
    });
    expect(result.ok).toBe(true);
    expect(result.memoHash).toBe(HASH);
  });

  it('ignores a memo whose bytes are not UTF-8', async () => {
    const result = await verifyAnchor({
      ...base,
      expectedHash: HASH,
      fetcher: fetcherFor(
        tx([{ programId: MEMO_PROGRAM_ID, data: new Uint8Array([0xff]), parsedText: null }]),
      ),
    });
    expect(result.ok).toBe(false);
    expect(result.error).toBe(VERIFY_ERRORS.notHolotype);
  });

  it('accepts a memo a node already decoded to text', async () => {
    const result = await verifyAnchor({
      ...base,
      expectedHash: HASH,
      fetcher: fetcherFor(
        tx([{ programId: MEMO_PROGRAM_ID, data: null, parsedText: `${MEMO_PREFIX}${HASH}` }]),
      ),
    });
    expect(result.ok).toBe(true);
  });
});

import { describe, expect, it } from 'vitest';

import {
  MEMO_PREFIX,
  MEMO_PROGRAM_ID,
  MEMO_PROGRAM_ID_V1,
  buildMemoInstruction,
  buildMemoPayload,
  extractMemoTexts,
  isMemoProgramId,
  parseMemoPayload,
} from './memo';
import type { RawAnchorTransaction, RawInstruction } from './types';

const HASH = 'a'.repeat(64);
const REAL_SHAPED_HASH = '9f2c4e1b7d3a58600f1e2d3c4b5a69788796a5b4c3d2e1f00112233445566778';
const PAYER = '3yYFBt8oxk2V4tEhF7Z6LgmWdnE9LDeWYfEZjNRb7MgG';

function instruction(partial: Partial<RawInstruction>): RawInstruction {
  return { programId: MEMO_PROGRAM_ID, data: null, parsedText: null, ...partial };
}

function transaction(instructions: RawInstruction[]): RawAnchorTransaction {
  return { slot: 1, blockTimeUnix: null, instructions };
}

function utf8(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

describe('buildMemoPayload', () => {
  it('prefixes the hash', () => {
    expect(buildMemoPayload(REAL_SHAPED_HASH)).toBe(`${MEMO_PREFIX}${REAL_SHAPED_HASH}`);
  });

  it('lowercases and trims', () => {
    expect(buildMemoPayload(`  ${REAL_SHAPED_HASH.toUpperCase()}  `)).toBe(
      `${MEMO_PREFIX}${REAL_SHAPED_HASH}`,
    );
  });

  it('refuses anything that is not a 64-character hex digest', () => {
    for (const bad of ['', 'abc', HASH.slice(0, 63), `${HASH}a`, `${'z'.repeat(64)}`]) {
      expect(() => buildMemoPayload(bad)).toThrow(TypeError);
    }
  });
});

describe('parseMemoPayload', () => {
  it('round-trips a payload built by buildMemoPayload', () => {
    expect(parseMemoPayload(buildMemoPayload(REAL_SHAPED_HASH))).toBe(REAL_SHAPED_HASH);
  });

  it('tolerates surrounding whitespace an explorer may add', () => {
    expect(parseMemoPayload(`\n ${MEMO_PREFIX}${HASH} \t`)).toBe(HASH);
  });

  it('lowercases an uppercase digest so comparison is stable', () => {
    expect(parseMemoPayload(`${MEMO_PREFIX}${REAL_SHAPED_HASH.toUpperCase()}`)).toBe(
      REAL_SHAPED_HASH,
    );
  });

  it('returns null for malformed memos', () => {
    const cases = [
      '',
      'gm',
      HASH,
      `holotype:v2:${HASH}`,
      `holotype:${HASH}`,
      ` x ${MEMO_PREFIX}${HASH}`,
      `${MEMO_PREFIX}`,
      `${MEMO_PREFIX}${HASH.slice(0, 63)}`,
      `${MEMO_PREFIX}${HASH}00`,
      `${MEMO_PREFIX}${'z'.repeat(64)}`,
      `${MEMO_PREFIX}${HASH} extra`,
    ];
    for (const memo of cases) {
      expect(parseMemoPayload(memo), memo).toBeNull();
    }
  });
});

describe('buildMemoInstruction', () => {
  it('targets the memo program with the payload as UTF-8 data', () => {
    const payload = buildMemoPayload(REAL_SHAPED_HASH);
    const spec = buildMemoInstruction(payload, PAYER);
    expect(spec.programId).toBe(MEMO_PROGRAM_ID);
    expect(new TextDecoder().decode(spec.data)).toBe(`holotype:v1:${REAL_SHAPED_HASH}`);
    expect(spec.data).toHaveLength(MEMO_PREFIX.length + 64);
  });

  it('lists the fee payer as the single, non-writable signer', () => {
    const spec = buildMemoInstruction(buildMemoPayload(HASH), PAYER);
    expect(spec.keys).toEqual([{ pubkey: PAYER, isSigner: true, isWritable: false }]);
  });
});

describe('isMemoProgramId', () => {
  it('recognises both memo programs and nothing else', () => {
    expect(isMemoProgramId(MEMO_PROGRAM_ID)).toBe(true);
    expect(isMemoProgramId(MEMO_PROGRAM_ID_V1)).toBe(true);
    expect(isMemoProgramId('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA')).toBe(false);
    expect(isMemoProgramId('')).toBe(false);
  });
});

describe('extractMemoTexts', () => {
  it('decodes memo instruction data as UTF-8, in order', () => {
    const texts = extractMemoTexts(
      transaction([
        instruction({ programId: 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA', data: utf8('x') }),
        instruction({ data: utf8('first') }),
        instruction({ programId: MEMO_PROGRAM_ID_V1, data: utf8('second') }),
      ]),
    );
    expect(texts).toEqual(['first', 'second']);
  });

  it('prefers text a node already decoded', () => {
    const texts = extractMemoTexts(transaction([instruction({ parsedText: 'from the node' })]));
    expect(texts).toEqual(['from the node']);
  });

  it('skips memo data that is not valid UTF-8', () => {
    const texts = extractMemoTexts(
      transaction([
        instruction({ data: new Uint8Array([0xff, 0xfe, 0xfd]) }),
        instruction({ data: utf8('readable') }),
      ]),
    );
    expect(texts).toEqual(['readable']);
  });

  it('returns nothing for a transaction with no memo instruction', () => {
    expect(
      extractMemoTexts(
        transaction([
          instruction({
            programId: 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',
            data: utf8('nope'),
          }),
        ]),
      ),
    ).toEqual([]);
  });
});

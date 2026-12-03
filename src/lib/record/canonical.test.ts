import { describe, expect, it } from 'vitest';

import {
  canonicalize,
  canonicalizeRecord,
  hashRecord,
  sha256Hex,
  verifyRecordIntegrity,
} from './canonical';
import { makeRecord } from './test-support';

describe('canonicalize — numbers', () => {
  // The number forms RFC 8785 fixes, including the ones where a naive implementation diverges.
  const cases: ReadonlyArray<readonly [number, string]> = [
    [0, '0'],
    [-0, '0'],
    [1, '1'],
    [-1, '-1'],
    [1.0, '1'],
    [4.5, '4.5'],
    [2e-3, '0.002'],
    [1e-6, '0.000001'],
    [1e-7, '1e-7'],
    [1e-27, '1e-27'],
    [5e-324, '5e-324'],
    [1e21, '1e+21'],
    [1e30, '1e+30'],
    [-1e30, '-1e+30'],
    [9007199254740992, '9007199254740992'],
    [333333333.33333329, '333333333.3333333'],
    [2.220446049250313e-16, '2.220446049250313e-16'],
  ];

  for (const [input, expected] of cases) {
    it(`serialises ${expected}`, () => {
      expect(canonicalize(input)).toBe(expected);
    });
  }

  it('folds negative zero inside structures too', () => {
    expect(canonicalize({ a: -0, b: [-0] })).toBe('{"a":0,"b":[0]}');
  });

  it('rejects NaN and the infinities rather than coercing them', () => {
    expect(() => canonicalize(Number.NaN)).toThrow(/NaN is not a JSON number/);
    expect(() => canonicalize(Number.POSITIVE_INFINITY)).toThrow(/not a JSON number/);
    expect(() => canonicalize({ price: Number.NEGATIVE_INFINITY })).toThrow(/not a JSON number/);
  });
});

describe('canonicalize — key ordering', () => {
  it('sorts keys by UTF-16 code unit, not alphabetically', () => {
    expect(canonicalize({ b: 1, a: 2, A: 3, B: 4 })).toBe('{"A":3,"B":4,"a":2,"b":1}');
  });

  it('sorts a prefix before the longer key', () => {
    expect(canonicalize({ ab: 1, a: 2, '': 3 })).toBe('{"":3,"a":2,"ab":1}');
  });

  it('orders non-ASCII keys by code unit, so an astral key sorts last', () => {
    // '$' U+0024, '¢' U+00A2, '€' U+20AC, '𝄞' U+1D11E (surrogate pair starting D834).
    const input = { '€': 3, $: 1, '𝄞': 4, '¢': 2 };
    expect(canonicalize(input)).toBe('{"$":1,"¢":2,"€":3,"𝄞":4}');
  });

  it('sorts nested objects independently', () => {
    expect(canonicalize({ z: { b: 1, a: 2 }, a: { d: 3, c: 4 } })).toBe(
      '{"a":{"c":4,"d":3},"z":{"a":2,"b":1}}',
    );
  });

  it('keeps array order and does not sort array members', () => {
    expect(canonicalize([3, 1, 2, { b: 1, a: 2 }])).toBe('[3,1,2,{"a":2,"b":1}]');
  });

  it('emits no insignificant whitespace', () => {
    expect(canonicalize({ a: [1, 2], b: { c: 'd' } })).toBe('{"a":[1,2],"b":{"c":"d"}}');
  });
});

describe('canonicalize — strings', () => {
  it('uses the short escapes for the characters that have them', () => {
    expect(canonicalize('\b\t\n\f\r"\\')).toBe('"\\b\\t\\n\\f\\r\\"\\\\"');
  });

  it('escapes other C0 controls as lowercase \\u00xx', () => {
    expect(canonicalize('\u0000\u001f\u000b')).toBe('"\\u0000\\u001f\\u000b"');
  });

  it('leaves DEL and other printable code points literal', () => {
    expect(canonicalize('\u007fé€')).toBe('"\u007fé€"');
  });

  it('keeps a well-formed surrogate pair literal', () => {
    expect(canonicalize('𝄞')).toBe('"𝄞"');
  });

  it('escapes a lone high surrogate', () => {
    expect(canonicalize('a\ud834b')).toBe('"a\\ud834b"');
  });

  it('escapes a lone low surrogate', () => {
    expect(canonicalize('\udd1e')).toBe('"\\udd1e"');
  });

  it('escapes a high surrogate at the end of the string', () => {
    expect(canonicalize('\ud834')).toBe('"\\ud834"');
  });
});

describe('canonicalize — the RFC 8785 appendix example', () => {
  it('reproduces the published output', () => {
    const input = {
      numbers: [333333333.33333329, 1e30, 4.5, 2e-3, 0.000000000000000000000000001],
      // € $ U+000F LF A ' B " \ \ " /
      string: '€$' + String.fromCharCode(0x0f) + '\nA' + String.fromCharCode(0x27) + 'B"\\\\"/',
      literals: [null, true, false],
    };
    const expectedString =
      // Each piece is the escape as it appears in the output text.
      `"€$` + '\\u000f' + '\\n' + `A'B` + '\\"' + '\\\\' + '\\\\' + '\\"' + '/"';
    expect(canonicalize(input)).toBe(
      '{"literals":[null,true,false],' +
        '"numbers":[333333333.3333333,1e+30,4.5,0.002,1e-27],' +
        `"string":${expectedString}}`,
    );
  });
});

describe('canonicalize — the JSON data model', () => {
  it('serialises the literals', () => {
    expect(canonicalize(null)).toBe('null');
    expect(canonicalize(true)).toBe('true');
    expect(canonicalize(false)).toBe('false');
    expect(canonicalize([])).toBe('[]');
    expect(canonicalize({})).toBe('{}');
  });

  it('drops undefined object properties and nulls undefined array members, as JSON does', () => {
    expect(canonicalize({ a: undefined, b: 1 })).toBe('{"b":1}');
    expect(canonicalize([1, undefined, 2])).toBe('[1,null,2]');
  });

  it('honours toJSON, so a Date serialises as its ISO string', () => {
    expect(canonicalize(new Date('2026-12-02T09:41:07.000Z'))).toBe('"2026-12-02T09:41:07.000Z"');
  });

  it('rejects bigint, bare undefined and cycles', () => {
    expect(() => canonicalize(1n)).toThrow(/bigint/);
    expect(() => canonicalize(undefined)).toThrow(/undefined/);
    const cyclic: Record<string, unknown> = {};
    cyclic['self'] = cyclic;
    expect(() => canonicalize(cyclic)).toThrow(/cycle/);
  });

  it('is insensitive to the order properties were assigned in', () => {
    const first: Record<string, unknown> = {};
    first['b'] = 1;
    first['a'] = 2;
    const second: Record<string, unknown> = {};
    second['a'] = 2;
    second['b'] = 1;
    expect(canonicalize(first)).toBe(canonicalize(second));
  });
});

describe('sha256Hex', () => {
  it('matches the published vectors', () => {
    expect(sha256Hex('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    expect(sha256Hex('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
  });

  it('hashes a string as UTF-8, so bytes and text agree', () => {
    expect(sha256Hex('€')).toBe(sha256Hex(new Uint8Array([0xe2, 0x82, 0xac])));
  });
});

describe('hashRecord and canonicalizeRecord', () => {
  it('is stable across two independently built equal records', () => {
    expect(hashRecord(makeRecord())).toBe(hashRecord(makeRecord()));
  });

  it('changes when any field changes', () => {
    const record = makeRecord();
    const nudged = { ...record, market: { ...record.market, priceUsd: 0.00041236 } };
    expect(hashRecord(nudged)).not.toBe(hashRecord(record));
  });

  it('measures canonicalBytes in UTF-8 bytes of the hashed text', () => {
    const record = makeRecord();
    const withEuro = { ...record, identity: { ...record.identity, name: '€' } };
    const plain = canonicalizeRecord({ ...record, identity: { ...record.identity, name: 'a' } });
    const euro = canonicalizeRecord(withEuro);
    expect(euro.canonical.length).toBe(plain.canonical.length);
    expect(euro.canonicalBytes).toBe(plain.canonicalBytes + 2);
    expect(euro.hash).toBe(sha256Hex(euro.canonical));
  });
});

/** Rebuild a value with the keys of every nested object in reverse order. */
function reverseKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((item: unknown) => reverseKeys(item));
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .reverse()
        .map(([key, nested]) => [key, reverseKeys(nested)]),
    );
  }
  return value;
}

describe('verifyRecordIntegrity', () => {
  const record = makeRecord();
  const { canonical, hash } = canonicalizeRecord(record);

  it('matches the canonical text', () => {
    const result = verifyRecordIntegrity(canonical, hash);
    expect(result).toEqual({ ok: true, computedHash: hash, expectedHash: hash, error: null });
  });

  it('matches pretty-printed JSON of the same record', () => {
    const result = verifyRecordIntegrity(JSON.stringify(record, null, 2), hash);
    expect(result.ok).toBe(true);
    expect(result.computedHash).toBe(hash);
  });

  it('matches JSON whose keys are in a different order, at every depth', () => {
    // Rebuild the record with the keys of every object reversed, so the JSON text arrives in an
    // order that is nowhere near canonical order. Re-canonicalising must undo all of it.
    const reordered = JSON.stringify(reverseKeys(record));
    expect(reordered).not.toBe(canonical);
    expect(Object.keys(JSON.parse(reordered) as object)).not.toEqual(Object.keys(record));
    expect(verifyRecordIntegrity(reordered, hash).ok).toBe(true);
  });

  it('accepts an uppercase expected hash by normalising it', () => {
    const result = verifyRecordIntegrity(canonical, hash.toUpperCase());
    expect(result.ok).toBe(true);
    expect(result.expectedHash).toBe(hash);
  });

  it('reports a mismatch without throwing', () => {
    const wrong = `${'0'.repeat(63)}1`;
    const result = verifyRecordIntegrity(canonical, wrong);
    expect(result.ok).toBe(false);
    expect(result.computedHash).toBe(hash);
    expect(result.error).toMatch(/does not match/);
  });

  it('reports unparseable JSON without throwing', () => {
    const result = verifyRecordIntegrity('{not json', hash);
    expect(result.ok).toBe(false);
    expect(result.computedHash).toBe('');
    expect(result.error).toMatch(/could not be parsed/);
  });

  it('reports a malformed expected hash', () => {
    const result = verifyRecordIntegrity(canonical, 'deadbeef');
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/64 lowercase hex/);
  });
});

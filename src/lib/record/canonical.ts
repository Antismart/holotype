/**
 * RFC 8785 (JSON Canonicalization Scheme) serialisation, plus the SHA-256 helpers that turn a
 * record into the hash we anchor on Solana.
 *
 * Why hand-written: the hash of a record is a published commitment. `JSON.stringify` makes no
 * promise about property order, so two servers could hash the same record to two different
 * values. JCS removes every degree of freedom — object keys sorted by UTF-16 code unit, no
 * insignificant whitespace, one fixed number format, one fixed string escape set — so the same
 * data always produces the same bytes.
 *
 * What this module does not do: it does not validate a record (that is `schema.ts`), it does not
 * talk to the network, and it does not know what a record means. It serialises JSON data and
 * hashes bytes.
 */

import { createHash } from 'node:crypto';

import type { TokenRecord } from './types';

/** Two-character escapes RFC 8785 requires in preference to a `\uXXXX` form. */
const SHORT_ESCAPES: Readonly<Record<string, string>> = {
  '\b': '\\b',
  '\t': '\\t',
  '\n': '\\n',
  '\f': '\\f',
  '\r': '\\r',
  '"': '\\"',
  '\\': '\\\\',
};

/** `\uXXXX` with lowercase hex, as RFC 8785 §3.2.2.2 specifies. */
function unicodeEscape(codeUnit: number): string {
  return `\\u${codeUnit.toString(16).padStart(4, '0')}`;
}

/**
 * Serialise a string literal: shortest escape where one exists, `\u00xx` for other C0 controls,
 * `\udXXX` for an unpaired surrogate, and the literal character for everything else.
 *
 * Well-formed surrogate pairs are emitted literally (the output is UTF-8 text, not ASCII), which
 * is what RFC 8785 asks for; only *lone* surrogates are escaped, because they cannot be encoded
 * as UTF-8 and would otherwise make the output depend on the encoder's error handling.
 */
function serialiseString(value: string): string {
  let out = '"';
  for (let i = 0; i < value.length; i += 1) {
    const char = value.charAt(i);
    const code = value.charCodeAt(i);
    const short = SHORT_ESCAPES[char];
    if (short !== undefined) {
      out += short;
      continue;
    }
    if (code < 0x20) {
      out += unicodeEscape(code);
      continue;
    }
    if (code >= 0xd800 && code <= 0xdfff) {
      if (code <= 0xdbff) {
        const next = value.charCodeAt(i + 1);
        if (next >= 0xdc00 && next <= 0xdfff) {
          out += char + value.charAt(i + 1);
          i += 1;
          continue;
        }
      }
      out += unicodeEscape(code);
      continue;
    }
    out += char;
  }
  return `${out}"`;
}

/**
 * Serialise a number the way ECMAScript's `Number::toString` does, which is the shortest decimal
 * form that round-trips — the format RFC 8785 §3.2.2.3 adopts.
 *
 * `String(n)` is the spec algorithm, so it is used rather than re-derived: it yields `1e+30`,
 * `1e-7`, `0.000001` and `9007199254740992` exactly as the JCS test vectors require. The one
 * adjustment is negative zero, which JCS folds into `0`. NaN and the infinities are not JSON
 * numbers and are rejected rather than coerced, so a broken upstream value can never be hashed
 * into a record as if it were data.
 */
function serialiseNumber(value: number): string {
  if (!Number.isFinite(value)) {
    throw new TypeError(
      `canonicalize: ${Number.isNaN(value) ? 'NaN' : String(value)} is not a JSON number`,
    );
  }
  if (value === 0) return '0';
  return String(value);
}

/** Values JSON has no representation for; in an array they become `null`, as in `JSON.stringify`. */
function isUnrepresentable(value: unknown): boolean {
  const type = typeof value;
  return value === undefined || type === 'function' || type === 'symbol';
}

/** Compare by UTF-16 code unit, which is what `<` on strings already does. */
function compareCodeUnits(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

function serialiseValue(value: unknown, stack: object[]): string {
  if (value === null) return 'null';

  const type = typeof value;
  if (type === 'boolean') return value === true ? 'true' : 'false';
  if (type === 'number') return serialiseNumber(value as number);
  if (type === 'string') return serialiseString(value as string);
  if (type === 'bigint') {
    throw new TypeError('canonicalize: bigint has no JSON representation');
  }
  if (isUnrepresentable(value)) {
    throw new TypeError(`canonicalize: ${type} has no JSON representation`);
  }

  const object = value as object;
  if (stack.includes(object)) {
    throw new TypeError('canonicalize: value contains a cycle');
  }

  const toJson = (object as { toJSON?: unknown }).toJSON;
  if (typeof toJson === 'function') {
    const replaced: unknown = (object as { toJSON: () => unknown }).toJSON();
    return serialiseValue(replaced, [...stack, object]);
  }

  const nextStack = [...stack, object];

  if (Array.isArray(object)) {
    const items = object.map((item: unknown) =>
      isUnrepresentable(item) ? 'null' : serialiseValue(item, nextStack),
    );
    return `[${items.join(',')}]`;
  }

  const entries = Object.keys(object)
    .filter((key) => !isUnrepresentable((object as Record<string, unknown>)[key]))
    .sort(compareCodeUnits)
    .map(
      (key) =>
        `${serialiseString(key)}:${serialiseValue(
          (object as Record<string, unknown>)[key],
          nextStack,
        )}`,
    );
  return `{${entries.join(',')}}`;
}

/**
 * Canonicalise JSON data to the single byte string RFC 8785 defines for it.
 *
 * Accepts the JSON data model plus anything carrying `toJSON()` (so a `Date` serialises like it
 * would under `JSON.stringify`). Object properties whose value is `undefined`, a function or a
 * symbol are dropped and such array elements become `null`, matching `JSON.stringify`. Throws on
 * NaN, the infinities, `bigint`, a bare `undefined` and cyclic input, because silently coercing
 * any of those would put a value in a record that no source ever reported.
 */
export function canonicalize(value: unknown): string {
  return serialiseValue(value, []);
}

/** Lowercase SHA-256 hex of a string (hashed as UTF-8) or of raw bytes. */
export function sha256Hex(input: string | Uint8Array): string {
  const hash = createHash('sha256');
  hash.update(typeof input === 'string' ? Buffer.from(input, 'utf8') : input);
  return hash.digest('hex');
}

/**
 * The hash a record is published and anchored under: SHA-256 of its canonical JSON.
 *
 * It covers the record only. The hash, the anchor and the byte count live outside `TokenRecord`
 * precisely so that learning them later cannot change the value they commit to.
 */
export function hashRecord(record: TokenRecord): string {
  return sha256Hex(canonicalize(record));
}

/**
 * Canonical form, hash and byte length of a record in one pass.
 *
 * A convenience for whoever assembles a `StoredRecord`: it keeps `canonicalBytes` measured in
 * UTF-8 bytes of the exact text that was hashed, rather than in UTF-16 string length.
 */
export function canonicalizeRecord(record: TokenRecord): {
  canonical: string;
  hash: string;
  canonicalBytes: number;
} {
  const canonical = canonicalize(record);
  return {
    canonical,
    hash: sha256Hex(canonical),
    canonicalBytes: Buffer.byteLength(canonical, 'utf8'),
  };
}

const HASH_PATTERN = /^[0-9a-f]{64}$/;

/**
 * Re-check a record's hash from its JSON text, the way the verify page does.
 *
 * The text is parsed and re-canonicalised, so it verifies whether or not it arrived in canonical
 * form — a reader who pretty-printed the JSON still gets a match. It never throws: a parse
 * failure or a malformed expected hash comes back as `ok: false` with `error` set, because this
 * runs behind a page where an exception would read as "something broke" rather than "no match".
 */
export function verifyRecordIntegrity(
  recordJson: string,
  expectedHash: string,
): { ok: boolean; computedHash: string; expectedHash: string; error: string | null } {
  const normalisedExpected = expectedHash.trim().toLowerCase();

  let parsed: unknown;
  try {
    parsed = JSON.parse(recordJson);
  } catch (cause) {
    return {
      ok: false,
      computedHash: '',
      expectedHash: normalisedExpected,
      error: `record JSON could not be parsed: ${cause instanceof Error ? cause.message : String(cause)}`,
    };
  }

  let computedHash: string;
  try {
    computedHash = sha256Hex(canonicalize(parsed));
  } catch (cause) {
    return {
      ok: false,
      computedHash: '',
      expectedHash: normalisedExpected,
      error: `record JSON could not be canonicalised: ${
        cause instanceof Error ? cause.message : String(cause)
      }`,
    };
  }

  if (!HASH_PATTERN.test(normalisedExpected)) {
    return {
      ok: false,
      computedHash,
      expectedHash: normalisedExpected,
      error: 'expected hash is not 64 lowercase hex characters',
    };
  }

  return {
    ok: computedHash === normalisedExpected,
    computedHash,
    expectedHash: normalisedExpected,
    error:
      computedHash === normalisedExpected ? null : 'computed hash does not match expected hash',
  };
}

import { describe, expect, it } from 'vitest';

import {
  ADDRESS_LENGTH,
  InvalidAddressError,
  assertMint,
  decodeBase58,
  encodeBase58,
  isValidSolanaAddress,
} from './address';

/** Hand-built base58 strings. Every one decodes to the byte length named in its key. */
const BYTES_32 = '3yYFBt8oxk2V4tEhF7Z6LgmWdnE9LDeWYfEZjNRb7MgG';
const BYTES_32_WITH_LEADING_ZEROS = '11D5ajjhqWRHj6uRDdynwXmVvqxHVKxYRvhjMG2Ucu';
const BYTES_31 = '44bLjnDrQn3MYvPBY1PVuVJGd29vUKirr6FgLDEnfG9';
const BYTES_33 = '22emoB76GkpsmDUqUiNRJbchW9gzk9dsFFyxcGa6mdHRPD';
const WELL_KNOWN_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';

describe('decodeBase58', () => {
  it('decodes a 32-byte address', () => {
    expect(decodeBase58(BYTES_32)).toHaveLength(ADDRESS_LENGTH);
  });

  it('keeps leading zero bytes, one per leading "1"', () => {
    const decoded = decodeBase58(BYTES_32_WITH_LEADING_ZEROS);
    expect(decoded).toHaveLength(32);
    expect(Array.from(decoded.subarray(0, 2))).toEqual([0, 0]);
  });

  it('rejects characters outside the base58 alphabet', () => {
    for (const bad of ['0', 'O', 'I', 'l', '+', '/', '=']) {
      expect(() => decodeBase58(`${BYTES_32.slice(0, 43)}${bad}`)).toThrow(InvalidAddressError);
    }
  });

  it('rejects the empty string', () => {
    expect(() => decodeBase58('')).toThrow(InvalidAddressError);
  });

  it('round-trips through encodeBase58', () => {
    for (const value of [BYTES_32, BYTES_32_WITH_LEADING_ZEROS, BYTES_31, WELL_KNOWN_MINT]) {
      expect(encodeBase58(decodeBase58(value))).toBe(value);
    }
  });

  it('encodes an all-zero key as a run of ones', () => {
    expect(encodeBase58(new Uint8Array(32))).toBe('1'.repeat(32));
  });
});

describe('isValidSolanaAddress', () => {
  it('accepts real-shaped 32-byte addresses', () => {
    for (const value of [BYTES_32, BYTES_32_WITH_LEADING_ZEROS, WELL_KNOWN_MINT]) {
      expect(isValidSolanaAddress(value)).toBe(true);
    }
  });

  it('rejects base58 that decodes to the wrong length', () => {
    expect(isValidSolanaAddress(BYTES_31)).toBe(false);
    expect(isValidSolanaAddress(BYTES_33)).toBe(false);
  });

  it('rejects strings that only look base58-shaped', () => {
    const cases = [
      '',
      '   ',
      'not an address',
      '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed',
      // 44 characters from the right alphabet, but they decode to 33 bytes.
      'zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz',
      // 44 characters containing base58's excluded glyphs.
      '0OIl0OIl0OIl0OIl0OIl0OIl0OIl0OIl0OIl0OIl0OIl',
      `${WELL_KNOWN_MINT} `,
    ];
    for (const value of cases) {
      expect(isValidSolanaAddress(value), value).toBe(false);
    }
  });

  it('is not satisfied by a character-class check alone', () => {
    // 44 characters, every one of them valid base58, so a character-class regex waves it
    // through. It decodes to 33 bytes, so it is not an address.
    const overflowing = 'z'.repeat(44);
    expect(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(overflowing)).toBe(true);
    expect(decodeBase58(overflowing)).toHaveLength(33);
    expect(isValidSolanaAddress(overflowing)).toBe(false);
  });
});

describe('assertMint', () => {
  it('returns the trimmed address', () => {
    expect(assertMint(`  ${WELL_KNOWN_MINT}  `)).toBe(WELL_KNOWN_MINT);
  });

  it('throws InvalidAddressError with the offending value attached', () => {
    try {
      assertMint(BYTES_31);
      expect.unreachable('assertMint should have thrown');
    } catch (error) {
      expect(error).toBeInstanceOf(InvalidAddressError);
      expect((error as InvalidAddressError).value).toBe(BYTES_31);
      expect((error as InvalidAddressError).message).toContain('31 bytes');
    }
  });

  it('throws on an empty or non-base58 value', () => {
    expect(() => assertMint('')).toThrow(InvalidAddressError);
    expect(() => assertMint('   ')).toThrow(InvalidAddressError);
    expect(() => assertMint('hello, world')).toThrow(InvalidAddressError);
  });
});

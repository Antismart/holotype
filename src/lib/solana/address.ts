/**
 * Base58 handling and mint address validation.
 *
 * Validation decodes the string rather than matching a character class: `isValidSolanaAddress`
 * answers "does this decode to exactly 32 bytes", which is the only question an address can be
 * asked offline. It says nothing about whether the account exists, is a mint, or is on the
 * ed25519 curve.
 */

/** The Bitcoin/Solana base58 alphabet: no 0, O, I or l. */
const ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

const ALPHABET_INDEX: ReadonlyMap<string, number> = new Map(
  Array.from(ALPHABET, (character, index) => [character, index] as const),
);

/** Length in bytes of a Solana address (an ed25519 public key). */
export const ADDRESS_LENGTH = 32;

/** Thrown when a value that must be a Solana address is not one. */
export class InvalidAddressError extends Error {
  /** The rejected value, kept so a caller can quote it back to a user. */
  readonly value: string;

  constructor(value: string, reason: string) {
    super(`Invalid Solana address: ${reason}`);
    this.name = 'InvalidAddressError';
    this.value = value;
  }
}

/**
 * Decodes a base58 string to bytes.
 *
 * Throws `InvalidAddressError` on an empty string or any character outside the base58 alphabet.
 * Does not check the length of the result — callers that need 32 or 64 bytes check that
 * themselves.
 */
export function decodeBase58(value: string): Uint8Array {
  if (value.length === 0) {
    throw new InvalidAddressError(value, 'empty string');
  }
  let numeric = 0n;
  for (const character of value) {
    const digit = ALPHABET_INDEX.get(character);
    if (digit === undefined) {
      throw new InvalidAddressError(value, `character ${JSON.stringify(character)} is not base58`);
    }
    numeric = numeric * 58n + BigInt(digit);
  }
  const bytes: number[] = [];
  while (numeric > 0n) {
    bytes.unshift(Number(numeric % 256n));
    numeric /= 256n;
  }
  // Each leading '1' encodes one leading zero byte, which the big-integer pass drops.
  let leadingZeros = 0;
  for (const character of value) {
    if (character !== '1') break;
    leadingZeros += 1;
  }
  const out = new Uint8Array(leadingZeros + bytes.length);
  out.set(bytes, leadingZeros);
  return out;
}

/** Encodes bytes as base58. The inverse of {@link decodeBase58}; empty input encodes as `'1'`. */
export function encodeBase58(bytes: Uint8Array): string {
  let numeric = 0n;
  for (const byte of bytes) {
    numeric = numeric * 256n + BigInt(byte);
  }
  let out = '';
  while (numeric > 0n) {
    out = (ALPHABET[Number(numeric % 58n)] ?? '') + out;
    numeric /= 58n;
  }
  for (const byte of bytes) {
    if (byte !== 0) break;
    out = `1${out}`;
  }
  return out === '' ? '1' : out;
}

/**
 * True when `value` is base58 that decodes to exactly 32 bytes.
 *
 * This is a syntactic check only: it does not reach the network and does not care whether the
 * address is a mint, a wallet or a program.
 */
export function isValidSolanaAddress(value: string): boolean {
  if (typeof value !== 'string' || value.length === 0) return false;
  try {
    return decodeBase58(value).length === ADDRESS_LENGTH;
  } catch {
    return false;
  }
}

/**
 * Returns `value` trimmed when it is a usable mint address, otherwise throws
 * `InvalidAddressError`.
 *
 * Only the address's shape is checked. Whether a mint account exists under it is
 * `MintReader`'s business.
 */
export function assertMint(value: string): string {
  const candidate = typeof value === 'string' ? value.trim() : '';
  if (candidate.length === 0) {
    throw new InvalidAddressError(String(value), 'empty string');
  }
  let decoded: Uint8Array;
  try {
    decoded = decodeBase58(candidate);
  } catch (error) {
    if (error instanceof InvalidAddressError) throw error;
    throw new InvalidAddressError(candidate, 'not base58');
  }
  if (decoded.length !== ADDRESS_LENGTH) {
    throw new InvalidAddressError(
      candidate,
      `decodes to ${decoded.length} bytes, expected ${ADDRESS_LENGTH}`,
    );
  }
  return candidate;
}

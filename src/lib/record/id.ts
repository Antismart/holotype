/**
 * Catalogue numbers: `HT-YYYYMMDD-XXXXXX`.
 *
 * A record is a specimen, so it gets a specimen label. The date segment is the UTC capture date,
 * which makes a list of records sort chronologically and makes a number readable out loud. The
 * six-character suffix is Crockford base32, chosen because it has no `I`, `L`, `O` or `U`, so a
 * number read off a screen and typed back in does not become a different record.
 *
 * A catalogue number is not a hash and proves nothing by itself: it names a record, while the
 * record's SHA-256 is what commits to its contents.
 */

import { createHash, randomBytes } from 'node:crypto';

import type { Iso8601 } from './types';
import { utcParts } from './time';

/** Crockford base32 digits: no `I`, `L`, `O` or `U`, so nothing reads as something else. */
export const CROCKFORD_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** Number of base32 characters in the suffix. */
const SUFFIX_LENGTH = 6;

/** Shape of a catalogue number. Exported for route validation, which should not re-derive it. */
export const RECORD_ID_PATTERN = /^HT-(\d{8})-([0-9ABCDEFGHJKMNPQRSTVWXYZ]{6})$/;

/** Map bytes to Crockford base32 digits, five bits per character. */
function encodeSuffix(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < SUFFIX_LENGTH; i += 1) {
    const byte = bytes[i] ?? 0;
    out += CROCKFORD_ALPHABET.charAt(byte & 0x1f);
  }
  return out;
}

/**
 * Build a catalogue number for a capture.
 *
 * `capturedAt` must be a UTC ISO 8601 timestamp and supplies the date segment; it throws
 * otherwise, because a record whose label disagrees with its capture time would be worse than no
 * record. `entropy` makes the suffix a pure function of the string given — the same entropy and
 * the same date always produce the same number, which is how tests and fixture captures stay
 * deterministic. Without it the suffix comes from `randomBytes`.
 *
 * This does not check the number is unused. Uniqueness is the store's business; with 32^6 (just
 * over a billion) suffixes per day, collisions are the store's rare case to reject, not
 * something this function can see.
 */
export function makeRecordId(capturedAt: Iso8601, entropy?: string): string {
  const { compactDate } = utcParts(capturedAt);
  const bytes =
    entropy === undefined
      ? new Uint8Array(randomBytes(SUFFIX_LENGTH))
      : new Uint8Array(createHash('sha256').update(`${capturedAt}|${entropy}`, 'utf8').digest());
  return `HT-${compactDate}-${encodeSuffix(bytes)}`;
}

/**
 * True when `value` is a well-formed catalogue number whose date segment is a real calendar date.
 *
 * It says nothing about whether such a record exists; that is a store lookup.
 */
export function isRecordId(value: string): boolean {
  const match = RECORD_ID_PATTERN.exec(value);
  if (match === null) return false;
  const date = match[1];
  if (date === undefined) return false;
  const year = Number(date.slice(0, 4));
  const month = Number(date.slice(4, 6));
  const day = Number(date.slice(6, 8));
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const asDate = new Date(Date.UTC(year, month - 1, day));
  return (
    asDate.getUTCFullYear() === year &&
    asDate.getUTCMonth() === month - 1 &&
    asDate.getUTCDate() === day
  );
}

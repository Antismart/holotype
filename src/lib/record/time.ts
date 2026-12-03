/**
 * UTC timestamp helpers shared by the record modules.
 *
 * Every instant in a record is an `Iso8601` string in UTC with milliseconds, because the record
 * is hashed: two servers in two time zones must write the same characters for the same instant.
 * These helpers are the only place that decides what a timestamp looks like.
 *
 * They do not read the clock. Nothing in a record may depend on when the record was serialised,
 * so there is deliberately no `now()` here.
 */

import type { Iso8601 } from './types';

/** UTC ISO 8601, `Z` suffix required, up to three fractional digits. */
const ISO_UTC_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;

/** Epoch milliseconds below this are read as epoch *seconds* instead (year ~2001 cutoff). */
const SECONDS_CUTOFF_MS = 1e12;

const MIN_EPOCH_MS = 0;
const MAX_EPOCH_MS = Date.UTC(9999, 11, 31, 23, 59, 59, 999);

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

/**
 * True when `value` is a UTC ISO 8601 timestamp that names a real instant.
 *
 * Both halves matter: `2026-13-02T00:00:00Z` matches the shape but is not a date, and
 * `2026-12-02T09:41:07+01:00` names a real instant but is not the spelling a record uses.
 */
export function isIso8601Utc(value: unknown): value is Iso8601 {
  if (typeof value !== 'string' || !ISO_UTC_PATTERN.test(value)) return false;
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) return false;
  return new Date(ms).toISOString().startsWith(value.slice(0, 19));
}

/** Parse a UTC ISO 8601 timestamp, or throw. Use for values already known to be well-formed. */
export function parseIso8601Utc(value: Iso8601): Date {
  if (!isIso8601Utc(value)) {
    throw new TypeError(`not a UTC ISO 8601 timestamp: ${JSON.stringify(value)}`);
  }
  return new Date(Date.parse(value));
}

/**
 * Coerce an upstream timestamp to the record spelling, or `null` when it cannot be read.
 *
 * Accepts an ISO string, a `Date`, epoch seconds and epoch milliseconds (a number below 10^12 is
 * read as seconds, which is how the upstream chart and trade endpoints report time). Returns
 * `null` rather than a guess for anything else — an unreadable timestamp is a missing field, not
 * a reason to invent one.
 */
export function toIso8601Utc(value: unknown): Iso8601 | null {
  let ms: number | null = null;

  if (value instanceof Date) {
    ms = value.getTime();
  } else if (typeof value === 'number') {
    ms = Math.abs(value) < SECONDS_CUTOFF_MS ? value * 1000 : value;
  } else if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed === '') return null;
    if (/^-?\d+(?:\.\d+)?$/.test(trimmed)) {
      const numeric = Number(trimmed);
      ms = Math.abs(numeric) < SECONDS_CUTOFF_MS ? numeric * 1000 : numeric;
    } else {
      const parsed = Date.parse(trimmed);
      ms = Number.isFinite(parsed) ? parsed : null;
    }
  }

  if (ms === null || !Number.isFinite(ms)) return null;
  const rounded = Math.round(ms);
  if (rounded < MIN_EPOCH_MS || rounded > MAX_EPOCH_MS) return null;
  return new Date(rounded).toISOString();
}

/** Calendar parts of a UTC timestamp, for catalogue numbers and citations. Throws if invalid. */
export function utcParts(value: Iso8601): {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  monthName: string;
  /** `YYYYMMDD`, the date segment of a catalogue number. */
  compactDate: string;
} {
  const date = parseIso8601Utc(value);
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth() + 1;
  const day = date.getUTCDate();
  const pad = (n: number): string => String(n).padStart(2, '0');
  return {
    year,
    month,
    day,
    hour: date.getUTCHours(),
    minute: date.getUTCMinutes(),
    second: date.getUTCSeconds(),
    monthName: MONTH_NAMES[month - 1] ?? '',
    compactDate: `${String(year).padStart(4, '0')}${pad(month)}${pad(day)}`,
  };
}

/** Whole and fractional days from `from` to `to`; negative when `to` precedes `from`. */
export function daysBetween(from: Iso8601, to: Iso8601): number {
  const a = parseIso8601Utc(from).getTime();
  const b = parseIso8601Utc(to).getTime();
  return (b - a) / 86_400_000;
}

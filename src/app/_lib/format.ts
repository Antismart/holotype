import {
  formatCount as formatCountValue,
  formatNumber,
  formatPercent,
  formatSignedPercent,
  formatUsd as formatUsdValue,
} from '@/lib/record';

/**
 * Presentation-only formatting for the web layer.
 *
 * Number and percentage rendering belongs to the Record core, which already formats
 * locale-independently so that the same figure reads identically in a caveat, a diff sentence and
 * a table cell. The functions here are thin adapters that add one thing the core deliberately
 * does not: a `null` input returns `null` instead of a number, so a caller is forced to decide
 * what to say about a missing value rather than printing `$0.00`.
 *
 * The date, duration, byte and base-unit helpers are local because they only ever appear in the
 * interface and never inside a hashed record.
 */

/**
 * Formats a USD amount, or returns `null` when there is nothing to format.
 *
 * Never substitutes `$0`: a missing price and a price of zero are different claims.
 */
export function formatUsd(value: number | null | undefined): string | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  return formatUsdValue(value);
}

/**
 * Formats a percentage already expressed in percentage points (`71.43` -> `71.4%`).
 *
 * Does not multiply by 100 and does not clamp.
 */
export function formatPct(value: number | null | undefined, digits = 1): string | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  return formatPercent(value, digits);
}

/** Formats a percentage with an explicit sign, for change and delta columns. */
export function formatSignedPct(value: number | null | undefined, digits = 1): string | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  return formatSignedPercent(value, digits);
}

/** Formats a count with thousands separators, or returns `null` when absent. */
export function formatCount(value: number | null | undefined): string | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  return formatCountValue(value);
}

/** Formats a reported score to two decimals without rescaling, weighting or grading it. */
export function formatScore(value: number | null | undefined): string | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  return formatNumber(value, 2);
}

/** Formats a duration in milliseconds as `1,240 ms`, or `3.42 s` past one second. */
export function formatDuration(ms: number | null | undefined): string | null {
  if (typeof ms !== 'number' || !Number.isFinite(ms)) return null;
  if (ms < 1000) return `${formatCountValue(Math.round(ms))} ms`;
  return `${formatNumber(ms / 1000, 2)} s`;
}

/** Formats a byte count as `12,480 bytes`. Plural-aware, no binary prefixes. */
export function formatBytes(value: number | null | undefined): string | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  return `${formatCountValue(value)} ${value === 1 ? 'byte' : 'bytes'}`;
}

/**
 * Renders an ISO 8601 instant as `2026-12-02 09:41:07 UTC`.
 *
 * Always UTC and always this shape, because a capture time is part of the evidence and must not
 * shift with the reader's timezone or the server's. An unparseable value is returned unchanged so
 * that a malformed instant is visible rather than hidden behind a fallback.
 */
export function formatInstant(iso: string | null | undefined): string | null {
  if (typeof iso !== 'string' || iso.length === 0) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const pad = (n: number) => String(n).padStart(2, '0');
  return (
    `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())} ` +
    `${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())} UTC`
  );
}

/**
 * Shortens a long opaque string for display, keeping both ends.
 *
 * Display only. Callers keep the full value in `title` and in anything copyable, because a
 * truncated address is not an address.
 */
export function truncateMiddle(value: string, head = 6, tail = 6): string {
  if (value.length <= head + tail + 1) return value;
  return `${value.slice(0, head)}…${value.slice(-tail)}`;
}

/**
 * Converts a base-unit decimal string into a human token amount using `decimals`.
 *
 * Done with string arithmetic rather than `Number`, so a supply of 10^18 base units keeps every
 * digit. Returns `null` when either input is missing or the amount is not all digits — in which
 * case the caller should show the raw base-unit string rather than an approximation.
 */
export function formatTokenAmount(
  rawAmount: string | null | undefined,
  decimals: number | null | undefined,
): string | null {
  if (typeof rawAmount !== 'string' || rawAmount.trim() === '') return null;
  const negative = rawAmount.startsWith('-');
  const digits = (negative ? rawAmount.slice(1) : rawAmount).trim();
  if (!/^\d+$/.test(digits)) return null;
  const places =
    typeof decimals === 'number' && Number.isInteger(decimals) && decimals >= 0 ? decimals : 0;
  const padded = digits.padStart(places + 1, '0');
  const whole = padded.slice(0, padded.length - places);
  const fraction = places === 0 ? '' : padded.slice(padded.length - places).replace(/0+$/, '');
  const groupedWhole = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const sign = negative ? '-' : '';
  return fraction === '' ? `${sign}${groupedWhole}` : `${sign}${groupedWhole}.${fraction}`;
}

/**
 * Format a fractional number with enough decimals to stay meaningful.
 *
 * Two decimals is wrong for this product. Long-tail token prices are routinely far below a cent,
 * so a fixed scale rendered a price of 0.0041 falling to 0.00016 as "0.00" changing to "0.00"
 * beside a -96.1% delta: the table contradicting itself, and a reader seeing a zero where the
 * figure is not zero. Below 1 the scale follows the magnitude instead, keeping roughly three
 * significant figures, and very small values fall back to exponential rather than rounding away.
 */
function formatFractional(value: number): string {
  const magnitude = Math.abs(value);
  if (magnitude >= 1) return formatNumber(value, 2);
  if (magnitude === 0) return '0';
  if (magnitude < 1e-9) return value.toExponential(2);
  const decimals = Math.min(12, Math.ceil(-Math.log10(magnitude)) + 2);
  return formatNumber(value, decimals);
}

/**
 * Renders a diff's `before`/`after` value for the comparison table.
 *
 * Keeps the distinction between absent and zero visible: `null` becomes the words `not present`,
 * never a dash and never `0`.
 */
export function formatDiffValue(value: unknown): string {
  if (value === null || value === undefined) return 'not present';
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return String(value);
    return Number.isInteger(value) ? formatCountValue(value) : formatFractional(value);
  }
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'string') return value === '' ? 'empty string' : value;
  return JSON.stringify(value);
}

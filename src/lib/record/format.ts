/**
 * Locale-independent number and address formatting for caveat evidence and diff sentences.
 *
 * `toLocaleString` is deliberately avoided: its output depends on the ICU data the process was
 * built with, and caveat text goes inside a hashed record. These functions produce the same
 * characters on every machine.
 *
 * They format; they do not alter data. A record's numbers stay exactly as the source reported
 * them — only the prose about them is rounded for reading.
 */

/**
 * Round to `decimals` places, half away from zero.
 *
 * A result of zero is returned as positive zero: a small negative value that rounds away should
 * read as `0`, never as `-0`.
 */
export function roundTo(value: number, decimals: number): number {
  if (!Number.isFinite(value)) return value;
  const factor = 10 ** decimals;
  const scaled = value * factor;
  const rounded = value < 0 ? -Math.round(-scaled) : Math.round(scaled);
  if (rounded === 0) return 0;
  return rounded / factor;
}

/** Group an integer digit string with commas: `1204` -> `1,204`. */
function groupThousands(digits: string): string {
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/** Fixed-decimal, comma-grouped plain number: `412000` at 2 decimals -> `412,000.00`. */
export function formatNumber(value: number, decimals: number): string {
  const sign = value < 0 ? '-' : '';
  const fixed = Math.abs(value).toFixed(decimals);
  const [whole = '0', fraction] = fixed.split('.');
  const grouped = groupThousands(whole);
  return fraction === undefined ? `${sign}${grouped}` : `${sign}${grouped}.${fraction}`;
}

/** Comma-grouped count: `1204` -> `1,204`. */
export function formatCount(value: number): string {
  return formatNumber(Math.trunc(value), 0);
}

/**
 * USD amount with a `$` and as many decimals as the magnitude needs.
 *
 * Long-tail token prices are routinely below a cent, so small values keep significant digits
 * instead of collapsing to `$0.00`.
 */
export function formatUsd(value: number): string {
  const magnitude = Math.abs(value);
  const sign = value < 0 ? '-' : '';
  if (magnitude === 0) return '$0.00';
  if (magnitude >= 1) return `${sign}$${formatNumber(magnitude, 2)}`;
  if (magnitude >= 0.01) return `${sign}$${formatNumber(magnitude, 4)}`;
  const digits = magnitude.toFixed(12).replace(/0+$/, '');
  // Below what twelve decimals can show, say it in exponential form rather than as `$0.0`: a
  // non-zero amount must never be printed as if it were zero.
  if (Number(digits) === 0) return `${sign}$${magnitude.toExponential()}`;
  return `${sign}$${digits}`;
}

/** Percentage with one decimal by default: `71.43` -> `71.4%`. */
export function formatPercent(value: number, decimals = 1): string {
  return `${formatNumber(value, decimals)}%`;
}

/** Percentage with an explicit sign, for deltas: `-96.21` -> `-96.2%`. */
export function formatSignedPercent(value: number, decimals = 1): string {
  if (value > 0) return `+${formatPercent(value, decimals)}`;
  if (value < 0) return `-${formatPercent(Math.abs(value), decimals)}`;
  return formatPercent(0, decimals);
}

/**
 * Shorten a base58 address for prose: `4xQ1Ab...k9ab`.
 *
 * For labels and sentences only. The full value always stays in the data so a reader can copy
 * it; nothing in a record is ever stored truncated.
 */
export function shortAddress(address: string): string {
  if (address.length <= 14) return address;
  return `${address.slice(0, 6)}...${address.slice(-4)}`;
}

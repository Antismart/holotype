import { describe, expect, it } from 'vitest';

import {
  formatCount,
  formatNumber,
  formatPercent,
  formatSignedPercent,
  formatUsd,
  roundTo,
  shortAddress,
} from './format';

describe('roundTo', () => {
  it('rounds half away from zero, symmetrically', () => {
    expect(roundTo(2.5, 0)).toBe(3);
    expect(roundTo(-2.5, 0)).toBe(-3);
    expect(roundTo(0.5, 0)).toBe(1);
    expect(roundTo(-0.5, 0)).toBe(-1);
  });

  it('rounds at the decimal boundary in both directions', () => {
    expect(roundTo(96.205, 2)).toBe(96.21);
    expect(roundTo(96.204, 2)).toBe(96.2);
    expect(roundTo(-96.215, 2)).toBe(-96.22);
    expect(roundTo(-96.214, 2)).toBe(-96.21);
  });

  it('keeps a value that needs no rounding exactly as it is', () => {
    expect(roundTo(41.2, 2)).toBe(41.2);
    expect(roundTo(0, 2)).toBe(0);
    expect(roundTo(412000, 2)).toBe(412000);
  });

  it('does not pretend to fix binary floating point', () => {
    // 1.005 is really 1.00499999999999989…, so it rounds down. This is why a record's own
    // numbers are never rounded — only the prose about them is.
    expect(roundTo(1.005, 2)).toBe(1);
    expect(roundTo(1.015, 2)).toBe(1.01);
    expect(roundTo(2.675, 2)).toBe(2.68);
  });

  it('never turns a small negative into negative zero', () => {
    expect(roundTo(-0.004, 2)).toBe(0);
    expect(Object.is(roundTo(-0.004, 2), -0)).toBe(false);
  });

  it('passes a non-finite value through rather than inventing a number', () => {
    expect(roundTo(Number.NaN, 2)).toBeNaN();
    expect(roundTo(Number.POSITIVE_INFINITY, 2)).toBe(Number.POSITIVE_INFINITY);
  });
});

describe('formatNumber', () => {
  it('groups thousands and keeps the requested decimals', () => {
    expect(formatNumber(412000, 2)).toBe('412,000.00');
    expect(formatNumber(1204, 0)).toBe('1,204');
    expect(formatNumber(1000000, 2)).toBe('1,000,000.00');
    expect(formatNumber(999, 0)).toBe('999');
  });

  it('groups a long integer part correctly', () => {
    expect(formatNumber(1234567890, 0)).toBe('1,234,567,890');
  });

  it('keeps the sign outside the grouping', () => {
    expect(formatNumber(-412000, 2)).toBe('-412,000.00');
    expect(formatNumber(-1204.5, 1)).toBe('-1,204.5');
  });

  it('writes negative zero as zero, with no sign', () => {
    expect(formatNumber(-0, 2)).toBe('0.00');
    expect(formatNumber(-0, 0)).toBe('0');
  });

  it('does not group the fractional digits', () => {
    expect(formatNumber(1.123456, 6)).toBe('1.123456');
  });

  it('is independent of the host locale', () => {
    // Commas for thousands and a dot for the decimal, always — a caveat's text is hashed.
    expect(formatNumber(1234.5, 2)).toBe('1,234.50');
  });
});

describe('formatCount', () => {
  it('groups a count', () => {
    expect(formatCount(1204)).toBe('1,204');
    expect(formatCount(0)).toBe('0');
    expect(formatCount(40)).toBe('40');
  });

  it('truncates rather than rounds, so a count is never inflated', () => {
    expect(formatCount(1204.9)).toBe('1,204');
    expect(formatCount(-1204.9)).toBe('-1,204');
  });
});

describe('formatUsd', () => {
  it('uses two decimals from a dollar upwards', () => {
    expect(formatUsd(412000)).toBe('$412,000.00');
    expect(formatUsd(1)).toBe('$1.00');
    expect(formatUsd(15600.5)).toBe('$15,600.50');
  });

  it('uses four decimals between a cent and a dollar', () => {
    expect(formatUsd(0.5)).toBe('$0.5000');
    expect(formatUsd(0.01)).toBe('$0.0100');
  });

  it('keeps a very small non-zero amount visible instead of collapsing it to $0.00', () => {
    expect(formatUsd(0.00000123)).toBe('$0.00000123');
    expect(formatUsd(0.000041235)).toBe('$0.000041235');
    expect(formatUsd(0.009)).toBe('$0.009');
  });

  it('writes a genuine zero as $0.00, which is data and not a missing value', () => {
    expect(formatUsd(0)).toBe('$0.00');
    expect(formatUsd(-0)).toBe('$0.00');
  });

  it('puts the sign before the dollar mark', () => {
    expect(formatUsd(-412000)).toBe('-$412,000.00');
    expect(formatUsd(-0.00000123)).toBe('-$0.00000123');
  });

  it('falls back to exponential rather than print a non-zero amount as zero', () => {
    expect(formatUsd(1e-12)).toBe('$0.000000000001');
    expect(formatUsd(1e-13)).toBe('$1e-13');
    expect(formatUsd(-1e-13)).toBe('-$1e-13');
    expect(formatUsd(1e-13)).not.toMatch(/\.$/);
  });
});

describe('formatPercent and formatSignedPercent', () => {
  it('writes one decimal by default', () => {
    expect(formatPercent(71.43)).toBe('71.4%');
    expect(formatPercent(50)).toBe('50.0%');
    expect(formatPercent(50, 0)).toBe('50%');
    expect(formatPercent(71.43, 2)).toBe('71.43%');
  });

  it('signs a delta explicitly', () => {
    expect(formatSignedPercent(12.34)).toBe('+12.3%');
    expect(formatSignedPercent(-96.21)).toBe('-96.2%');
  });

  it('writes an unchanged delta without a sign, and never as negative zero', () => {
    expect(formatSignedPercent(0)).toBe('0.0%');
    expect(formatSignedPercent(-0)).toBe('0.0%');
  });

  it('keeps the sign for a value that rounds to zero at the shown precision', () => {
    expect(formatSignedPercent(-0.04)).toBe('-0.0%');
    expect(formatSignedPercent(0.04)).toBe('+0.0%');
  });
});

describe('shortAddress', () => {
  const LONG = 'HoLoTyPeSyNtHeTiCMiNt11111111111111111111111';

  it('keeps six leading and four trailing characters', () => {
    expect(shortAddress(LONG)).toBe('HoLoTy...1111');
  });

  it('returns a string shorter than the head and tail it keeps unchanged', () => {
    expect(shortAddress('')).toBe('');
    expect(shortAddress('abc')).toBe('abc');
    expect(shortAddress('abcdefghij')).toBe('abcdefghij');
    expect(shortAddress('abcdefghijklmn')).toBe('abcdefghijklmn');
  });

  it('shortens only when the result is actually shorter, with no overlap', () => {
    const fifteen = 'abcdefghijklmno';
    expect(fifteen).toHaveLength(15);
    const short = shortAddress(fifteen);
    expect(short).toBe('abcdef...lmno');
    expect(short.length).toBeLessThan(fifteen.length);
    // The kept head and tail must not overlap, or a character would appear twice.
    expect(fifteen.slice(0, 6)).not.toBe(fifteen.slice(-4));
  });

  it('is only for prose, so the full value is recoverable from the data, not from this', () => {
    expect(shortAddress(LONG)).not.toBe(LONG);
    expect(LONG.startsWith('HoLoTy')).toBe(true);
    expect(LONG.endsWith('1111')).toBe(true);
  });
});

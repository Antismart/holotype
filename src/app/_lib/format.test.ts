import { describe, expect, it } from 'vitest';

import { formatDiffValue } from './format';

describe('formatDiffValue', () => {
  it('keeps sub-cent prices legible instead of rounding them to zero', () => {
    // The hero case: a long-tail token priced far below a cent. A fixed two-decimal scale
    // rendered both sides of a 96% fall as "0.00".
    expect(formatDiffValue(0.0041)).toBe('0.00410');
    expect(formatDiffValue(0.00016)).toBe('0.000160');
    expect(formatDiffValue(0.0041)).not.toBe(formatDiffValue(0.00016));
  });

  it('never prints a non-zero number as zero', () => {
    for (const value of [0.0041, 0.00016, 1e-7, 5e-9, 1e-11]) {
      expect(formatDiffValue(value)).not.toMatch(/^-?0(\.0+)?$/);
    }
  });

  it('falls back to exponential rather than rounding a tiny value away', () => {
    expect(formatDiffValue(1e-11)).toBe('1.00e-11');
  });

  it('still formats ordinary magnitudes with two decimals', () => {
    expect(formatDiffValue(1234.5)).toBe('1,234.50');
    expect(formatDiffValue(-412000.25)).toBe('-412,000.25');
  });

  it('formats integers without a decimal part', () => {
    expect(formatDiffValue(1842)).toBe('1,842');
  });

  it('distinguishes absent from zero', () => {
    expect(formatDiffValue(null)).toBe('not present');
    expect(formatDiffValue(undefined)).toBe('not present');
    expect(formatDiffValue(0)).toBe('0');
  });

  it('handles non-numeric values', () => {
    expect(formatDiffValue(true)).toBe('true');
    expect(formatDiffValue('')).toBe('empty string');
    expect(formatDiffValue('revoked')).toBe('revoked');
  });
});

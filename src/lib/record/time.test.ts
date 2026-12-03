import { describe, expect, it } from 'vitest';

import { daysBetween, isIso8601Utc, parseIso8601Utc, toIso8601Utc, utcParts } from './time';

describe('isIso8601Utc', () => {
  it('accepts the spelling a record uses', () => {
    expect(isIso8601Utc('2026-12-02T09:41:07.000Z')).toBe(true);
    expect(isIso8601Utc('2026-12-02T09:41:07Z')).toBe(true);
    expect(isIso8601Utc('2026-12-02T09:41:07.5Z')).toBe(true);
    expect(isIso8601Utc('2026-12-02T09:41:07.12Z')).toBe(true);
  });

  it('accepts the boundaries of a day and a leap day', () => {
    expect(isIso8601Utc('2026-01-01T00:00:00.000Z')).toBe(true);
    expect(isIso8601Utc('2026-12-31T23:59:59.999Z')).toBe(true);
    expect(isIso8601Utc('2024-02-29T12:00:00.000Z')).toBe(true);
  });

  it('rejects anything that is not UTC, even when it names a real instant', () => {
    expect(isIso8601Utc('2026-12-02T09:41:07+01:00')).toBe(false);
    expect(isIso8601Utc('2026-12-02T09:41:07-05:00')).toBe(false);
    expect(isIso8601Utc('2026-12-02T09:41:07')).toBe(false);
    expect(isIso8601Utc('2026-12-02T09:41:07z')).toBe(false);
  });

  it('rejects a date without a time, and a time without a date', () => {
    expect(isIso8601Utc('2026-12-02')).toBe(false);
    expect(isIso8601Utc('09:41:07Z')).toBe(false);
  });

  it('rejects more than three fractional digits', () => {
    expect(isIso8601Utc('2026-12-02T09:41:07.0000Z')).toBe(false);
    expect(isIso8601Utc('2026-12-02T09:41:07.Z')).toBe(false);
  });

  it('rejects a shape that parses but is not a real calendar date', () => {
    // Node happily rolls 30 February forward to 2 March, so the shape check is not enough on its
    // own; the round-trip comparison is what rejects these.
    expect(Number.isFinite(Date.parse('2026-02-30T00:00:00Z'))).toBe(true);
    expect(isIso8601Utc('2026-02-30T00:00:00Z')).toBe(false);
    expect(isIso8601Utc('2023-02-29T00:00:00Z')).toBe(false);
    expect(isIso8601Utc('2026-04-31T00:00:00Z')).toBe(false);
  });

  it('rejects an out-of-range field', () => {
    expect(isIso8601Utc('2026-13-02T00:00:00Z')).toBe(false);
    expect(isIso8601Utc('2026-00-02T00:00:00Z')).toBe(false);
    expect(isIso8601Utc('2026-12-00T00:00:00Z')).toBe(false);
    expect(isIso8601Utc('2026-12-02T24:00:00Z')).toBe(false);
    expect(isIso8601Utc('2026-12-02T09:60:00Z')).toBe(false);
  });

  it('rejects a value that is not a string', () => {
    expect(isIso8601Utc(undefined)).toBe(false);
    expect(isIso8601Utc(null)).toBe(false);
    expect(isIso8601Utc(1796169600000)).toBe(false);
    expect(isIso8601Utc(new Date())).toBe(false);
    expect(isIso8601Utc('')).toBe(false);
    expect(isIso8601Utc('not a date')).toBe(false);
  });
});

describe('parseIso8601Utc', () => {
  it('parses a well-formed timestamp to the instant it names', () => {
    expect(parseIso8601Utc('2026-12-02T09:41:07.000Z').toISOString()).toBe(
      '2026-12-02T09:41:07.000Z',
    );
    expect(parseIso8601Utc('2026-12-02T09:41:07Z').getTime()).toBe(Date.UTC(2026, 11, 2, 9, 41, 7));
  });

  it('throws on anything it would have to guess at', () => {
    expect(() => parseIso8601Utc('2026-12-02')).toThrow(/UTC ISO 8601/);
    expect(() => parseIso8601Utc('2026-12-02T09:41:07+01:00')).toThrow(/UTC ISO 8601/);
    expect(() => parseIso8601Utc('2026-02-30T00:00:00Z')).toThrow(/UTC ISO 8601/);
    expect(() => parseIso8601Utc('')).toThrow(/UTC ISO 8601/);
  });

  it('quotes the offending value in the error, so a bad row can be found', () => {
    expect(() => parseIso8601Utc('whenever')).toThrow('"whenever"');
  });
});

describe('toIso8601Utc', () => {
  it('passes through a timestamp that is already in the record spelling', () => {
    expect(toIso8601Utc('2026-12-02T09:41:07.000Z')).toBe('2026-12-02T09:41:07.000Z');
  });

  it('normalises an ISO timestamp with an offset to UTC', () => {
    expect(toIso8601Utc('2026-12-02T10:41:07+01:00')).toBe('2026-12-02T09:41:07.000Z');
    expect(toIso8601Utc('2026-12-02T09:41:07Z')).toBe('2026-12-02T09:41:07.000Z');
  });

  it('reads epoch seconds, which is how the chart and trade endpoints report time', () => {
    expect(toIso8601Utc(1796169600)).toBe('2026-12-02T00:00:00.000Z');
  });

  it('reads epoch milliseconds above the cutoff', () => {
    expect(toIso8601Utc(1796169600000)).toBe('2026-12-02T00:00:00.000Z');
  });

  it('reads a numeric string as an epoch value', () => {
    expect(toIso8601Utc('1796169600')).toBe('2026-12-02T00:00:00.000Z');
    expect(toIso8601Utc('1796169600000')).toBe('2026-12-02T00:00:00.000Z');
    expect(toIso8601Utc(' 1796169600 ')).toBe('2026-12-02T00:00:00.000Z');
  });

  it('reads a Date', () => {
    expect(toIso8601Utc(new Date('2026-12-02T09:41:07.000Z'))).toBe('2026-12-02T09:41:07.000Z');
  });

  it('rounds a fractional epoch value to the millisecond', () => {
    expect(toIso8601Utc(1796169600.0004)).toBe('2026-12-02T00:00:00.000Z');
    expect(toIso8601Utc('1796169600.5')).toBe('2026-12-02T00:00:00.500Z');
  });

  it('returns null rather than a guess for anything unreadable', () => {
    expect(toIso8601Utc(undefined)).toBeNull();
    expect(toIso8601Utc(null)).toBeNull();
    expect(toIso8601Utc('')).toBeNull();
    expect(toIso8601Utc('   ')).toBeNull();
    expect(toIso8601Utc('whenever')).toBeNull();
    expect(toIso8601Utc(true)).toBeNull();
    expect(toIso8601Utc({})).toBeNull();
    expect(toIso8601Utc([])).toBeNull();
    expect(toIso8601Utc(new Date('not a date'))).toBeNull();
    expect(toIso8601Utc(Number.NaN)).toBeNull();
    expect(toIso8601Utc(Number.POSITIVE_INFINITY)).toBeNull();
  });

  it('refuses an instant outside the representable range', () => {
    expect(toIso8601Utc(-1)).toBeNull();
    expect(toIso8601Utc('-1796169600')).toBeNull();
    expect(toIso8601Utc(1e15)).toBeNull();
    expect(toIso8601Utc('1969-12-31T23:59:59Z')).toBeNull();
  });

  it('accepts the epoch itself', () => {
    expect(toIso8601Utc(0)).toBe('1970-01-01T00:00:00.000Z');
  });

  it('always returns something isIso8601Utc accepts', () => {
    for (const input of [1796169600, '2026-12-02T10:41:07+01:00', new Date(0), '1796169600.5']) {
      const result = toIso8601Utc(input);
      expect(result).not.toBeNull();
      expect(isIso8601Utc(result)).toBe(true);
    }
  });
});

describe('utcParts', () => {
  it('breaks a timestamp into its UTC calendar parts', () => {
    expect(utcParts('2026-12-02T09:41:07.000Z')).toEqual({
      year: 2026,
      month: 12,
      day: 2,
      hour: 9,
      minute: 41,
      second: 7,
      monthName: 'December',
      compactDate: '20261202',
    });
  });

  it('pads the compact date, which is the catalogue number segment', () => {
    expect(utcParts('2026-01-05T04:05:06.000Z').compactDate).toBe('20260105');
    expect(utcParts('2026-01-05T04:05:06.000Z').monthName).toBe('January');
  });

  it('uses UTC, not the host time zone, at the edges of a day', () => {
    expect(utcParts('2026-12-02T23:59:59.999Z').compactDate).toBe('20261202');
    expect(utcParts('2026-12-03T00:00:00.000Z').compactDate).toBe('20261203');
  });

  it('names every month', () => {
    const names = Array.from(
      { length: 12 },
      (_, index) =>
        utcParts(`2026-${String(index + 1).padStart(2, '0')}-01T00:00:00.000Z`).monthName,
    );
    expect(names).toEqual([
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
    ]);
  });

  it('throws on a timestamp it cannot trust', () => {
    expect(() => utcParts('2026-12-02')).toThrow(/UTC ISO 8601/);
    expect(() => utcParts('2026-02-30T00:00:00Z')).toThrow(/UTC ISO 8601/);
  });
});

describe('daysBetween', () => {
  it('measures whole days forward', () => {
    expect(daysBetween('2026-12-02T09:41:07.000Z', '2026-12-11T09:41:07.000Z')).toBe(9);
  });

  it('measures fractional days', () => {
    expect(daysBetween('2026-12-02T00:00:00.000Z', '2026-12-02T12:00:00.000Z')).toBe(0.5);
    expect(daysBetween('2026-12-02T00:00:00.000Z', '2026-12-05T06:00:00.000Z')).toBe(3.25);
  });

  it('is negative when the second instant precedes the first', () => {
    expect(daysBetween('2026-12-11T09:41:07.000Z', '2026-12-02T09:41:07.000Z')).toBe(-9);
  });

  it('is zero for the same instant', () => {
    expect(daysBetween('2026-12-02T09:41:07.000Z', '2026-12-02T09:41:07.000Z')).toBe(0);
  });

  it('counts across a month and a leap day', () => {
    expect(daysBetween('2024-02-28T00:00:00.000Z', '2024-03-01T00:00:00.000Z')).toBe(2);
    expect(daysBetween('2026-02-28T00:00:00.000Z', '2026-03-01T00:00:00.000Z')).toBe(1);
  });

  it('throws when either side is not a UTC timestamp', () => {
    expect(() => daysBetween('2026-12-02', '2026-12-11T09:41:07.000Z')).toThrow(/UTC ISO 8601/);
    expect(() => daysBetween('2026-12-02T09:41:07.000Z', 'whenever')).toThrow(/UTC ISO 8601/);
  });
});

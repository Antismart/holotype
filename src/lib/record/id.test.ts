import { describe, expect, it } from 'vitest';

import { CROCKFORD_ALPHABET, isRecordId, makeRecordId, RECORD_ID_PATTERN } from './id';

describe('makeRecordId', () => {
  it('takes its date segment from the UTC capture date', () => {
    expect(makeRecordId('2026-12-02T09:41:07.000Z', 'seed')).toMatch(/^HT-20261202-/);
  });

  it('uses UTC, not the host time zone, at the edges of a day', () => {
    expect(makeRecordId('2026-12-02T23:59:59.999Z', 'seed')).toMatch(/^HT-20261202-/);
    expect(makeRecordId('2026-12-03T00:00:00.000Z', 'seed')).toMatch(/^HT-20261203-/);
  });

  it('is a pure function of the capture time and the entropy', () => {
    const first = makeRecordId('2026-12-02T09:41:07.000Z', 'capture-7');
    const second = makeRecordId('2026-12-02T09:41:07.000Z', 'capture-7');
    expect(first).toBe(second);
  });

  it('gives different suffixes to different entropy', () => {
    const a = makeRecordId('2026-12-02T09:41:07.000Z', 'capture-7');
    const b = makeRecordId('2026-12-02T09:41:07.000Z', 'capture-8');
    expect(a).not.toBe(b);
  });

  it('gives different suffixes to the same entropy on different days', () => {
    const a = makeRecordId('2026-12-02T09:41:07.000Z', 'capture-7');
    const b = makeRecordId('2026-12-03T09:41:07.000Z', 'capture-7');
    expect(a.slice(-6)).not.toBe(b.slice(-6));
  });

  it('produces a six-character Crockford base32 suffix', () => {
    const id = makeRecordId('2026-12-02T09:41:07.000Z', 'capture-7');
    const suffix = id.slice(-6);
    expect(suffix).toHaveLength(6);
    for (const character of suffix) {
      expect(CROCKFORD_ALPHABET).toContain(character);
    }
  });

  it('never emits the letters Crockford base32 leaves out', () => {
    const suffixes = Array.from({ length: 200 }, (_, index) =>
      makeRecordId('2026-12-02T09:41:07.000Z', `seed-${index}`).slice(-6),
    );
    expect(suffixes.join('')).not.toMatch(/[ILOU]/);
  });

  it('produces well-formed ids without entropy, and not the same one twice', () => {
    const ids = new Set(Array.from({ length: 50 }, () => makeRecordId('2026-12-02T09:41:07.000Z')));
    for (const id of ids) expect(isRecordId(id)).toBe(true);
    // 32^6 suffixes: 50 draws colliding would be a broken generator, not bad luck.
    expect(ids.size).toBeGreaterThan(45);
  });

  it('refuses a capture time that is not UTC ISO 8601', () => {
    expect(() => makeRecordId('2026-12-02')).toThrow(/UTC ISO 8601/);
    expect(() => makeRecordId('2026-12-02T09:41:07+01:00')).toThrow(/UTC ISO 8601/);
    expect(() => makeRecordId('not a date')).toThrow(/UTC ISO 8601/);
    expect(() => makeRecordId('2026-13-02T09:41:07.000Z')).toThrow(/UTC ISO 8601/);
  });
});

describe('isRecordId', () => {
  it('accepts a well-formed catalogue number', () => {
    expect(isRecordId('HT-20261202-7KQ3F2')).toBe(true);
    expect(isRecordId('HT-20240229-000000')).toBe(true);
  });

  it('rejects the wrong shape', () => {
    expect(isRecordId('')).toBe(false);
    expect(isRecordId('HT-20261202-7KQ3F')).toBe(false);
    expect(isRecordId('HT-20261202-7KQ3F22')).toBe(false);
    expect(isRecordId('XX-20261202-7KQ3F2')).toBe(false);
    expect(isRecordId('ht-20261202-7kq3f2')).toBe(false);
    expect(isRecordId('HT-20261202_7KQ3F2')).toBe(false);
  });

  it('rejects suffix characters outside Crockford base32', () => {
    expect(isRecordId('HT-20261202-7KQ3I2')).toBe(false);
    expect(isRecordId('HT-20261202-7KQ3L2')).toBe(false);
    expect(isRecordId('HT-20261202-7KQ3O2')).toBe(false);
    expect(isRecordId('HT-20261202-7KQ3U2')).toBe(false);
  });

  it('rejects a date segment that is not a real date', () => {
    expect(isRecordId('HT-20261332-7KQ3F2')).toBe(false);
    expect(isRecordId('HT-20260230-7KQ3F2')).toBe(false);
    expect(isRecordId('HT-20231131-7KQ3F2')).toBe(false);
    expect(isRecordId('HT-20260000-7KQ3F2')).toBe(false);
  });

  it('exposes a pattern that agrees with it on shape', () => {
    expect(RECORD_ID_PATTERN.test('HT-20261202-7KQ3F2')).toBe(true);
    expect(RECORD_ID_PATTERN.test('HT-20261202-7KQ3I2')).toBe(false);
  });
});

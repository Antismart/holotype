import { describe, expect, it } from 'vitest';

import { parseStoredRecord, parseTokenRecord, storedRecordSchema } from './schema';
import { makeRecord, makeStored } from './test-support';

/** A stored record as plain JSON, which is how one comes back out of a store. */
function storedJson(): Record<string, unknown> {
  return JSON.parse(JSON.stringify(makeStored(makeRecord()))) as Record<string, unknown>;
}

describe('parseStoredRecord', () => {
  it('accepts a record round-tripped through JSON', () => {
    const value = storedJson();
    expect(parseStoredRecord(value)).toEqual(value);
  });

  it('accepts a record with a memo anchor', () => {
    const value = storedJson();
    value['anchor'] = {
      mode: 'memo',
      cluster: 'mainnet-beta',
      memo: 'holotype:v1:abc',
      signature: 'SyNtHeTiCsIgNaTuRe',
      slot: 331000001,
      blockTime: '2026-12-02T09:41:10.000Z',
      explorerUrl: 'https://example.invalid/tx',
      error: null,
    };
    expect(() => parseStoredRecord(value)).not.toThrow();
  });

  it('rejects an unknown key instead of stripping it, because stripping would change the hash', () => {
    const value = storedJson();
    value['extra'] = 1;
    expect(() => parseStoredRecord(value)).toThrow();

    const nested = storedJson();
    (nested['record'] as Record<string, unknown>)['sentiment'] = 'bullish';
    expect(() => parseStoredRecord(nested)).toThrow();
  });

  it('rejects a hash that is not 64 lowercase hex characters', () => {
    for (const hash of ['', 'deadbeef', 'A'.repeat(64), `${'a'.repeat(63)}g`]) {
      const value = storedJson();
      value['hash'] = hash;
      expect(() => parseStoredRecord(value)).toThrow();
    }
  });

  it('rejects a non-sha256 hash algorithm', () => {
    const value = storedJson();
    value['hashAlgorithm'] = 'sha512';
    expect(() => parseStoredRecord(value)).toThrow();
  });

  it('does not check the hash against the record', () => {
    const value = storedJson();
    value['hash'] = '0'.repeat(64);
    // Shape is valid; integrity is verifyRecordIntegrity's job, kept separate on purpose.
    expect(() => parseStoredRecord(value)).not.toThrow();
  });

  it('reports failure through safeParse as well as by throwing', () => {
    expect(storedRecordSchema.safeParse({}).success).toBe(false);
    expect(storedRecordSchema.safeParse(storedJson()).success).toBe(true);
  });
});

describe('parseTokenRecord', () => {
  it('accepts a valid record', () => {
    expect(() => parseTokenRecord(makeRecord())).not.toThrow();
  });

  it('rejects a wrong schema id', () => {
    const record = { ...makeRecord(), schema: 'holotype.record.v2' };
    expect(() => parseTokenRecord(record)).toThrow();
  });

  it('rejects a non-finite number, matching what the canonicaliser can hash', () => {
    const record = makeRecord();
    expect(() =>
      parseTokenRecord({ ...record, market: { ...record.market, priceUsd: Number.NaN } }),
    ).toThrow();
    expect(() =>
      parseTokenRecord({
        ...record,
        market: { ...record.market, fdvUsd: Number.POSITIVE_INFINITY },
      }),
    ).toThrow();
  });

  it('rejects a timestamp that is not UTC ISO 8601', () => {
    const record = makeRecord();
    for (const capturedAt of ['2026-12-02', '2026-12-02T09:41:07+01:00', '2026-13-02T00:00:00Z']) {
      expect(() => parseTokenRecord({ ...record, capturedAt })).toThrow();
    }
  });

  it('rejects a holder amount sent as a float instead of a decimal string', () => {
    const record = makeRecord();
    const [first, ...rest] = record.holders.topHolders;
    expect(first).toBeDefined();
    expect(() =>
      parseTokenRecord({
        ...record,
        holders: {
          ...record.holders,
          topHolders: [{ ...first!, amount: 180000000 as unknown as string }, ...rest],
        },
      }),
    ).toThrow();
  });

  it('rejects a non-integral supply string', () => {
    const record = makeRecord();
    expect(() =>
      parseTokenRecord({ ...record, chain: { ...record.chain, supplyRaw: '1000.5' } }),
    ).toThrow();
  });

  it('rejects a caveat code that is not kebab-case', () => {
    const record = makeRecord();
    expect(() =>
      parseTokenRecord({
        ...record,
        caveats: [
          { code: 'Top10_Concentration', severity: 'warning', message: 'm', evidence: 'e' },
        ],
      }),
    ).toThrow();
  });

  it('rejects an invented attribution provider', () => {
    const record = makeRecord();
    expect(() =>
      parseTokenRecord({
        ...record,
        attribution: { provider: 'Somewhere else', url: 'https://x.invalid', note: 'n' },
      }),
    ).toThrow();
  });

  it('rejects a negative duration and a fractional holder count', () => {
    const record = makeRecord();
    expect(() =>
      parseTokenRecord({ ...record, capture: { ...record.capture, durationMs: -1 } }),
    ).toThrow();
    expect(() =>
      parseTokenRecord({ ...record, holders: { ...record.holders, holderCount: 12.5 } }),
    ).toThrow();
  });
});

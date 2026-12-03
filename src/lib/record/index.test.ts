import { describe, expect, it } from 'vitest';

import * as record from './index';

/**
 * A smoke test for the module's public surface.
 *
 * The behaviour of each function is tested next to it; this file only checks that
 * `@/lib/record` — the path every other module imports — actually exposes what the contract says
 * it does, and that importing it does not trip over a circular import between the normaliser,
 * the caveat rules and the citation builder.
 */
describe('@/lib/record', () => {
  const expected = [
    'anchorSchema',
    'buildCitations',
    'canonicalize',
    'canonicalizeRecord',
    'CAVEAT_THRESHOLDS',
    'CHAIN_SOURCE_KEY',
    'COINGECKO_ATTRIBUTION',
    'computeCaveats',
    'CROCKFORD_ALPHABET',
    'daysBetween',
    'diffRecords',
    'formatCount',
    'formatNumber',
    'formatPercent',
    'formatSignedPercent',
    'formatUsd',
    'hashRecord',
    'isIso8601Utc',
    'isRecordId',
    'makeRecordId',
    'NORMALISE_LIMITS',
    'normalise',
    'parseIso8601Utc',
    'parseStoredRecord',
    'parseTokenRecord',
    'RECORD_ID_PATTERN',
    'roundTo',
    'sha256Hex',
    'shortAddress',
    'storedRecordSchema',
    'toIso8601Utc',
    'tokenRecordSchema',
    'utcParts',
    'verifyRecordIntegrity',
  ] as const;

  it('exports every name the contract names, and no more', () => {
    expect(Object.keys(record).sort()).toEqual([...expected].sort());
  });

  it('exports the functions the contract specifies as functions', () => {
    for (const name of [
      'canonicalize',
      'sha256Hex',
      'hashRecord',
      'verifyRecordIntegrity',
      'makeRecordId',
      'isRecordId',
      'normalise',
      'computeCaveats',
      'diffRecords',
      'buildCitations',
      'parseStoredRecord',
    ] as const) {
      expect(typeof record[name], name).toBe('function');
    }
  });

  it('exports the schemas as parsers', () => {
    expect(typeof record.tokenRecordSchema.parse).toBe('function');
    expect(typeof record.storedRecordSchema.parse).toBe('function');
    expect(typeof record.anchorSchema.parse).toBe('function');
  });

  it('keeps the test scaffolding out of the public surface', () => {
    expect(Object.keys(record)).not.toContain('makeRecord');
    expect(Object.keys(record)).not.toContain('makeBundle');
    expect(Object.keys(record)).not.toContain('SYNTHETIC_MINT');
  });

  it('works end to end through the public surface alone', () => {
    const canonical = record.canonicalize({ b: 1, a: 2 });
    expect(canonical).toBe('{"a":2,"b":1}');
    expect(record.verifyRecordIntegrity(canonical, record.sha256Hex(canonical)).ok).toBe(true);
    expect(record.isRecordId(record.makeRecordId('2026-12-02T09:41:07.000Z', 'seed'))).toBe(true);
  });
});

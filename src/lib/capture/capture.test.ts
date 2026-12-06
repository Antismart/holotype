import { describe, expect, it } from 'vitest';

import { FIXTURE_MINTS } from '@/lib/coingecko';
import type { AppConfig } from '@/lib/config/env';
import { loadConfig } from '@/lib/config/env';
import { canonicalize, diffRecords, sha256Hex, verifyRecordIntegrity } from '@/lib/record';
import { MemoryRecordStore } from '@/lib/store';

import { captureToken } from './capture';
import { CaptureError } from './errors';

const FIXTURE_MINT = FIXTURE_MINTS[0] as string;

function fixtureConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  return {
    ...loadConfig({ HOLOTYPE_STORE: 'memory', HOLOTYPE_DATA_SOURCE: 'fixture' }),
    ...overrides,
  };
}

async function capture(variant: string, at: string) {
  const store = new MemoryRecordStore();
  const stored = await captureToken(
    { mint: FIXTURE_MINT },
    {
      config: fixtureConfig(),
      store,
      now: () => new Date(at),
      fixtureVariant: variant,
      entropy: variant === 'day-02' ? 'AAAAAA' : 'BBBBBB',
    },
  );
  return { stored, store };
}

describe('captureToken', () => {
  it('rejects a mint that is not a Solana address before calling anything', async () => {
    const store = new MemoryRecordStore();
    await expect(
      captureToken({ mint: 'not-an-address' }, { config: fixtureConfig(), store }),
    ).rejects.toThrow(CaptureError);
    expect(await store.listRecent()).toHaveLength(0);
  });

  it('produces a record whose hash matches its own canonical JSON', async () => {
    const { stored } = await capture('day-02', '2026-12-02T09:41:07.000Z');

    expect(stored.record.schema).toBe('holotype.record.v1');
    expect(stored.hashAlgorithm).toBe('sha256');
    expect(stored.hash).toBe(sha256Hex(canonicalize(stored.record)));
    expect(stored.canonicalBytes).toBe(Buffer.byteLength(canonicalize(stored.record), 'utf8'));
    expect(stored.hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('verifies as unchanged through the same path a reader would use', async () => {
    const { stored } = await capture('day-02', '2026-12-02T09:41:07.000Z');
    const result = verifyRecordIntegrity(JSON.stringify(stored.record), stored.hash);
    expect(result.ok).toBe(true);
    expect(result.computedHash).toBe(stored.hash);
  });

  it('fails verification when a single digit of the record is altered', async () => {
    const { stored } = await capture('day-02', '2026-12-02T09:41:07.000Z');
    const tampered = JSON.stringify(stored.record).replace(
      '"holotype.record.v1"',
      '"holotype.record.v2"',
    );
    expect(verifyRecordIntegrity(tampered, stored.hash).ok).toBe(false);
  });

  it('labels a fixture capture as synthetic in the record itself', async () => {
    const { stored } = await capture('day-02', '2026-12-02T09:41:07.000Z');
    // The dataSource label is inside the hash, so it cannot be stripped from a published record
    // without breaking verification. That is the point of putting it there.
    expect(stored.record.capture.dataSource).toBe('fixture');
  });

  it('anchors nothing by default, and says so rather than implying a transaction', async () => {
    const { stored } = await capture('day-02', '2026-12-02T09:41:07.000Z');
    expect(stored.anchor?.mode).toBe('none');
    expect(stored.anchor?.signature).toBeNull();
    expect(stored.anchor?.error).toBeNull();
    expect(stored.anchor?.memo).toBe(`holotype:v1:${stored.hash}`);
  });

  it('records every upstream call it made, including the ones it skipped', async () => {
    const { stored } = await capture('day-02', '2026-12-02T09:41:07.000Z');
    const sources = stored.record.capture.sources;
    expect(sources.length).toBeGreaterThanOrEqual(8);
    expect(sources.every((call) => call.endpoint.length > 0)).toBe(true);
    // The specimen has no CoinGecko id, so the listed-coin call cannot be made.
    expect(sources.find((call) => call.key === 'coins.data')?.status).toBe('skipped');
    // No key is configured for a fixture capture, but nothing resembling one may ever appear here.
    expect(JSON.stringify(sources)).not.toMatch(/CG-[A-Za-z0-9]{8}/);
  });

  it('stores the record under its catalogue number and lists it by mint', async () => {
    const { stored, store } = await capture('day-02', '2026-12-02T09:41:07.000Z');
    expect(await store.get(stored.record.recordId)).toEqual(stored);
    expect(await store.listByMint(FIXTURE_MINT)).toEqual([stored]);
  });

  it('is deterministic: the same inputs capture to the same hash twice', async () => {
    const first = await capture('day-02', '2026-12-02T09:41:07.000Z');
    const second = await capture('day-02', '2026-12-02T09:41:07.000Z');
    expect(second.stored.hash).toBe(first.stored.hash);
    expect(second.stored.record.recordId).toBe(first.stored.record.recordId);
  });

  it('pairs market data and chain facts from the same variant', async () => {
    const early = await capture('day-02', '2026-12-02T09:41:07.000Z');
    const late = await capture('day-11', '2026-12-11T09:41:07.000Z');

    // day-11 revokes the mint authority. If the variant were not threaded through both sources,
    // the late record would carry day-02 chain facts and this would still read as live.
    expect(early.stored.record.chain.mintAuthority).not.toBeNull();
    expect(late.stored.record.chain.mintAuthority).toBeNull();
    expect(late.stored.hash).not.toBe(early.stored.hash);
  });

  it('diffs two captures into observations a reader can check', async () => {
    const early = await capture('day-02', '2026-12-02T09:41:07.000Z');
    const late = await capture('day-11', '2026-12-11T09:41:07.000Z');

    const diff = diffRecords(early.stored, late.stored);
    expect(diff.from.recordId).toBe(early.stored.record.recordId);
    expect(diff.to.recordId).toBe(late.stored.record.recordId);
    expect(diff.fields.length).toBeGreaterThan(0);

    const reserve = diff.fields.find((field) => field.path === 'market.totalReserveUsd');
    expect(reserve).toBeDefined();
    expect(reserve?.deltaPct).toBeLessThan(-90);

    // Observations, never verdicts.
    const prose = [...diff.summary, ...diff.fields.map((f) => f.label)].join(' ').toLowerCase();
    expect(prose).not.toMatch(/\b(rug|scam|fraud|honeypot)\b/);
  });
});

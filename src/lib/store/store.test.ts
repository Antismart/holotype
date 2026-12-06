import { mkdtemp, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { FIXTURE_MINTS } from '@/lib/coingecko';
import { loadConfig } from '@/lib/config/env';
import { canonicalize, sha256Hex } from '@/lib/record';
import type { StoredRecord } from '@/lib/record/types';
import { captureToken } from '@/lib/capture';

import { FileRecordStore } from './file-store';
import { MemoryRecordStore } from './memory-store';
import { DuplicateRecordError, StoreError, type RecordStore } from './types';

const FIXTURE_MINT = FIXTURE_MINTS[0] as string;

/** A real record, produced by the real pipeline, so the stores are tested against real shapes. */
async function makeRecord(variant: string, at: string, entropy: string): Promise<StoredRecord> {
  return captureToken(
    { mint: FIXTURE_MINT },
    {
      config: loadConfig({ HOLOTYPE_STORE: 'memory', HOLOTYPE_DATA_SOURCE: 'fixture' }),
      store: new MemoryRecordStore(),
      now: () => new Date(at),
      fixtureVariant: variant,
      entropy,
    },
  );
}

async function temporaryDirectory(): Promise<string> {
  return mkdtemp(path.join(tmpdir(), 'holotype-store-'));
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe.each<[string, () => Promise<RecordStore>]>([
  ['MemoryRecordStore', async () => new MemoryRecordStore()],
  ['FileRecordStore', async () => new FileRecordStore(await temporaryDirectory())],
])('%s', (_name, makeStore) => {
  it('returns null for a catalogue number it does not hold', async () => {
    const store = await makeStore();
    expect(await store.get('HT-20261202-ZZZZZZ')).toBeNull();
  });

  it('round-trips a record without altering a byte that the hash covers', async () => {
    const store = await makeStore();
    const stored = await makeRecord('day-02', '2026-12-02T09:41:07.000Z', 'AAAAAA');
    await store.put(stored);

    const loaded = await store.get(stored.record.recordId);
    expect(loaded).not.toBeNull();
    // The real test: what comes back out must still hash to what went in. A store that reshapes a
    // record on the way through would serve something that no longer verifies.
    expect(sha256Hex(canonicalize((loaded as StoredRecord).record))).toBe(stored.hash);
  });

  it('refuses to reuse a catalogue number', async () => {
    const store = await makeStore();
    const stored = await makeRecord('day-02', '2026-12-02T09:41:07.000Z', 'AAAAAA');
    await store.put(stored);
    await expect(store.put(stored)).rejects.toThrow(DuplicateRecordError);
  });

  it('lists newest capture first, both overall and by mint', async () => {
    const store = await makeStore();
    const early = await makeRecord('day-02', '2026-12-02T09:41:07.000Z', 'AAAAAA');
    const late = await makeRecord('day-11', '2026-12-11T09:41:07.000Z', 'BBBBBB');
    await store.put(early);
    await store.put(late);

    const recent = await store.listRecent();
    expect(recent.map((entry) => entry.record.recordId)).toEqual([
      late.record.recordId,
      early.record.recordId,
    ]);
    expect((await store.listByMint(FIXTURE_MINT)).map((e) => e.record.recordId)).toEqual([
      late.record.recordId,
      early.record.recordId,
    ]);
    expect(await store.listByMint('SomeOtherMint111111111111111111111111111111')).toEqual([]);
  });

  it('honours a list limit', async () => {
    const store = await makeStore();
    await store.put(await makeRecord('day-02', '2026-12-02T09:41:07.000Z', 'AAAAAA'));
    await store.put(await makeRecord('day-11', '2026-12-11T09:41:07.000Z', 'BBBBBB'));
    expect(await store.listRecent(1)).toHaveLength(1);
  });
});

describe('FileRecordStore', () => {
  it('leaves no temporary file behind after a write', async () => {
    const directory = await temporaryDirectory();
    const store = new FileRecordStore(directory);
    const stored = await makeRecord('day-02', '2026-12-02T09:41:07.000Z', 'AAAAAA');
    await store.put(stored);

    const names = await readdir(directory);
    expect(names).toEqual([`${stored.record.recordId}.json`]);
  });

  it('returns an empty list before anything has been captured', async () => {
    const store = new FileRecordStore(path.join(await temporaryDirectory(), 'not-created-yet'));
    expect(await store.listRecent()).toEqual([]);
  });

  it('refuses a catalogue number that would escape its directory', async () => {
    const store = new FileRecordStore(await temporaryDirectory());
    await expect(store.get('../../etc/passwd')).rejects.toThrow(StoreError);
  });

  it('skips an unreadable record file instead of failing the whole listing', async () => {
    const directory = await temporaryDirectory();
    const store = new FileRecordStore(directory);
    const stored = await makeRecord('day-02', '2026-12-02T09:41:07.000Z', 'AAAAAA');
    await store.put(stored);
    await writeFile(path.join(directory, 'HT-20261202-BROKEN.json'), '{ not json', 'utf8');

    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const recent = await store.listRecent();

    expect(recent.map((entry) => entry.record.recordId)).toEqual([stored.record.recordId]);
    expect(error).toHaveBeenCalledOnce();
  });
});

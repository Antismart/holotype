import { describe, expect, it } from 'vitest';

import type { DiffField } from './diff';
import { diffRecords } from './diff';
import type { StoredRecord, TokenRecord } from './types';
import {
  makeRecord,
  makeStored,
  SYNTHETIC_HOLDER_1,
  SYNTHETIC_HOLDER_2,
  SYNTHETIC_HOLDER_3,
  SYNTHETIC_POOL_A,
  SYNTHETIC_POOL_B,
} from './test-support';

/** The later record, built by changing the earlier one. */
function later(change: (record: TokenRecord) => TokenRecord): StoredRecord {
  const base = makeRecord();
  const changed = change({
    ...base,
    recordId: 'HT-20261211-ABCDEF',
    capturedAt: '2026-12-11T09:41:07.000Z',
  });
  return makeStored(changed);
}

const earlier = makeStored(makeRecord());

function fieldAt(fields: readonly DiffField[], path: string): DiffField {
  const field = fields.find((item) => item.path === path);
  expect(field, `expected a field at ${path}`).toBeDefined();
  return field as DiffField;
}

describe('diffRecords — the envelope', () => {
  it('names both records with their catalogue number, capture time and hash', () => {
    const to = later((record) => record);
    const diff = diffRecords(earlier, to);
    expect(diff.from).toEqual({
      recordId: earlier.record.recordId,
      capturedAt: earlier.record.capturedAt,
      hash: earlier.hash,
    });
    expect(diff.to).toEqual({
      recordId: 'HT-20261211-ABCDEF',
      capturedAt: '2026-12-11T09:41:07.000Z',
      hash: to.hash,
    });
  });

  it('reports no changed fields when only the capture identity differs', () => {
    const diff = diffRecords(
      earlier,
      later((record) => record),
    );
    expect(diff.fields).toEqual([]);
    expect(diff.summary).toContain(
      'No field tracked by this diff changed between the two records.',
    );
  });

  it('opens with how far apart the two captures are', () => {
    const diff = diffRecords(
      earlier,
      later((record) => record),
    );
    expect(diff.summary[0]).toBe(
      'The two records were captured 9.0 days apart, 2026-12-02T09:41:07.000Z and 2026-12-11T09:41:07.000Z.',
    );
  });

  it('states a sub-day gap in hours', () => {
    const base = makeRecord();
    const to = makeStored({ ...base, capturedAt: '2026-12-02T15:41:07.000Z' });
    expect(diffRecords(earlier, to).summary[0]).toContain('6.0 hours apart');
  });
});

describe('diffRecords — scalars', () => {
  it('reports a numeric change with a percentage delta', () => {
    const diff = diffRecords(
      earlier,
      later((record) => ({
        ...record,
        market: { ...record.market, totalReserveUsd: 15_600 },
      })),
    );
    const field = fieldAt(diff.fields, 'market.totalReserveUsd');
    expect(field.label).toBe('Total pool reserve (USD)');
    expect(field.group).toBe('Market');
    expect(field.before).toBe(412_000);
    expect(field.after).toBe(15_600);
    expect(field.change).toBe('changed');
    expect(field.deltaPct).toBe(-96.21);
  });

  it('gives no delta when one side is not a number', () => {
    const diff = diffRecords(
      earlier,
      later((record) => ({ ...record, market: { ...record.market, priceUsd: null } })),
    );
    const field = fieldAt(diff.fields, 'market.priceUsd');
    expect(field.change).toBe('removed');
    expect(field.deltaPct).toBeNull();
  });

  it('gives no delta when the earlier value is zero', () => {
    const base = makeRecord();
    const from = makeStored({ ...base, market: { ...base.market, volume24hUsd: 0 } });
    const diff = diffRecords(
      from,
      later((record) => ({ ...record, market: { ...record.market, volume24hUsd: 500 } })),
    );
    expect(fieldAt(diff.fields, 'market.volume24hUsd').deltaPct).toBeNull();
  });

  it('marks a value that appeared as added', () => {
    const base = makeRecord();
    const from = makeStored({
      ...base,
      identity: { ...base.identity, socials: { ...base.identity.socials, discord: null } },
    });
    const diff = diffRecords(
      from,
      later((record) => ({
        ...record,
        identity: {
          ...record.identity,
          socials: { ...record.identity.socials, discord: 'https://discord.invalid/holo' },
        },
      })),
    );
    expect(fieldAt(diff.fields, 'identity.socials.discord').change).toBe('added');
  });

  it('compares arrays by value, not by identity', () => {
    const unchanged = diffRecords(
      earlier,
      later((record) => ({
        ...record,
        identity: { ...record.identity, websites: [...record.identity.websites] },
      })),
    );
    expect(unchanged.fields.some((field) => field.path === 'identity.websites')).toBe(false);

    const changed = diffRecords(
      earlier,
      later((record) => ({ ...record, identity: { ...record.identity, websites: [] } })),
    );
    expect(fieldAt(changed.fields, 'identity.websites').after).toEqual([]);
  });

  it('reports a chain fact change', () => {
    const diff = diffRecords(
      earlier,
      later((record) => ({
        ...record,
        chain: { ...record.chain, mintAuthority: 'MiNtAuThOrItY1111111111111111111111111111' },
      })),
    );
    const field = fieldAt(diff.fields, 'chain.mintAuthority');
    expect(field.group).toBe('Chain facts');
    expect(field.change).toBe('added');
    expect(diff.summary).toContain(
      'The mint authority was set; it was not set in the earlier record.',
    );
  });

  it('keeps the declared field order', () => {
    const diff = diffRecords(
      earlier,
      later((record) => ({
        ...record,
        identity: { ...record.identity, name: 'Renamed' },
        market: { ...record.market, priceUsd: 0.0001 },
        chain: { ...record.chain, slot: 331000500 },
      })),
    );
    expect(diff.fields.map((field) => field.path)).toEqual([
      'identity.name',
      'market.priceUsd',
      'chain.slot',
    ]);
  });
});

describe('diffRecords — the top-ten holder list', () => {
  const NEWCOMER = 'HoLdErFoUr4444444444444444444444444444444444';

  it('reports a holder that left the top 10 and one that entered it', () => {
    const diff = diffRecords(
      earlier,
      later((record) => ({
        ...record,
        holders: {
          ...record.holders,
          topHolders: [
            record.holders.topHolders[0]!,
            { rank: 2, address: NEWCOMER, label: null, amount: '140000000', sharePct: 14 },
            record.holders.topHolders[2]!,
          ],
        },
      })),
    );
    const gone = fieldAt(diff.fields, `holders.topHolders[${SYNTHETIC_HOLDER_2}].sharePct`);
    expect(gone.change).toBe('removed');
    expect(gone.label).toContain('left top 10');
    expect(gone.before).toBe(15);
    expect(gone.after).toBeNull();

    const arrived = fieldAt(diff.fields, `holders.topHolders[${NEWCOMER}].sharePct`);
    expect(arrived.change).toBe('added');
    expect(arrived.label).toContain('entered top 10');
    expect(arrived.after).toBe(14);

    expect(diff.summary).toContain('1 holder left and 1 holder entered the top 10.');
  });

  it('reports a share change for a holder that stayed, with a delta', () => {
    const diff = diffRecords(
      earlier,
      later((record) => ({
        ...record,
        holders: {
          ...record.holders,
          topHolders: record.holders.topHolders.map((holder) =>
            holder.address === SYNTHETIC_HOLDER_1 ? { ...holder, sharePct: 36 } : holder,
          ),
        },
      })),
    );
    const field = fieldAt(diff.fields, `holders.topHolders[${SYNTHETIC_HOLDER_1}].sharePct`);
    expect(field.change).toBe('changed');
    expect(field.deltaPct).toBe(100);
    expect(field.label).not.toContain('top 10)');
  });

  it('says nothing about a holder whose share did not move', () => {
    const diff = diffRecords(
      earlier,
      later((record) => record),
    );
    expect(diff.fields.some((field) => field.path.startsWith('holders.topHolders['))).toBe(false);
  });

  it('ignores holders outside the top ten', () => {
    const base = makeRecord();
    const from = makeStored({
      ...base,
      holders: {
        ...base.holders,
        topHolders: [
          ...base.holders.topHolders,
          { rank: 11, address: 'HoLdErElEvEn', label: null, amount: '1', sharePct: 0.5 },
        ],
        topHoldersReturned: 4,
      },
    });
    const diff = diffRecords(
      from,
      later((record) => ({ ...record, holders: { ...record.holders, topHoldersReturned: 4 } })),
    );
    expect(diff.fields.some((field) => field.path.includes('HoLdErElEvEn'))).toBe(false);
  });
});

describe('diffRecords — per-pool reserves', () => {
  it('reports a reserve change for a pool present in both records', () => {
    const diff = diffRecords(
      earlier,
      later((record) => ({
        ...record,
        pools: record.pools.map((pool) =>
          pool.address === SYNTHETIC_POOL_A ? { ...pool, reserveUsd: 8000 } : pool,
        ),
      })),
    );
    const field = fieldAt(diff.fields, `pools[${SYNTHETIC_POOL_A}].reserveUsd`);
    expect(field.group).toBe('Liquidity pools');
    expect(field.label).toBe('Pool reserve — HOLO / SOL');
    expect(field.before).toBe(400_000);
    expect(field.after).toBe(8_000);
    expect(field.deltaPct).toBe(-98);
  });

  it('reports a pool that disappeared and one that appeared', () => {
    const newPool = {
      address: 'PooLCccccccccccccccccccccccccccccccccccccc',
      name: 'HOLO / USDT',
      dex: 'meteora',
      reserveUsd: 2500,
      volume24hUsd: 100,
      priceChange24hPct: null,
      createdAt: '2026-12-10T00:00:00.000Z',
    };
    const diff = diffRecords(
      earlier,
      later((record) => ({ ...record, pools: [record.pools[0]!, newPool] })),
    );
    const gone = fieldAt(diff.fields, `pools[${SYNTHETIC_POOL_B}].reserveUsd`);
    expect(gone.change).toBe('removed');
    expect(gone.label).toContain('pool absent');

    const added = fieldAt(diff.fields, `pools[${newPool.address}].reserveUsd`);
    expect(added.change).toBe('added');
    expect(added.label).toContain('new pool');

    expect(diff.summary).toContain(
      '1 pool in the earlier record is absent from the later one; 1 pool is new.',
    );
  });
});

describe('diffRecords — source calls and caveats', () => {
  it('reports a source call whose status changed', () => {
    const diff = diffRecords(
      earlier,
      later((record) => ({
        ...record,
        capture: {
          ...record.capture,
          sources: record.capture.sources.map((source) =>
            source.key === 'onchain.top_holders'
              ? { ...source, status: 'error' as const, httpStatus: 502, error: 'bad gateway' }
              : source,
          ),
        },
      })),
    );
    const field = fieldAt(diff.fields, 'capture.sources[onchain.top_holders].status');
    expect(field.group).toBe('Source calls');
    expect(field.before).toBe('ok');
    expect(field.after).toBe('error');
    expect(diff.summary).toContain(
      '1 source call that succeeded earlier failed in the later record.',
    );
  });

  it('reports caveats that appeared, grouped by code', () => {
    const diff = diffRecords(
      earlier,
      later((record) => ({
        ...record,
        caveats: [
          {
            code: 'top-10-concentration',
            severity: 'warning',
            message: 'The top 10 holders hold 71.4% of supply.',
            evidence: 'top10SharePct = 71.40 (threshold 50%)',
          },
        ],
      })),
    );
    const field = fieldAt(diff.fields, 'caveats[top-10-concentration]');
    expect(field.group).toBe('Caveats');
    expect(field.change).toBe('added');
    expect(field.after).toEqual(['The top 10 holders hold 71.4% of supply.']);
    expect(diff.summary).toContain(
      '1 caveat appears in the later record that was not in the earlier one.',
    );
  });
});

describe('diffRecords — summary sentences', () => {
  it('states the direction and the figures, and nothing about why', () => {
    const diff = diffRecords(
      earlier,
      later((record) => ({
        ...record,
        market: { ...record.market, totalReserveUsd: 15_600, priceUsd: 0.0000412 },
        holders: { ...record.holders, top10SharePct: 71.43, holderCount: 980 },
      })),
    );
    expect(diff.summary).toContain(
      'Total pool reserve fell 96.2%, from $412,000.00 to $15,600.00.',
    );
    expect(diff.summary).toContain('Top-10 share of supply rose 73.4%, from 41.2% to 71.4%.');
    expect(diff.summary).toContain('Holder count fell 18.6%, from 1,204 to 980.');
    const joined = diff.summary.join(' ').toLowerCase();
    for (const word of ['rug', 'scam', 'likely', 'probably', 'should', 'risk']) {
      expect(joined).not.toContain(word);
    }
  });

  it('distinguishes a figure that stopped being reported from one that fell', () => {
    const diff = diffRecords(
      earlier,
      later((record) => ({ ...record, market: { ...record.market, totalReserveUsd: null } })),
    );
    expect(diff.summary).toContain(
      'Total pool reserve was $412,000.00 in the earlier record and is not reported in the later one.',
    );
  });

  it('reports a figure that is newly available', () => {
    const base = makeRecord();
    const from = makeStored({ ...base, holders: { ...base.holders, holderCount: null } });
    const diff = diffRecords(
      from,
      later((record) => record),
    );
    expect(diff.summary).toContain(
      'Holder count is 1,204 in the later record and was not reported in the earlier one.',
    );
  });

  it('notes a cleared authority', () => {
    const base = makeRecord();
    const from = makeStored({ ...base, chain: { ...base.chain, freezeAuthority: 'FrEeZe1' } });
    const diff = diffRecords(
      from,
      later((record) => record),
    );
    expect(diff.summary).toContain(
      'The freeze authority was cleared; it was set in the earlier record.',
    );
  });

  it('is stable: diffing the same pair twice gives the same result', () => {
    const to = later((record) => ({
      ...record,
      market: { ...record.market, totalReserveUsd: 100 },
    }));
    expect(JSON.stringify(diffRecords(earlier, to))).toBe(JSON.stringify(diffRecords(earlier, to)));
  });

  it('reverses cleanly when the records are passed the other way round', () => {
    const to = later((record) => ({
      ...record,
      market: { ...record.market, totalReserveUsd: 15_600 },
    }));
    const forward = fieldAt(diffRecords(earlier, to).fields, 'market.totalReserveUsd');
    const backward = fieldAt(diffRecords(to, earlier).fields, 'market.totalReserveUsd');
    expect(backward.before).toBe(forward.after);
    expect(backward.after).toBe(forward.before);
    expect(backward.deltaPct).toBe(2541.03);
  });

  it('keeps holder-three untouched when only other holders move', () => {
    const diff = diffRecords(
      earlier,
      later((record) => ({
        ...record,
        holders: {
          ...record.holders,
          topHolders: record.holders.topHolders.map((holder) =>
            holder.address === SYNTHETIC_HOLDER_3 ? holder : { ...holder, sharePct: 20 },
          ),
        },
      })),
    );
    expect(diff.fields.some((field) => field.path.includes(SYNTHETIC_HOLDER_3))).toBe(false);
  });
});

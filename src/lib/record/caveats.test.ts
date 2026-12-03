import { describe, expect, it } from 'vitest';

import type { Caveat, SourceCall, TokenRecord } from './types';
import { CAVEAT_THRESHOLDS, computeCaveats } from './caveats';
import { makeRecord, SYNTHETIC_HOLDER_1, SYNTHETIC_POOL_A } from './test-support';

function caveatsOf(record: TokenRecord): Caveat[] {
  return computeCaveats(record);
}

function codesOf(record: TokenRecord): string[] {
  return caveatsOf(record).map((caveat) => caveat.code);
}

function find(record: TokenRecord, code: string): Caveat {
  const caveat = caveatsOf(record).find((item) => item.code === code);
  expect(caveat, `expected a ${code} caveat`).toBeDefined();
  return caveat as Caveat;
}

/** A clean record trips nothing, so every test below changes exactly one thing. */
describe('computeCaveats — the clean case', () => {
  it('raises nothing for a record that trips no rule', () => {
    expect(caveatsOf(makeRecord())).toEqual([]);
  });

  it('exposes every threshold it uses in one table', () => {
    expect(CAVEAT_THRESHOLDS).toEqual({
      top10SharePct: 50,
      singleHolderSharePct: 20,
      minTotalReserveUsd: 10_000,
      topHoldersListCap: 40,
      newTokenDays: 7,
    });
  });
});

describe('computeCaveats — holder concentration', () => {
  function withTop10(share: number | null): TokenRecord {
    const record = makeRecord();
    return { ...record, holders: { ...record.holders, top10SharePct: share } };
  }

  it('fires above the threshold and states the figure', () => {
    const caveat = find(withTop10(71.43), 'top-10-concentration');
    expect(caveat.severity).toBe('warning');
    expect(caveat.message).toBe('The top 10 holders hold 71.4% of supply.');
    expect(caveat.evidence).toContain('71.43');
    expect(caveat.evidence).toContain('threshold 50%');
    expect(caveat.evidence).toContain('holderCount = 1,204');
  });

  it('does not fire at or below the threshold, and not at all when unknown', () => {
    expect(codesOf(withTop10(50))).not.toContain('top-10-concentration');
    expect(codesOf(withTop10(49.9))).not.toContain('top-10-concentration');
    expect(codesOf(withTop10(null))).not.toContain('top-10-concentration');
  });

  it('says so plainly when the holder count was not reported', () => {
    const record = withTop10(80);
    const amended = { ...record, holders: { ...record.holders, holderCount: null } };
    expect(find(amended, 'top-10-concentration').evidence).toContain('holderCount not reported');
  });

  it('never uses a word of judgement', () => {
    const caveat = find(withTop10(99), 'top-10-concentration');
    const text = `${caveat.message} ${caveat.evidence}`.toLowerCase();
    for (const word of ['rug', 'scam', 'fraud', 'dangerous', 'risky', 'unsafe', 'avoid']) {
      expect(text).not.toContain(word);
    }
  });
});

describe('computeCaveats — a single large holder', () => {
  function withShares(shares: readonly number[]): TokenRecord {
    const record = makeRecord();
    return {
      ...record,
      holders: {
        ...record.holders,
        topHolders: shares.map((sharePct, index) => ({
          rank: index + 1,
          address: index === 0 ? SYNTHETIC_HOLDER_1 : `HoLdEr${index}`,
          label: null,
          amount: '1000',
          sharePct,
        })),
      },
    };
  }

  it('fires for one holder above the threshold', () => {
    const caveat = find(withShares([34.21, 9, 8]), 'single-holder-concentration');
    expect(caveat.severity).toBe('warning');
    expect(caveat.message).toBe('One holder holds 34.2% of supply.');
    expect(caveat.evidence).toContain('rank 1');
    expect(caveat.evidence).toContain('34.21%');
  });

  it('counts them when more than one is above the threshold', () => {
    const caveat = find(withShares([34.2, 24, 21, 5]), 'single-holder-concentration');
    expect(caveat.message).toBe('3 holders each hold more than 20% of supply.');
    expect(caveat.evidence).toContain('rank 3');
  });

  it('does not fire at the threshold or for an unknown share', () => {
    expect(codesOf(withShares([20, 19]))).not.toContain('single-holder-concentration');
    const record = withShares([50]);
    const unknown = {
      ...record,
      holders: {
        ...record.holders,
        topHolders: record.holders.topHolders.map((holder) => ({ ...holder, sharePct: null })),
      },
    };
    expect(codesOf(unknown)).not.toContain('single-holder-concentration');
  });

  it('never suggests who a holder is', () => {
    const caveat = find(withShares([34.2]), 'single-holder-concentration');
    expect(caveat.evidence).toContain('holders unidentified');
  });
});

describe('computeCaveats — pool reserve', () => {
  function withReserve(totalReserveUsd: number | null): TokenRecord {
    const record = makeRecord();
    return { ...record, market: { ...record.market, totalReserveUsd } };
  }

  it('fires below the threshold and states the amount', () => {
    const caveat = find(withReserve(4120.55), 'low-pool-reserve');
    expect(caveat.severity).toBe('warning');
    expect(caveat.message).toBe('Total pool reserve is $4,120.55.');
    expect(caveat.evidence).toContain('threshold $10,000.00');
    expect(caveat.evidence).toContain('2 pools');
  });

  it('fires on a genuinely reported zero, which is data and not a missing value', () => {
    expect(find(withReserve(0), 'low-pool-reserve').message).toBe('Total pool reserve is $0.00.');
  });

  it('does not fire at or above the threshold, nor when the figure is missing', () => {
    expect(codesOf(withReserve(10_000))).not.toContain('low-pool-reserve');
    expect(codesOf(withReserve(null))).not.toContain('low-pool-reserve');
  });
});

describe('computeCaveats — token age', () => {
  function withPoolCreatedAt(createdAt: string | null): TokenRecord {
    const record = makeRecord();
    const [first, second] = record.pools;
    expect(first).toBeDefined();
    expect(second).toBeDefined();
    return {
      ...record,
      pools: [
        { ...first!, createdAt },
        { ...second!, createdAt: null },
      ],
    };
  }

  it('fires when the earliest known pool is younger than the threshold', () => {
    const caveat = find(withPoolCreatedAt('2026-11-29T09:41:07.000Z'), 'recently-created');
    expect(caveat.severity).toBe('notice');
    expect(caveat.message).toBe(
      'The earliest pool in this record was created 3.0 days before capture.',
    );
    expect(caveat.evidence).toContain('threshold 7 days');
    expect(caveat.evidence).toContain('2026-11-29T09:41:07.000Z');
  });

  it('does not fire at or beyond the threshold', () => {
    expect(codesOf(withPoolCreatedAt('2026-11-25T09:41:07.000Z'))).not.toContain(
      'recently-created',
    );
  });

  it('does not fire when no creation time is known', () => {
    expect(codesOf(withPoolCreatedAt(null))).not.toContain('recently-created');
  });

  it('uses the earliest pool, not the first in the list', () => {
    const record = makeRecord();
    const [first, second] = record.pools;
    const amended = {
      ...record,
      pools: [
        { ...first!, createdAt: '2026-12-01T09:41:07.000Z' },
        { ...second!, createdAt: '2026-11-30T09:41:07.000Z' },
      ],
    };
    expect(find(amended, 'recently-created').evidence).toContain('2026-11-30T09:41:07.000Z');
  });

  it('says that pool creation is not the mint date', () => {
    expect(
      find(withPoolCreatedAt('2026-12-01T09:41:07.000Z'), 'recently-created').evidence,
    ).toContain("not necessarily the mint's");
  });
});

describe('computeCaveats — chain authorities', () => {
  it('fires for a live mint authority and carries the address and the supply', () => {
    const record = makeRecord();
    const amended = {
      ...record,
      chain: { ...record.chain, mintAuthority: 'MiNtAuThOrItY1111111111111111111111111111' },
    };
    const caveat = find(amended, 'mint-authority-present');
    expect(caveat.severity).toBe('warning');
    expect(caveat.message).toBe('The mint authority is set, so the supply can still be increased.');
    expect(caveat.evidence).toContain('MiNtAuThOrItY1111111111111111111111111111');
    expect(caveat.evidence).toContain('supplyRaw = 1000000000000000 base units');
    expect(caveat.evidence).toContain('slot 331,000,000');
  });

  it('fires for a live freeze authority', () => {
    const record = makeRecord();
    const amended = {
      ...record,
      chain: { ...record.chain, freezeAuthority: 'FrEeZeAuThOrItY11111111111111111111111111' },
    };
    const caveat = find(amended, 'freeze-authority-present');
    expect(caveat.message).toBe('The freeze authority is set, so token accounts can be frozen.');
  });

  it('does not fire for a revoked authority, and not for an unread one', () => {
    expect(codesOf(makeRecord())).not.toContain('mint-authority-present');
    const record = makeRecord();
    const unread = {
      ...record,
      chain: { ...record.chain, mintAuthority: null, freezeAuthority: null, supplyRaw: null },
    };
    expect(codesOf(unread)).not.toContain('freeze-authority-present');
  });
});

describe('computeCaveats — the capped holder list', () => {
  it('fires when the list was truncated by the source', () => {
    const record = makeRecord();
    const amended = {
      ...record,
      holders: { ...record.holders, topHoldersReturned: 40, topHoldersCapped: true },
    };
    const caveat = find(amended, 'holder-list-capped');
    expect(caveat.severity).toBe('info');
    expect(caveat.message).toContain('stops at 40 entries');
    expect(caveat.evidence).toContain('topHoldersReturned = 40');
    expect(caveat.evidence).toContain('cap 40');
  });

  it('does not fire for a complete list', () => {
    expect(codesOf(makeRecord())).not.toContain('holder-list-capped');
  });
});

describe('computeCaveats — no CoinGecko id', () => {
  it('fires and counts the calls that were skipped for want of one', () => {
    const record = makeRecord();
    const amended: TokenRecord = {
      ...record,
      identity: { ...record.identity, coingeckoId: null },
      capture: {
        ...record.capture,
        sources: [
          ...record.capture.sources,
          {
            key: 'coin_data',
            endpoint: '',
            status: 'skipped',
            httpStatus: null,
            error: 'skipped: token has no CoinGecko id',
            fetchedAt: record.capturedAt,
            durationMs: 0,
          },
        ],
      },
    };
    const caveat = find(amended, 'no-coingecko-id');
    expect(caveat.severity).toBe('info');
    expect(caveat.evidence).toContain('1 of 4 source calls were skipped');
  });

  it('does not fire when the token has an id', () => {
    expect(codesOf(makeRecord())).not.toContain('no-coingecko-id');
  });
});

describe('computeCaveats — failed source calls', () => {
  function failing(key: string, httpStatus: number | null, error: string | null): SourceCall {
    return {
      key,
      endpoint: `/onchain/${key}`,
      status: 'error',
      httpStatus,
      error,
      fetchedAt: '2026-12-02T09:41:05.000Z',
      durationMs: 1234.5,
    };
  }

  it('raises one caveat per failed call, in the order the calls are recorded', () => {
    const record = makeRecord();
    const amended: TokenRecord = {
      ...record,
      capture: {
        ...record.capture,
        sources: [
          ...record.capture.sources,
          failing('onchain.trades', 502, 'bad gateway'),
          failing('onchain.holders_chart', null, 'timeout after 10000 ms'),
        ],
      },
    };
    const failures = caveatsOf(amended).filter((caveat) => caveat.code === 'source-call-failed');
    expect(failures).toHaveLength(2);
    expect(failures[0]?.message).toContain('onchain.trades');
    expect(failures[0]?.evidence).toContain('HTTP 502');
    expect(failures[0]?.evidence).toContain('1,235 ms at 2026-12-02T09:41:05.000Z');
    expect(failures[1]?.evidence).toContain('no HTTP status');
    expect(failures[1]?.evidence).toContain('timeout after 10000 ms');
  });

  it('says that the affected fields are null and not zero', () => {
    const record = makeRecord();
    const amended: TokenRecord = {
      ...record,
      capture: {
        ...record.capture,
        sources: [...record.capture.sources, failing('onchain.trades', 500, null)],
      },
    };
    const caveat = find(amended, 'source-call-failed');
    expect(caveat.message).toContain('null, not zero');
    expect(caveat.evidence).toContain('no reason reported');
  });

  it('ignores calls that were skipped rather than failed', () => {
    const record = makeRecord();
    const amended: TokenRecord = {
      ...record,
      capture: {
        ...record.capture,
        sources: [
          ...record.capture.sources,
          { ...failing('coin_data', null, 'skipped'), status: 'skipped' },
        ],
      },
    };
    expect(codesOf(amended)).not.toContain('source-call-failed');
  });
});

describe('computeCaveats — ordering and purity', () => {
  it('orders caveats by the rule list, with failures last', () => {
    const record = makeRecord();
    const amended: TokenRecord = {
      ...record,
      identity: { ...record.identity, coingeckoId: null },
      market: { ...record.market, totalReserveUsd: 500 },
      holders: {
        ...record.holders,
        top10SharePct: 88,
        topHoldersCapped: true,
        topHoldersReturned: 40,
        topHolders: [
          { rank: 1, address: SYNTHETIC_HOLDER_1, label: null, amount: '1', sharePct: 60 },
        ],
      },
      pools: record.pools.map((pool) => ({
        ...pool,
        address: SYNTHETIC_POOL_A,
        createdAt: '2026-11-30T09:41:07.000Z',
      })),
      chain: { ...record.chain, mintAuthority: 'MiNt1', freezeAuthority: 'FrEeZe1' },
      capture: {
        ...record.capture,
        sources: [
          ...record.capture.sources,
          {
            key: 'onchain.trades',
            endpoint: '/x',
            status: 'error',
            httpStatus: 500,
            error: 'boom',
            fetchedAt: record.capturedAt,
            durationMs: 10,
          },
        ],
      },
    };
    expect(codesOf(amended)).toEqual([
      'top-10-concentration',
      'single-holder-concentration',
      'low-pool-reserve',
      'recently-created',
      'mint-authority-present',
      'freeze-authority-present',
      'holder-list-capped',
      'no-coingecko-id',
      'source-call-failed',
    ]);
  });

  it('is pure: the same record twice gives byte-identical caveats', () => {
    const record = makeRecord();
    expect(JSON.stringify(computeCaveats(record))).toBe(JSON.stringify(computeCaveats(record)));
  });

  it('writes every caveat with a non-empty message and evidence', () => {
    const record = makeRecord();
    const amended = {
      ...record,
      holders: { ...record.holders, top10SharePct: 99 },
      market: { ...record.market, totalReserveUsd: 1 },
    };
    for (const caveat of caveatsOf(amended)) {
      expect(caveat.message.length).toBeGreaterThan(0);
      expect(caveat.evidence.length).toBeGreaterThan(0);
      expect(caveat.code).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
    }
  });
});

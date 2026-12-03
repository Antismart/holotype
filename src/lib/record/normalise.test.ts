import { describe, expect, it } from 'vitest';

import type { OnchainTokenInfoResponse, OnchainTopHoldersResponse } from '@/lib/coingecko/types';

import { canonicalize, hashRecord } from './canonical';
import { CHAIN_SOURCE_KEY, normalise, NORMALISE_LIMITS } from './normalise';
import { parseTokenRecord } from './schema';
import type { NormaliseInput } from './normalise';
import {
  errorResult,
  makeBundle,
  makeChainFacts,
  makeFailedMintRead,
  makeMintRead,
  okResult,
  skippedResult,
  SYNTHETIC_CAPTURED_AT,
  SYNTHETIC_HOLDER_1,
  SYNTHETIC_HOLDER_2,
  SYNTHETIC_MINT,
  SYNTHETIC_POOL_A,
  SYNTHETIC_POOL_B,
  SYNTHETIC_RECORD_ID,
} from './test-support';

function input(overrides: Partial<NormaliseInput> = {}): NormaliseInput {
  return {
    mint: SYNTHETIC_MINT,
    recordId: SYNTHETIC_RECORD_ID,
    capturedAt: SYNTHETIC_CAPTURED_AT,
    dataSource: 'fixture',
    durationMs: 1870,
    coingecko: makeBundle(),
    chain: makeMintRead(),
    ...overrides,
  };
}

describe('normalise — determinism', () => {
  it('produces an identical hash from the same input twice', () => {
    const first = normalise(input());
    const second = normalise(input());
    expect(canonicalize(second)).toBe(canonicalize(first));
    expect(hashRecord(second)).toBe(hashRecord(first));
  });

  it('produces an identical hash from two separately built equal inputs', () => {
    // Different object identities, different property insertion order, same data.
    const left = normalise(input());
    const right = normalise({
      chain: makeMintRead(),
      coingecko: makeBundle(),
      durationMs: 1870,
      dataSource: 'fixture',
      capturedAt: SYNTHETIC_CAPTURED_AT,
      recordId: SYNTHETIC_RECORD_ID,
      mint: SYNTHETIC_MINT,
    });
    expect(hashRecord(right)).toBe(hashRecord(left));
  });

  it('changes the hash when the capture identity changes', () => {
    const base = normalise(input());
    expect(hashRecord(normalise(input({ recordId: 'HT-20261202-000001' })))).not.toBe(
      hashRecord(base),
    );
    expect(hashRecord(normalise(input({ capturedAt: '2026-12-02T09:41:08.000Z' })))).not.toBe(
      hashRecord(base),
    );
  });

  it('produces a record that satisfies the schema', () => {
    expect(() => parseTokenRecord(normalise(input()))).not.toThrow();
  });
});

describe('normalise — happy path', () => {
  const record = normalise(input());

  it('carries the capture identity it was given, and invents none of it', () => {
    expect(record.schema).toBe('holotype.record.v1');
    expect(record.recordId).toBe(SYNTHETIC_RECORD_ID);
    expect(record.capturedAt).toBe(SYNTHETIC_CAPTURED_AT);
    expect(record.capture.dataSource).toBe('fixture');
    expect(record.capture.durationMs).toBe(1870);
  });

  it('records all nine source calls in a fixed order', () => {
    expect(record.capture.sources.map((source) => source.key)).toEqual([
      'onchain.token_data',
      'onchain.token_info',
      'onchain.top_pools',
      'onchain.top_holders',
      'onchain.holders_chart',
      'onchain.trades',
      'onchain.liquidity_events',
      'coin_data',
      CHAIN_SOURCE_KEY,
    ]);
    expect(record.capture.sources.every((source) => source.status === 'ok')).toBe(true);
  });

  it('maps identity, keeping only usable URLs and deduplicating them', () => {
    expect(record.identity).toEqual({
      mint: SYNTHETIC_MINT,
      network: 'solana',
      name: 'Holotype Synthetic Token',
      symbol: 'HOLO',
      decimals: 6,
      coingeckoId: 'holotype-synthetic-token',
      imageUrl: 'https://example.invalid/holo.png',
      description: 'A synthetic token used only to exercise the normaliser.',
      websites: ['https://example.invalid/holo'],
      socials: {
        twitter: 'holo_synthetic',
        telegram: 'holo_synthetic',
        discord: 'https://discord.invalid/holo',
      },
    });
  });

  it('parses market figures that arrive as strings', () => {
    expect(record.market).toEqual({
      priceUsd: 0.00041235,
      priceChange24hPct: -12.5,
      fdvUsd: 412350.5,
      marketCapUsd: 198000.25,
      totalReserveUsd: 412000,
      volume24hUsd: 88123.75,
    });
  });

  it('maps pools in the order the source returned them, with the dex from relationships', () => {
    expect(record.pools).toEqual([
      {
        address: SYNTHETIC_POOL_A,
        name: 'HOLO / SOL',
        dex: 'raydium',
        reserveUsd: 400000,
        volume24hUsd: 80000,
        priceChange24hPct: -3.5,
        createdAt: '2026-10-01T00:00:00.000Z',
      },
      {
        address: SYNTHETIC_POOL_B,
        name: 'HOLO / USDC',
        dex: 'orca',
        reserveUsd: 12000,
        volume24hUsd: 8123.75,
        priceChange24hPct: -4.25,
        createdAt: '2026-10-04T12:00:00.000Z',
      },
    ]);
  });

  it('keeps holder amounts as strings and reads shares sent as both strings and numbers', () => {
    expect(record.holders.topHolders).toEqual([
      {
        rank: 1,
        address: SYNTHETIC_HOLDER_1,
        label: 'liquidity pool',
        amount: '180000000',
        sharePct: 18,
      },
      { rank: 2, address: SYNTHETIC_HOLDER_2, label: null, amount: '150000000', sharePct: 15 },
      {
        rank: 3,
        address: record.holders.topHolders[2]?.address ?? '',
        label: null,
        amount: '82000000',
        sharePct: 8.2,
      },
    ]);
    expect(record.holders.topHoldersReturned).toBe(3);
    expect(record.holders.topHoldersCapped).toBe(false);
  });

  it('uses the published top-10 share rather than summing', () => {
    expect(record.holders.top10SharePct).toBe(41.2);
  });

  it('sorts the holder-count chart by time and keeps one point per timestamp', () => {
    expect(record.holders.holderCountHistory).toEqual([
      { at: '2026-12-01T00:00:00.000Z', count: 1150 },
      { at: '2026-12-02T00:00:00.000Z', count: 1204 },
    ]);
    expect(record.holders.holderCount).toBe(1204);
  });

  it('orders trades newest first', () => {
    expect(record.trades.map((trade) => trade.at)).toEqual([
      '2026-12-02T09:35:00.000Z',
      '2026-12-02T09:30:00.000Z',
    ]);
    expect(record.trades[0]).toEqual({
      at: '2026-12-02T09:35:00.000Z',
      kind: 'buy',
      amountUsd: 310.25,
      priceUsd: 0.000415,
      txHash: 'SyNtHeTiCtXbUy1',
    });
  });

  it('maps a liquidity removal, taking the pool address out of the relationship id', () => {
    expect(record.liquidityEvents).toEqual([
      {
        at: '2026-12-01T18:00:00.000Z',
        kind: 'remove',
        amountUsd: 25000,
        poolAddress: SYNTHETIC_POOL_A,
        txHash: 'SyNtHeTiCtXrEmOvE1',
      },
    ]);
  });

  it('passes quality signals through, with detail keys in a fixed order', () => {
    expect(record.quality.gtScore).toBe(41.5);
    expect(Object.keys(record.quality.gtScoreDetails ?? {})).toEqual([
      'creation',
      'info',
      'pool',
      'transaction',
    ]);
    expect(record.quality.poolCount).toBe(2);
  });

  it('takes chain facts from the mint read', () => {
    expect(record.chain).toEqual(makeChainFacts());
  });

  it('attributes the data to CoinGecko', () => {
    expect(record.attribution).toEqual({
      provider: 'CoinGecko',
      url: 'https://www.coingecko.com',
      note: 'Data provided by CoinGecko',
    });
  });

  it('raises no caveat for a token that trips no rule', () => {
    expect(record.caveats).toEqual([]);
  });
});

describe('normalise — a failed endpoint leaves nulls, never zeros', () => {
  it('nulls every market figure when both market endpoints fail', () => {
    const record = normalise(
      input({
        coingecko: makeBundle({
          tokenData: errorResult(
            'onchain.token_data',
            '/onchain/networks/solana/tokens/MINT',
            502,
            'bad gateway',
          ),
          coinData: errorResult('coin_data', '/coins/x', 429, 'rate limited'),
        }),
      }),
    );
    expect(record.market).toEqual({
      priceUsd: null,
      priceChange24hPct: null,
      fdvUsd: null,
      marketCapUsd: null,
      totalReserveUsd: null,
      volume24hUsd: null,
    });
    for (const value of Object.values(record.market)) expect(value).not.toBe(0);
  });

  it('leaves the pool total null rather than adding the pools up itself', () => {
    const record = normalise(
      input({
        coingecko: makeBundle({
          tokenData: errorResult('onchain.token_data', '/x', 502, 'bad gateway'),
        }),
      }),
    );
    // The pools endpoint succeeded and reports 412,000 between its two pools. The total stays
    // null, because the total is a figure the source publishes and not one we derive.
    expect(record.pools).toHaveLength(2);
    expect(record.market.totalReserveUsd).toBeNull();
  });

  it('falls back to listed-coin figures when the on-chain token call fails', () => {
    const record = normalise(
      input({
        coingecko: makeBundle({
          tokenData: errorResult('onchain.token_data', '/x', 500, 'server error'),
        }),
      }),
    );
    // coinData still succeeded, and it is a named source call of its own.
    expect(record.identity.name).toBe('Holotype Synthetic Token');
    expect(record.identity.decimals).toBe(6); // from the mint account, not invented
    expect(record.capture.sources[0]?.status).toBe('error');
    expect(record.caveats.some((caveat) => caveat.code === 'source-call-failed')).toBe(true);
  });

  it('leaves the holder list empty, not zeroed, when the holders endpoint fails', () => {
    const record = normalise(
      input({
        coingecko: makeBundle({
          topHolders: errorResult('onchain.top_holders', '/x', 404, 'not found'),
        }),
      }),
    );
    expect(record.holders.topHolders).toEqual([]);
    expect(record.holders.topHoldersReturned).toBe(0);
    expect(record.holders.topHoldersCapped).toBe(false);
    expect(record.holders.top10SharePct).toBe(41.2); // still published by token info
    expect(record.holders.holderCount).toBe(1204);
  });

  it('nulls the holder count when both the info call and the chart fail', () => {
    const record = normalise(
      input({
        coingecko: makeBundle({
          tokenInfo: errorResult('onchain.token_info', '/x', 500, 'server error'),
          holdersChart: errorResult('onchain.holders_chart', '/x', 500, 'server error'),
        }),
      }),
    );
    expect(record.holders.holderCount).toBeNull();
    expect(record.holders.holderCountHistory).toEqual([]);
    expect(record.quality.gtScore).toBeNull();
    expect(record.quality.gtScoreDetails).toBeNull();
  });

  it('nulls every chain fact when the mint read fails, and says why', () => {
    const record = normalise(input({ chain: makeFailedMintRead('rpc timeout after 5000 ms') }));
    expect(record.chain).toEqual({
      programId: null,
      mintAuthority: null,
      freezeAuthority: null,
      supplyRaw: null,
      decimals: null,
      isInitialized: null,
      slot: null,
    });
    const chainSource = record.capture.sources.find((source) => source.key === CHAIN_SOURCE_KEY);
    expect(chainSource?.status).toBe('error');
    expect(chainSource?.error).toBe('rpc timeout after 5000 ms');
    expect(chainSource?.endpoint).toBe(`getAccountInfo(${SYNTHETIC_MINT})`);
    expect(record.caveats.filter((caveat) => caveat.code === 'source-call-failed')).toHaveLength(1);
  });

  it('treats a successful mint read with no facts as a failure rather than as revoked authorities', () => {
    const record = normalise(input({ chain: makeMintRead({ ok: true, facts: null }) }));
    const chainSource = record.capture.sources.find((source) => source.key === CHAIN_SOURCE_KEY);
    expect(chainSource?.status).toBe('error');
    expect(chainSource?.error).toMatch(/no facts/);
    expect(record.chain.isInitialized).toBeNull();
  });

  it('records a skipped call as skipped, so no caveat accuses it of failing', () => {
    const noId: OnchainTokenInfoResponse = { data: { attributes: { name: 'Nameless' } } };
    const record = normalise(
      input({
        coingecko: makeBundle({
          tokenData: okResult('onchain.token_data', '/x', {
            data: { attributes: { address: SYNTHETIC_MINT, coingecko_coin_id: null } },
          }),
          tokenInfo: okResult('onchain.token_info', '/x', noId),
          coinData: skippedResult('coin_data', '', 'skipped: token has no CoinGecko id'),
        }),
      }),
    );
    const coinSource = record.capture.sources.find((source) => source.key === 'coin_data');
    expect(coinSource?.status).toBe('skipped');
    expect(record.identity.coingeckoId).toBeNull();
    expect(record.caveats.map((caveat) => caveat.code)).toContain('no-coingecko-id');
    expect(record.caveats.map((caveat) => caveat.code)).not.toContain('source-call-failed');
  });
});

describe('normalise — derived figures', () => {
  it('sums the top ten shares only when the source does not publish the aggregate', () => {
    const holders: OnchainTopHoldersResponse = {
      data: {
        attributes: {
          holders: Array.from({ length: 10 }, (_, index) => ({
            address: `HoLdEr${index}`,
            label: null,
            amount: '1000',
            percentage: 5.5,
          })),
        },
      },
    };
    const record = normalise(
      input({
        coingecko: makeBundle({
          tokenInfo: okResult('onchain.token_info', '/x', {
            data: { attributes: { holders: { count: 900 } } },
          }),
          topHolders: okResult('onchain.top_holders', '/x', holders),
        }),
      }),
    );
    expect(record.holders.top10SharePct).toBeCloseTo(55, 10);
    expect(record.holders.topHolders[0]?.rank).toBe(1);
    expect(record.holders.topHolders[9]?.rank).toBe(10);
  });

  it('refuses to sum a short list that does not cover the top ten', () => {
    const holders: OnchainTopHoldersResponse = {
      data: {
        attributes: {
          holders: [
            { address: 'HoLdErA', amount: '1000', percentage: 9 },
            { address: 'HoLdErB', amount: '900', percentage: 8 },
          ],
        },
      },
    };
    const record = normalise(
      input({
        coingecko: makeBundle({
          tokenInfo: okResult('onchain.token_info', '/x', {
            data: { attributes: { holders: { count: 4000 } } },
          }),
          topHolders: okResult('onchain.top_holders', '/x', holders),
        }),
      }),
    );
    expect(record.holders.top10SharePct).toBeNull();
  });

  it('sums a short list when it demonstrably holds every holder there is', () => {
    const holders: OnchainTopHoldersResponse = {
      data: {
        attributes: {
          holders: [
            { address: 'HoLdErA', amount: '1000', percentage: 60 },
            { address: 'HoLdErB', amount: '900', percentage: 40 },
          ],
        },
      },
    };
    const record = normalise(
      input({
        coingecko: makeBundle({
          tokenInfo: okResult('onchain.token_info', '/x', {
            data: { attributes: { holders: { count: 2 } } },
          }),
          topHolders: okResult('onchain.top_holders', '/x', holders),
        }),
      }),
    );
    expect(record.holders.top10SharePct).toBe(100);
  });

  it('refuses to sum when one of the ten shares is missing', () => {
    const holders: OnchainTopHoldersResponse = {
      data: {
        attributes: {
          holders: Array.from({ length: 10 }, (_, index) => ({
            address: `HoLdEr${index}`,
            amount: '1000',
            percentage: index === 4 ? null : 5,
          })),
        },
      },
    };
    const record = normalise(
      input({
        coingecko: makeBundle({
          tokenInfo: okResult('onchain.token_info', '/x', { data: { attributes: {} } }),
          topHolders: okResult('onchain.top_holders', '/x', holders),
        }),
      }),
    );
    expect(record.holders.top10SharePct).toBeNull();
  });

  it('marks the holder list capped at the documented Solana limit', () => {
    const holders: OnchainTopHoldersResponse = {
      data: {
        attributes: {
          holders: Array.from({ length: 40 }, (_, index) => ({
            address: `HoLdEr${index}`,
            amount: '1000',
            percentage: 1,
          })),
        },
      },
    };
    const record = normalise(
      input({
        coingecko: makeBundle({ topHolders: okResult('onchain.top_holders', '/x', holders) }),
      }),
    );
    expect(record.holders.topHoldersReturned).toBe(40);
    expect(record.holders.topHoldersCapped).toBe(true);
    expect(record.caveats.map((caveat) => caveat.code)).toContain('holder-list-capped');
  });

  it('counts pools only when the pools endpoint answered', () => {
    const record = normalise(
      input({
        coingecko: makeBundle({ topPools: errorResult('onchain.top_pools', '/x', 500, 'oops') }),
      }),
    );
    expect(record.pools).toEqual([]);
    expect(record.quality.poolCount).toBeNull();
  });

  it('caps trades and liquidity events at the documented limits, keeping the newest', () => {
    const trades = {
      data: Array.from({ length: NORMALISE_LIMITS.trades + 10 }, (_, index) => ({
        attributes: {
          block_timestamp: new Date(Date.UTC(2026, 11, 2, 0, index, 0)).toISOString(),
          kind: 'buy',
          volume_in_usd: '10',
          tx_hash: `tx-${index}`,
        },
      })),
    };
    const record = normalise(
      input({ coingecko: makeBundle({ trades: okResult('onchain.trades', '/x', trades) }) }),
    );
    expect(record.trades).toHaveLength(NORMALISE_LIMITS.trades);
    expect(record.trades[0]?.txHash).toBe(`tx-${NORMALISE_LIMITS.trades + 9}`);
  });

  it('reads an unknown trade side as unknown rather than guessing a direction', () => {
    const trades = {
      data: [
        {
          attributes: {
            block_timestamp: '2026-12-02T09:00:00Z',
            kind: 'swap_in',
            volume_in_usd: '10',
            tx_hash: 'tx-odd',
          },
        },
      ],
    };
    const record = normalise(
      input({ coingecko: makeBundle({ trades: okResult('onchain.trades', '/x', trades) }) }),
    );
    expect(record.trades[0]?.kind).toBe('unknown');
  });

  it('drops a trade with no readable timestamp instead of dating it now', () => {
    const trades = {
      data: [
        { attributes: { kind: 'buy', volume_in_usd: '10', tx_hash: 'tx-undated' } },
        {
          attributes: {
            block_timestamp: '2026-12-02T09:00:00Z',
            kind: 'buy',
            volume_in_usd: '10',
            tx_hash: 'tx-dated',
          },
        },
      ],
    };
    const record = normalise(
      input({ coingecko: makeBundle({ trades: okResult('onchain.trades', '/x', trades) }) }),
    );
    expect(record.trades.map((trade) => trade.txHash)).toEqual(['tx-dated']);
  });

  it('ignores an unreadable response shape instead of crashing', () => {
    const record = normalise(
      input({
        coingecko: makeBundle({
          topPools: okResult('onchain.top_pools', '/x', { data: 'not a list' } as never),
          topHolders: okResult('onchain.top_holders', '/x', { data: 42 } as never),
        }),
      }),
    );
    expect(record.pools).toEqual([]);
    expect(record.holders.topHolders).toEqual([]);
  });
});

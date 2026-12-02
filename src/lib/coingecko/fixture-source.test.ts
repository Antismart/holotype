import { describe, expect, it } from 'vitest';

import type { Iso8601 } from '@/lib/record/types';

import { buildEndpoint, ENDPOINT_KEYS, getEndpoint, type EndpointContext } from './endpoints';
import {
  DEFAULT_FIXTURE_VARIANT,
  FIXTURE_MINTS,
  FIXTURE_VARIANTS,
  FixtureTokenSource,
  getFixtureVariant,
  isFixtureVariant,
  type FixtureVariant,
} from './fixture-source';
import type { EndpointResult, TokenBundle } from './types';

/** Fail loudly rather than let `undefined` flow into an assertion and pass by accident. */
function must<T>(value: T | null | undefined, what: string): T {
  if (value === null || value === undefined) throw new Error(`fixture is missing ${what}`);
  return value;
}

function num(value: string | number | null | undefined, what: string): number {
  const parsed = typeof value === 'number' ? value : Number(must(value, what));
  if (!Number.isFinite(parsed)) throw new Error(`fixture value for ${what} is not a number`);
  return parsed;
}

function ms(at: Iso8601): number {
  return new Date(at).getTime();
}

/** Rounded to 6 places, to compare hand-written decimal strings without float noise. */
function round(value: number): number {
  return Math.round(value * 1e6) / 1e6;
}

function allResults(bundle: TokenBundle): Array<EndpointResult<unknown>> {
  return [
    bundle.tokenData,
    bundle.tokenInfo,
    bundle.topPools,
    bundle.topHolders,
    bundle.holdersChart,
    bundle.trades,
    bundle.liquidityEvents,
    bundle.coinData,
  ];
}

const SUPPLY_TOKENS = 1_000_000_000;

/** The one real identifier in the fixtures: wrapped SOL, naming the quote side of each pool. */
const WRAPPED_SOL = 'So11111111111111111111111111111111111111112';

describe('the fixture set', () => {
  it('offers the two variants the diff is built on', () => {
    expect(FIXTURE_VARIANTS).toEqual(['day-02', 'day-11']);
    expect(DEFAULT_FIXTURE_VARIANT).toBe('day-02');
    expect(isFixtureVariant('day-11')).toBe(true);
    expect(isFixtureVariant('day-99')).toBe(false);
  });

  it('covers exactly one synthetic mint, shared by both variants', () => {
    expect(FIXTURE_MINTS).toHaveLength(1);
    const mint = must(FIXTURE_MINTS[0], 'a mint');
    expect(mint).toBe('HoLotypeSpecimenTokencMefPcy3UGJCvqexAAG8zNw');
    for (const variant of FIXTURE_VARIANTS) {
      expect(getFixtureVariant(variant).meta.mint).toBe(mint);
    }
  });

  it('labels every variant as synthetic in its own metadata', () => {
    for (const variant of FIXTURE_VARIANTS) {
      const { meta } = getFixtureVariant(variant);
      expect(meta.synthetic).toBe(true);
      expect(meta.note).toMatch(/synthetic/i);
      expect(meta.note).toMatch(/not real market data/i);
    }
  });

  it('describes a token nobody can mistake for a real one', () => {
    const { meta } = getFixtureVariant('day-02');
    expect(meta.name).toBe('Holotype Specimen Token');
    expect(meta.symbol).toBe('SPECMN');
    expect(meta.mint.startsWith('HoLotypeSpecimenToken')).toBe(true);
    expect(meta.mint).toHaveLength(44);
  });

  it('refuses an unknown variant instead of substituting one', () => {
    expect(() => getFixtureVariant('day-07')).toThrow(/unknown fixture variant/);
    expect(() => new FixtureTokenSource({ variant: 'day-07' })).toThrow(/unknown fixture variant/);
  });
});

describe.each(FIXTURE_VARIANTS)('%s is internally consistent', (variant: FixtureVariant) => {
  const files = getFixtureVariant(variant);
  const { meta } = files;
  const tokenAttrs = must(files.tokenData.data?.attributes, 'token attributes');
  const pools = must(files.topPools.data, 'pools');
  const holders = must(files.topHolders.data?.attributes?.holders, 'holders');
  const chart = must(files.holdersChart.data?.attributes?.holders_chart, 'holders chart');

  it('sums its pool reserves to the total reserve the token reports', () => {
    const summed = pools.reduce(
      (total, pool) => total + num(pool.attributes?.reserve_in_usd, 'pool reserve'),
      0,
    );
    expect(round(summed)).toBe(round(num(tokenAttrs.total_reserve_in_usd, 'total reserve')));
    expect(round(summed)).toBe(meta.invariants.totalReserveUsd);
  });

  it('sums its pool volumes to the 24h volume the token reports', () => {
    const summed = pools.reduce(
      (total, pool) => total + num(pool.attributes?.volume_usd?.h24, 'pool volume'),
      0,
    );
    expect(round(summed)).toBe(round(num(tokenAttrs.volume_usd?.h24, 'token volume')));
    expect(round(summed)).toBe(meta.invariants.totalVolume24hUsd);
  });

  it('prices each pool reserve as twice its base side', () => {
    const price = num(tokenAttrs.price_usd, 'price');
    for (const pool of pools) {
      const address = must(pool.attributes?.address, 'pool address');
      const baseTokens = num(meta.invariants.poolBaseTokens[address], 'pool base tokens');
      expect(round(num(pool.attributes?.reserve_in_usd, 'reserve'))).toBe(
        round(baseTokens * price * 2),
      );
      expect(round(num(pool.attributes?.base_token_price_usd, 'pool price'))).toBe(round(price));
    }
  });

  it('derives every holder share from its amount and the supply, and stays under 100%', () => {
    let shareSum = 0;
    holders.forEach((holder, index) => {
      const amount = num(holder.amount, 'holder amount');
      const share = num(holder.percentage, 'holder share');
      expect(round(share)).toBe(round((amount / SUPPLY_TOKENS) * 100));
      expect(holder.rank).toBe(index + 1);
      shareSum += share;
    });

    expect(round(shareSum)).toBe(meta.invariants.topHolderSharePctSum);
    expect(shareSum).toBeGreaterThan(0);
    expect(shareSum).toBeLessThan(100);
  });

  it('lists holders in descending order of share', () => {
    const shares = holders.map((holder) => num(holder.percentage, 'holder share'));
    expect(shares).toEqual([...shares].sort((a, b) => b - a));
  });

  it('agrees with the token info distribution block on the top-10 share', () => {
    const top10 = holders
      .slice(0, 10)
      .reduce((total, holder) => total + num(holder.percentage, 'holder share'), 0);
    expect(round(top10)).toBe(meta.invariants.top10SharePct);
    const distribution = must(
      files.tokenInfo.data?.attributes?.holders?.distribution_percentage,
      'distribution',
    );
    expect(round(num(distribution.top_10, 'top 10'))).toBe(round(top10));

    const buckets =
      num(distribution.top_10, 'top 10') +
      num(distribution['11_30'], '11-30') +
      num(distribution['31_50'], '31-50') +
      num(distribution.rest, 'rest');
    expect(round(buckets)).toBe(100);
  });

  it('gives the pool entries in the holder list the pools’ own base amounts', () => {
    for (const [address, baseTokens] of Object.entries(meta.invariants.poolBaseTokens)) {
      const entry = holders.find((holder) => holder.address === address);
      expect(must(entry, `a holder entry for pool ${address}`).amount).toBe(baseTokens);
      expect(must(entry?.label, 'a pool label')).toMatch(/pool/i);
    }
  });

  it('writes every token amount at the token’s decimals', () => {
    expect(tokenAttrs.decimals).toBe(meta.decimals);
    for (const holder of holders) {
      expect(must(holder.amount, 'holder amount')).toMatch(/^\d+\.\d{6}$/);
    }
    expect(must(tokenAttrs.normalized_total_supply, 'supply')).toMatch(/^\d+\.\d{6}$/);
    expect(must(tokenAttrs.total_supply, 'raw supply')).toBe(
      String(BigInt(SUPPLY_TOKENS) * 10n ** BigInt(meta.decimals)),
    );
  });

  it('ends its holder chart on the reported holder count', () => {
    const count = num(files.tokenInfo.data?.attributes?.holders?.count, 'holder count');
    expect(count).toBe(meta.invariants.holderCount);
    const last = must(chart[chart.length - 1], 'a last chart point');
    expect(num(last[1], 'chart count')).toBe(count);
  });

  it('spaces its holder chart evenly and stops at the capture', () => {
    expect(chart.length).toBeGreaterThan(1);
    const stamps = chart.map((point) => num(point[0], 'chart timestamp'));
    expect(stamps).toEqual([...stamps].sort((a, b) => a - b));
    for (let i = 1; i < stamps.length; i += 1) {
      expect(num(stamps[i], 'stamp') - num(stamps[i - 1], 'stamp')).toBe(6 * 3600);
    }
    const last = num(stamps[stamps.length - 1], 'last stamp') * 1000;
    expect(last).toBeLessThanOrEqual(ms(meta.capturedAt));
  });

  it('orders trades newest first, inside the capture window, at consistent amounts', () => {
    const trades = must(files.trades.data, 'trades');
    expect(trades.length).toBeGreaterThan(0);
    const stamps = trades.map((trade) => ms(must(trade.attributes?.block_timestamp, 'timestamp')));
    expect(stamps).toEqual([...stamps].sort((a, b) => b - a));
    expect(must(stamps[0], 'newest trade')).toBeLessThanOrEqual(ms(meta.capturedAt));

    for (const trade of trades) {
      const attrs = must(trade.attributes, 'trade attributes');
      expect(attrs.kind === 'buy' || attrs.kind === 'sell').toBe(true);
      const buy = attrs.kind === 'buy';
      const tokenAmount = num(buy ? attrs.to_token_amount : attrs.from_token_amount, 'amount');
      const tokenPrice = num(buy ? attrs.price_to_in_usd : attrs.price_from_in_usd, 'price');
      expect(round(num(attrs.volume_in_usd, 'volume'))).toBe(round(tokenAmount * tokenPrice));
      expect(must(attrs.tx_hash, 'tx hash').startsWith('HoLoTxSig')).toBe(true);
      expect(attrs.from_token_address).toBe(buy ? WRAPPED_SOL : meta.mint);
    }
  });

  it('orders liquidity events newest first and attributes them to the top pool', () => {
    const events = must(files.liquidityEvents.data, 'liquidity events');
    expect(events.length).toBeGreaterThan(0);
    const stamps = events.map((event) => ms(must(event.attributes?.block_timestamp, 'timestamp')));
    expect(stamps).toEqual([...stamps].sort((a, b) => b - a));

    const firstPoolCreated = ms(
      must(must(pools[0], 'a pool').attributes?.pool_created_at, 'pool creation'),
    );
    for (const event of events) {
      const attrs = must(event.attributes, 'event attributes');
      expect(attrs.kind === 'add' || attrs.kind === 'remove').toBe(true);
      expect(num(attrs.amount_usd, 'event amount')).toBeGreaterThan(0);
      expect(ms(must(attrs.block_timestamp, 'timestamp'))).toBeGreaterThanOrEqual(firstPoolCreated);
      const pool = event.relationships?.pool?.data;
      expect(pool && !Array.isArray(pool) ? pool.id : null).toBe(`solana_${meta.topPoolAddress}`);
    }
  });

  it('states an FDV equal to price times supply, and no market cap it cannot know', () => {
    const price = num(tokenAttrs.price_usd, 'price');
    expect(round(num(tokenAttrs.fdv_usd, 'fdv'))).toBe(round(price * SUPPLY_TOKENS));
    expect(tokenAttrs.market_cap_usd).toBeNull();
    expect(tokenAttrs.coingecko_coin_id).toBeNull();
    expect(meta.coingeckoId).toBeNull();
  });

  it('agrees with itself about identity across the two metadata calls', () => {
    const info = must(files.tokenInfo.data?.attributes, 'token info attributes');
    expect(info.address).toBe(tokenAttrs.address);
    expect(info.name).toBe(tokenAttrs.name);
    expect(info.symbol).toBe(tokenAttrs.symbol);
    expect(info.decimals).toBe(tokenAttrs.decimals);
    expect(must(info.websites, 'websites')[0]).toContain('example.invalid');
    expect(must(info.description, 'description')).toMatch(/synthetic/i);
  });
});

describe('the bundle a fixture source returns', () => {
  it('is complete, with the listed-coin call skipped', async () => {
    const source = new FixtureTokenSource({ variant: 'day-02' });
    const bundle = await source.fetchTokenBundle(source.meta.mint);

    expect(source.dataSource).toBe('fixture');
    expect(allResults(bundle)).toHaveLength(8);
    expect(allResults(bundle).map((result) => result.key)).toEqual([...ENDPOINT_KEYS]);

    for (const result of allResults(bundle)) {
      if (result.key === 'coins.data') continue;
      expect(result.ok).toBe(true);
      expect(result.httpStatus).toBe(200);
      expect(result.data).not.toBeNull();
      expect(result.error).toBeNull();
    }

    expect(bundle.coinData.ok).toBe(false);
    expect(bundle.coinData.skipped).toBe(true);
    expect(bundle.coinData.data).toBeNull();
    expect(bundle.coinData.httpStatus).toBeNull();
    expect(bundle.coinData.error).toMatch(/no CoinGecko id/);
    expect(bundle.coinData.endpoint).toBe('/coins/{coingecko_id}');
  });

  it('records the same endpoint strings the live client would', async () => {
    const source = new FixtureTokenSource({ variant: 'day-11' });
    const bundle = await source.fetchTokenBundle(source.meta.mint);
    const ctx: EndpointContext = {
      network: 'solana',
      address: source.meta.mint,
      poolAddress: source.meta.topPoolAddress,
    };
    expect(bundle.tokenData.endpoint).toBe(buildEndpoint(getEndpoint('onchain.token_data'), ctx));
    expect(bundle.topHolders.endpoint).toBe(buildEndpoint(getEndpoint('onchain.top_holders'), ctx));
    expect(bundle.liquidityEvents.endpoint).toBe(
      buildEndpoint(getEndpoint('onchain.pool_liquidity_events'), ctx),
    );
    expect(bundle.liquidityEvents.endpoint).toContain(source.meta.topPoolAddress);
  });

  it('is byte-identical across calls, so a fixture capture hashes the same every time', async () => {
    const source = new FixtureTokenSource({ variant: 'day-11' });
    const first = await source.fetchTokenBundle(source.meta.mint);
    const second = await new FixtureTokenSource({ variant: 'day-11' }).fetchTokenBundle(
      source.meta.mint,
    );
    expect(JSON.stringify(second)).toBe(JSON.stringify(first));
  });

  it('stamps each result with the capture time plus its own duration', async () => {
    const source = new FixtureTokenSource({ variant: 'day-02' });
    const bundle = await source.fetchTokenBundle(source.meta.mint);
    const expected = new Date(
      ms(source.meta.capturedAt) + num(source.meta.durationsMs['onchain.top_holders'], 'duration'),
    ).toISOString();
    expect(bundle.topHolders.fetchedAt).toBe(expected);
    expect(bundle.topHolders.durationMs).toBe(211);
  });

  it('defaults to the earlier capture', async () => {
    const source = new FixtureTokenSource();
    expect(source.variant).toBe('day-02');
    expect(source.meta.capturedAt).toBe('2026-11-02T14:05:00.000Z');
  });

  it('reports a mint it does not have rather than inventing one', async () => {
    const source = new FixtureTokenSource({ variant: 'day-02' });
    const bundle = await source.fetchTokenBundle('11111111111111111111111111111111');

    for (const result of allResults(bundle)) {
      expect(result.ok).toBe(false);
      expect(result.data).toBeNull();
      expect(result.skipped).toBe(true);
      expect(result.error).toMatch(/has no data for mint/);
    }
  });
});

describe('what the nine days between the captures show', () => {
  const day02 = getFixtureVariant('day-02');
  const day11 = getFixtureVariant('day-11');

  const reserve = (files: typeof day02): number =>
    num(files.tokenData.data?.attributes?.total_reserve_in_usd, 'total reserve');

  it('runs day-11 after day-02', () => {
    expect(ms(day11.meta.capturedAt)).toBeGreaterThan(ms(day02.meta.capturedAt));
    expect(ms(day11.meta.capturedAt) - ms(day02.meta.capturedAt)).toBe(9 * 24 * 3600 * 1000);
  });

  it('loses about 96% of total pool liquidity', () => {
    const before = reserve(day02);
    const after = reserve(day11);
    const fallPct = ((before - after) / before) * 100;
    expect(before).toBe(381_300);
    expect(after).toBe(15_200);
    expect(fallPct).toBeGreaterThan(95);
    expect(fallPct).toBeLessThan(97);
    expect(Number(fallPct.toFixed(1))).toBe(96.0);
  });

  it('loses the largest holder entirely', () => {
    const largest = must(
      must(day02.topHolders.data?.attributes?.holders, 'day-02 holders')[0],
      'the largest holder',
    );
    expect(largest.address).toBe(day02.meta.invariants.largestHolderAddress);
    expect(num(largest.percentage, 'largest share')).toBe(18.6);

    const stillThere = must(day11.topHolders.data?.attributes?.holders, 'day-11 holders').some(
      (holder) => holder.address === largest.address,
    );
    expect(stillThere).toBe(false);
  });

  it('loses holders', () => {
    expect(day02.meta.invariants.holderCount).toBe(1842);
    expect(day11.meta.invariants.holderCount).toBe(1118);
    expect(day11.meta.invariants.holderCount).toBeLessThan(day02.meta.invariants.holderCount);
  });

  it('falls in price and in concentration', () => {
    expect(day11.meta.invariants.priceUsd).toBeLessThan(day02.meta.invariants.priceUsd);
    expect(day11.meta.invariants.top10SharePct).toBeLessThan(day02.meta.invariants.top10SharePct);
  });

  it('shows liquidity going in on day-02 and coming out on day-11', () => {
    const kinds = (files: typeof day02): string[] =>
      must(files.liquidityEvents.data, 'events').map((event) =>
        must(event.attributes?.kind, 'kind'),
      );
    expect(new Set(kinds(day02))).toEqual(new Set(['add']));
    expect(new Set(kinds(day11))).toEqual(new Set(['remove']));
  });

  it('agrees on holder counts wherever the two charts overlap', () => {
    const points = (files: typeof day02): Map<number, number> =>
      new Map(
        must(files.holdersChart.data?.attributes?.holders_chart, 'chart').map((point) => [
          num(point[0], 'stamp'),
          num(point[1], 'count'),
        ]),
      );
    const early = points(day02);
    const late = points(day11);
    let overlaps = 0;
    for (const [at, count] of early) {
      const other = late.get(at);
      if (other !== undefined) {
        expect(other).toBe(count);
        overlaps += 1;
      }
    }
    expect(early.size).toBeGreaterThan(0);
    expect(late.size).toBeGreaterThan(early.size);
    expect(overlaps).toBe(0);
  });
});

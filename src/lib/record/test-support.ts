/**
 * Hand-written synthetic data for this module's unit tests.
 *
 * **Synthetic.** Nothing here is real market data, a real token, a real wallet or a real
 * transaction. The addresses are typed-out placeholders and the figures are chosen to make one
 * rule fire or not fire. They are not checked-in API responses and they are not a sample of
 * anything.
 *
 * Kept out of `index.ts` on purpose: this file is test scaffolding, not part of the module's
 * public surface. Tests use the builders below rather than the CoinGecko module's fixtures, so a
 * failure here is a failure in record logic and not in someone else's fixture.
 */

import type {
  CoinDataResponse,
  EndpointResult,
  OnchainHoldersChartResponse,
  OnchainPoolLiquidityEventsResponse,
  OnchainTokenDataResponse,
  OnchainTokenInfoResponse,
  OnchainTokenTradesResponse,
  OnchainTopHoldersResponse,
  OnchainTopPoolsResponse,
  TokenBundle,
} from '@/lib/coingecko/types';
import type { MintReadResult } from '@/lib/solana/types';

import type { ChainFacts, SourceCall, StoredRecord, TokenRecord } from './types';
import { canonicalizeRecord } from './canonical';

/** Placeholder mint. Typed out by hand; not a token that exists. */
export const SYNTHETIC_MINT = 'HoLoTyPeSyNtHeTiCMiNt11111111111111111111111';

/** Placeholder pool addresses. */
export const SYNTHETIC_POOL_A = 'PooLAaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
export const SYNTHETIC_POOL_B = 'PooLBbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';

/** Placeholder holder addresses. */
export const SYNTHETIC_HOLDER_1 = 'HoLdErOnE1111111111111111111111111111111111';
export const SYNTHETIC_HOLDER_2 = 'HoLdErTwO2222222222222222222222222222222222';
export const SYNTHETIC_HOLDER_3 = 'HoLdErThReE333333333333333333333333333333333';

export const SYNTHETIC_CAPTURED_AT = '2026-12-02T09:41:07.000Z';
export const SYNTHETIC_RECORD_ID = 'HT-20261202-7KQ3F2';

/** A successful endpoint result carrying hand-written data. */
export function okResult<T>(key: string, endpoint: string, data: T): EndpointResult<T> {
  return {
    key,
    endpoint,
    ok: true,
    data,
    httpStatus: 200,
    error: null,
    fetchedAt: SYNTHETIC_CAPTURED_AT,
    durationMs: 120,
  };
}

/** A failed endpoint result: no data, a status and a reason. */
export function errorResult<T>(
  key: string,
  endpoint: string,
  httpStatus: number | null,
  error: string,
): EndpointResult<T> {
  return {
    key,
    endpoint,
    ok: false,
    data: null,
    httpStatus,
    error,
    fetchedAt: SYNTHETIC_CAPTURED_AT,
    durationMs: 90,
  };
}

/** A call that was deliberately not made. */
export function skippedResult<T>(key: string, endpoint: string, error: string): EndpointResult<T> {
  return {
    key,
    endpoint,
    ok: false,
    data: null,
    httpStatus: null,
    error,
    fetchedAt: SYNTHETIC_CAPTURED_AT,
    durationMs: 0,
    skipped: true,
  };
}

const tokenDataResponse: OnchainTokenDataResponse = {
  data: {
    id: `solana_${SYNTHETIC_MINT}`,
    type: 'token',
    attributes: {
      address: SYNTHETIC_MINT,
      name: 'Holotype Synthetic Token',
      symbol: 'HOLO',
      decimals: 6,
      image_url: 'https://example.invalid/holo.png',
      coingecko_coin_id: 'holotype-synthetic-token',
      total_supply: '1000000000000000',
      price_usd: '0.00041235',
      fdv_usd: '412350.5',
      market_cap_usd: '198000.25',
      total_reserve_in_usd: '412000',
      volume_usd: { h24: '88123.75' },
    },
  },
};

const tokenInfoResponse: OnchainTokenInfoResponse = {
  data: {
    attributes: {
      address: SYNTHETIC_MINT,
      name: 'Holotype Synthetic Token',
      symbol: 'HOLO',
      image_url: 'https://example.invalid/holo.png',
      coingecko_coin_id: 'holotype-synthetic-token',
      websites: ['https://example.invalid/holo', 'not-a-url'],
      description: 'A synthetic token used only to exercise the normaliser.',
      discord_url: 'https://discord.invalid/holo',
      telegram_handle: 'holo_synthetic',
      twitter_handle: 'holo_synthetic',
      gt_score: 41.5,
      gt_score_details: { pool: 60, transaction: 30, creation: 12.5, info: 70 },
      holders: { count: 1204, distribution_percentage: { top_10: 41.2, rest: 58.8 } },
    },
  },
};

const topPoolsResponse: OnchainTopPoolsResponse = {
  data: [
    {
      id: `solana_${SYNTHETIC_POOL_A}`,
      type: 'pool',
      attributes: {
        address: SYNTHETIC_POOL_A,
        name: 'HOLO / SOL',
        reserve_in_usd: '400000',
        pool_created_at: '2026-10-01T00:00:00Z',
        volume_usd: { h24: '80000' },
        price_change_percentage: { h24: '-3.5' },
      },
      relationships: { dex: { data: { id: 'raydium', type: 'dex' } } },
    },
    {
      id: `solana_${SYNTHETIC_POOL_B}`,
      type: 'pool',
      attributes: {
        address: SYNTHETIC_POOL_B,
        name: 'HOLO / USDC',
        reserve_in_usd: '12000',
        pool_created_at: '2026-10-04T12:00:00Z',
        volume_usd: { h24: '8123.75' },
        price_change_percentage: { h24: '-4.25' },
      },
      relationships: { dex: { data: { id: 'orca', type: 'dex' } } },
    },
  ],
};

const topHoldersResponse: OnchainTopHoldersResponse = {
  data: {
    attributes: {
      holders: [
        {
          address: SYNTHETIC_HOLDER_1,
          label: 'liquidity pool',
          amount: '180000000',
          percentage: '18',
        },
        { address: SYNTHETIC_HOLDER_2, label: null, amount: '150000000', percentage: 15 },
        { address: SYNTHETIC_HOLDER_3, label: null, amount: '82000000', percentage: 8.2 },
      ],
      last_updated_at: '2026-12-02T09:40:00Z',
    },
  },
};

const holdersChartResponse: OnchainHoldersChartResponse = {
  data: {
    attributes: {
      // Deliberately out of order and with a duplicate timestamp, to pin the sort and the dedupe.
      holders_chart: [
        [1796169600, 1180],
        [1796083200, 1150],
        [1796169600, 1204],
      ],
    },
  },
};

const tradesResponse: OnchainTokenTradesResponse = {
  data: [
    {
      attributes: {
        block_timestamp: '2026-12-02T09:30:00Z',
        kind: 'sell',
        volume_in_usd: '1250.5',
        price_to_in_usd: '0.00041',
        tx_hash: 'SyNtHeTiCtXsEll1',
      },
    },
    {
      attributes: {
        block_timestamp: '2026-12-02T09:35:00Z',
        kind: 'buy',
        volume_in_usd: '310.25',
        price_to_in_usd: '0.000415',
        tx_hash: 'SyNtHeTiCtXbUy1',
      },
    },
  ],
};

const liquidityEventsResponse: OnchainPoolLiquidityEventsResponse = {
  data: [
    {
      attributes: {
        block_timestamp: '2026-12-01T18:00:00Z',
        kind: 'remove',
        amount_usd: '25000',
        tx_hash: 'SyNtHeTiCtXrEmOvE1',
      },
      relationships: { pool: { data: { id: `solana_${SYNTHETIC_POOL_A}`, type: 'pool' } } },
    },
  ],
};

const coinDataResponse: CoinDataResponse = {
  id: 'holotype-synthetic-token',
  symbol: 'holo',
  name: 'Holotype Synthetic Token',
  description: { en: 'A synthetic token used only to exercise the normaliser.' },
  links: {
    homepage: ['https://example.invalid/holo', ''],
    twitter_screen_name: 'holo_synthetic',
    telegram_channel_identifier: 'holo_synthetic',
    chat_url: ['https://discord.invalid/holo'],
  },
  image: { large: 'https://example.invalid/holo-large.png' },
  market_data: {
    current_price: { usd: 0.00041235 },
    market_cap: { usd: 198000.25 },
    fully_diluted_valuation: { usd: 412350.5 },
    total_volume: { usd: 88123.75 },
    price_change_percentage_24h: -12.5,
  },
};

/**
 * A complete, all-succeeded bundle of hand-written responses.
 *
 * Pass `overrides` to replace individual endpoint results — that is how the tests build the
 * partial-failure cases without restating the other seven calls.
 */
export function makeBundle(overrides: Partial<TokenBundle> = {}): TokenBundle {
  return {
    tokenData: okResult(
      'onchain.token_data',
      '/onchain/networks/solana/tokens/MINT',
      tokenDataResponse,
    ),
    tokenInfo: okResult(
      'onchain.token_info',
      '/onchain/networks/solana/tokens/MINT/info',
      tokenInfoResponse,
    ),
    topPools: okResult(
      'onchain.top_pools',
      '/onchain/networks/solana/tokens/MINT/pools',
      topPoolsResponse,
    ),
    topHolders: okResult(
      'onchain.top_holders',
      '/onchain/networks/solana/tokens/MINT/top_holders',
      topHoldersResponse,
    ),
    holdersChart: okResult(
      'onchain.holders_chart',
      '/onchain/networks/solana/tokens/MINT/holders_chart',
      holdersChartResponse,
    ),
    trades: okResult(
      'onchain.trades',
      '/onchain/networks/solana/tokens/MINT/trades',
      tradesResponse,
    ),
    liquidityEvents: okResult(
      'onchain.liquidity_events',
      '/onchain/networks/solana/pools/POOL/liquidity_events',
      liquidityEventsResponse,
    ),
    coinData: okResult('coin_data', '/coins/holotype-synthetic-token', coinDataResponse),
    ...overrides,
  };
}

/** Hand-written mint-account facts, with revoked authorities by default. */
export function makeChainFacts(overrides: Partial<ChainFacts> = {}): ChainFacts {
  return {
    programId: 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',
    mintAuthority: null,
    freezeAuthority: null,
    supplyRaw: '1000000000000000',
    decimals: 6,
    isInitialized: true,
    slot: 331000000,
    ...overrides,
  };
}

/** A successful mint read. */
export function makeMintRead(overrides: Partial<MintReadResult> = {}): MintReadResult {
  return {
    ok: true,
    facts: makeChainFacts(),
    error: null,
    fetchedAt: SYNTHETIC_CAPTURED_AT,
    durationMs: 61,
    ...overrides,
  };
}

/** A failed mint read: no facts, a reason, and nothing defaulted. */
export function makeFailedMintRead(error = 'rpc timeout after 5000 ms'): MintReadResult {
  return {
    ok: false,
    facts: null,
    error,
    fetchedAt: SYNTHETIC_CAPTURED_AT,
    durationMs: 5000,
  };
}

function okSource(key: string, endpoint: string): SourceCall {
  return {
    key,
    endpoint,
    status: 'ok',
    httpStatus: 200,
    error: null,
    fetchedAt: SYNTHETIC_CAPTURED_AT,
    durationMs: 120,
  };
}

/**
 * A complete record that trips no caveat rule.
 *
 * Tests start from this and change one thing, so each assertion is about the one thing changed.
 */
export function makeRecord(): TokenRecord {
  return {
    schema: 'holotype.record.v1',
    recordId: SYNTHETIC_RECORD_ID,
    capturedAt: SYNTHETIC_CAPTURED_AT,
    capture: {
      dataSource: 'fixture',
      durationMs: 1870,
      sources: [
        okSource('onchain.token_data', '/onchain/networks/solana/tokens/MINT'),
        okSource('onchain.top_holders', '/onchain/networks/solana/tokens/MINT/top_holders'),
        okSource('solana.mint_account', `getAccountInfo(${SYNTHETIC_MINT})`),
      ],
    },
    identity: {
      mint: SYNTHETIC_MINT,
      network: 'solana',
      name: 'Holotype Synthetic Token',
      symbol: 'HOLO',
      decimals: 6,
      coingeckoId: 'holotype-synthetic-token',
      imageUrl: 'https://example.invalid/holo.png',
      description: 'A synthetic token used only to exercise the record modules.',
      websites: ['https://example.invalid/holo'],
      socials: { twitter: 'holo_synthetic', telegram: 'holo_synthetic', discord: null },
    },
    market: {
      priceUsd: 0.00041235,
      priceChange24hPct: -12.5,
      fdvUsd: 412350.5,
      marketCapUsd: 198000.25,
      totalReserveUsd: 412000,
      volume24hUsd: 88123.75,
    },
    pools: [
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
    ],
    holders: {
      holderCount: 1204,
      holderCountHistory: [
        { at: '2026-12-01T00:00:00.000Z', count: 1150 },
        { at: '2026-12-02T00:00:00.000Z', count: 1204 },
      ],
      topHolders: [
        {
          rank: 1,
          address: SYNTHETIC_HOLDER_1,
          label: 'liquidity pool',
          amount: '180000000',
          sharePct: 18,
        },
        { rank: 2, address: SYNTHETIC_HOLDER_2, label: null, amount: '150000000', sharePct: 15 },
        { rank: 3, address: SYNTHETIC_HOLDER_3, label: null, amount: '82000000', sharePct: 8.2 },
      ],
      topHoldersReturned: 3,
      topHoldersCapped: false,
      top10SharePct: 41.2,
    },
    trades: [
      {
        at: '2026-12-02T09:35:00.000Z',
        kind: 'buy',
        amountUsd: 310.25,
        priceUsd: 0.000415,
        txHash: 'SyNtHeTiCtXbUy1',
      },
    ],
    liquidityEvents: [
      {
        at: '2026-12-01T18:00:00.000Z',
        kind: 'remove',
        amountUsd: 25000,
        poolAddress: SYNTHETIC_POOL_A,
        txHash: 'SyNtHeTiCtXrEmOvE1',
      },
    ],
    quality: {
      gtScore: 41.5,
      gtScoreDetails: { creation: 12.5, info: 70, pool: 60, transaction: 30 },
      poolCount: 2,
    },
    chain: makeChainFacts(),
    caveats: [],
    attribution: {
      provider: 'CoinGecko',
      url: 'https://www.coingecko.com',
      note: 'Data provided by CoinGecko',
    },
  };
}

/** Wrap a record as it would be stored: real hash, real byte count, no anchor. */
export function makeStored(record: TokenRecord): StoredRecord {
  const { hash, canonicalBytes } = canonicalizeRecord(record);
  return { record, hash, hashAlgorithm: 'sha256', canonicalBytes, anchor: null };
}

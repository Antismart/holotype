/**
 * A `TokenSource` that answers from checked-in synthetic fixtures instead of the network.
 *
 * It exists so the demo, the diff and the test suite have a token that behaves the way this
 * product is meant to document: liquidity that collapses, a largest holder that leaves, a holder
 * count that falls. No live token can be relied on to do that on cue, and replaying a real
 * capture would mean shipping someone else's market data as ours.
 *
 * The data is invented. See `fixtures/README.md`: the token does not exist, the numbers were
 * chosen by hand, and nothing here may be presented as a real capture. The mint is valid base58
 * of 32 bytes so address validation and the record page behave normally, and it reads
 * `HoLotypeSpecimenToken…` so that nobody can mistake it for a real one.
 *
 * Fixtures are loaded as static JSON imports rather than read from disk at run time. That keeps
 * the source usable from a bundled server build, where `src/` is no longer on the filesystem,
 * and it means a malformed fixture fails at typecheck instead of in production. The cost is that
 * a new variant needs a line in `FIXTURE_FILES` below.
 */

import {
  buildEndpoint,
  getEndpoint,
  SKIPPED_ENDPOINT_PATHS,
  type EndpointContext,
  type EndpointKey,
  type EndpointSpec,
} from './endpoints';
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
  TokenSource,
} from './types';

import day02Meta from './fixtures/day-02/meta.json';
import day02TokenData from './fixtures/day-02/token-data.json';
import day02TokenInfo from './fixtures/day-02/token-info.json';
import day02TopPools from './fixtures/day-02/top-pools.json';
import day02TopHolders from './fixtures/day-02/top-holders.json';
import day02HoldersChart from './fixtures/day-02/holders-chart.json';
import day02Trades from './fixtures/day-02/trades.json';
import day02LiquidityEvents from './fixtures/day-02/liquidity-events.json';

import day11Meta from './fixtures/day-11/meta.json';
import day11TokenData from './fixtures/day-11/token-data.json';
import day11TokenInfo from './fixtures/day-11/token-info.json';
import day11TopPools from './fixtures/day-11/top-pools.json';
import day11TopHolders from './fixtures/day-11/top-holders.json';
import day11HoldersChart from './fixtures/day-11/holders-chart.json';
import day11Trades from './fixtures/day-11/trades.json';
import day11LiquidityEvents from './fixtures/day-11/liquidity-events.json';

/** The variants that exist, earliest capture first. */
export const FIXTURE_VARIANTS = ['day-02', 'day-11'] as const;

/** One of {@link FIXTURE_VARIANTS}. */
export type FixtureVariant = (typeof FIXTURE_VARIANTS)[number];

/** Variant served when none is asked for: the earlier of the pair. */
export const DEFAULT_FIXTURE_VARIANT: FixtureVariant = 'day-02';

/** On-chain network the fixtures are written for, so endpoint strings match the live ones. */
const FIXTURE_NETWORK = 'solana';

/**
 * Fixture bookkeeping that is not part of any API response.
 *
 * `invariants` restates, in one place, the relationships the response files are meant to satisfy —
 * pool reserves summing to the reported total, holder shares derived from amounts and supply, and
 * so on. The tests assert the response files against these numbers, so a careless edit to a
 * fixture is caught rather than quietly changing what the demo claims.
 */
export interface FixtureMeta {
  variant: string;
  /** Always true. Present so a reader of the raw JSON cannot miss it. */
  synthetic: boolean;
  note: string;
  mint: string;
  name: string;
  symbol: string;
  decimals: number;
  /** Whole-token supply as a decimal string. */
  totalSupplyTokens: string;
  capturedAt: string;
  /** Always `null`: the specimen is not listed, so the listed-coin call is skipped. */
  coingeckoId: string | null;
  /** The pool the liquidity-events fixture describes. */
  topPoolAddress: string;
  /** Illustrative USD price per SOL used to keep the quote side arithmetic coherent. */
  referenceSolUsd: number;
  invariants: {
    priceUsd: number;
    fdvUsd: number;
    totalReserveUsd: number;
    totalVolume24hUsd: number;
    poolReserveUsd: Record<string, number>;
    poolBaseTokens: Record<string, string>;
    holderCount: number;
    topHolderCount: number;
    top10SharePct: number;
    topHolderSharePctSum: number;
    largestHolderAddress: string;
  };
  /** Plausible per-call durations, fixed so a fixture capture is byte-reproducible. */
  durationsMs: Record<string, number>;
}

/** The seven response files of one variant, plus its metadata. */
export interface FixtureVariantFiles {
  meta: FixtureMeta;
  tokenData: OnchainTokenDataResponse;
  tokenInfo: OnchainTokenInfoResponse;
  topPools: OnchainTopPoolsResponse;
  topHolders: OnchainTopHoldersResponse;
  holdersChart: OnchainHoldersChartResponse;
  trades: OnchainTokenTradesResponse;
  liquidityEvents: OnchainPoolLiquidityEventsResponse;
}

const FIXTURE_FILES: Readonly<Record<FixtureVariant, FixtureVariantFiles>> = {
  'day-02': {
    meta: day02Meta,
    tokenData: day02TokenData,
    tokenInfo: day02TokenInfo,
    topPools: day02TopPools,
    topHolders: day02TopHolders,
    holdersChart: day02HoldersChart,
    trades: day02Trades,
    liquidityEvents: day02LiquidityEvents,
  },
  'day-11': {
    meta: day11Meta,
    tokenData: day11TokenData,
    tokenInfo: day11TokenInfo,
    topPools: day11TopPools,
    topHolders: day11TopHolders,
    holdersChart: day11HoldersChart,
    trades: day11Trades,
    liquidityEvents: day11LiquidityEvents,
  },
};

/**
 * Every mint the fixtures cover — one synthetic specimen, shared by both variants.
 *
 * Exported so the capture layer can decide whether a pasted mint is servable offline, without
 * reaching into the fixture files.
 */
export const FIXTURE_MINTS: readonly string[] = [day02Meta.mint];

/** True when `value` names a variant that exists. Narrows, so it can guard a lookup. */
export function isFixtureVariant(value: string): value is FixtureVariant {
  return (FIXTURE_VARIANTS as readonly string[]).includes(value);
}

/** The files of one variant. Throws on an unknown variant rather than falling back silently. */
export function getFixtureVariant(variant: string): FixtureVariantFiles {
  if (!isFixtureVariant(variant)) {
    throw new Error(
      `unknown fixture variant: ${variant} (available: ${FIXTURE_VARIANTS.join(', ')})`,
    );
  }
  return FIXTURE_FILES[variant];
}

function addMs(iso: string, ms: number): string {
  return new Date(new Date(iso).getTime() + ms).toISOString();
}

/**
 * A `TokenSource` backed by one fixture variant.
 *
 * Deterministic by construction: the same variant always produces the same bundle, down to
 * `fetchedAt` and `durationMs`, so a fixture capture hashes to the same value every run. It makes
 * no network call and never throws for a mint it does not know — an unknown mint comes back as
 * eight failed results explaining that, exactly as a dead upstream would.
 */
export class FixtureTokenSource implements TokenSource {
  readonly dataSource = 'fixture' as const;

  /** Which variant this instance serves. */
  readonly variant: FixtureVariant;

  private readonly files: FixtureVariantFiles;

  constructor(opts?: { variant?: string }) {
    const requested = opts?.variant ?? DEFAULT_FIXTURE_VARIANT;
    if (!isFixtureVariant(requested)) {
      throw new Error(
        `unknown fixture variant: ${requested} (available: ${FIXTURE_VARIANTS.join(', ')})`,
      );
    }
    this.variant = requested;
    this.files = FIXTURE_FILES[requested];
  }

  /** The variant's bookkeeping block, including the invariants the tests check. */
  get meta(): FixtureMeta {
    return this.files.meta;
  }

  /**
   * Return the fixture bundle for `mint`.
   *
   * Endpoint strings are built from the same specs the live client uses, so a fixture record's
   * `capture.sources` reads exactly like a live one's. `coinData` is always skipped: the specimen
   * has no CoinGecko id, which is the normal case for the tokens this product is about.
   */
  async fetchTokenBundle(mint: string): Promise<TokenBundle> {
    const { meta } = this.files;
    if (mint !== meta.mint) {
      const reason = `the fixture source (variant ${this.variant}) has no data for mint ${mint}`;
      return {
        tokenData: this.absent('onchain.token_data', reason),
        tokenInfo: this.absent('onchain.token_info', reason),
        topPools: this.absent('onchain.top_pools', reason),
        topHolders: this.absent('onchain.top_holders', reason),
        holdersChart: this.absent('onchain.holders_chart', reason),
        trades: this.absent('onchain.trades', reason),
        liquidityEvents: this.absent('onchain.pool_liquidity_events', reason),
        coinData: this.absent('coins.data', reason),
      };
    }

    const ctx: EndpointContext = {
      network: FIXTURE_NETWORK,
      address: meta.mint,
      poolAddress: meta.topPoolAddress,
      coingeckoId: meta.coingeckoId,
    };

    return {
      tokenData: this.served('onchain.token_data', ctx, this.files.tokenData),
      tokenInfo: this.served('onchain.token_info', ctx, this.files.tokenInfo),
      topPools: this.served('onchain.top_pools', ctx, this.files.topPools),
      topHolders: this.served('onchain.top_holders', ctx, this.files.topHolders),
      holdersChart: this.served('onchain.holders_chart', ctx, this.files.holdersChart),
      trades: this.served('onchain.trades', ctx, this.files.trades),
      liquidityEvents: this.served(
        'onchain.pool_liquidity_events',
        ctx,
        this.files.liquidityEvents,
      ),
      coinData: this.skippedCoinData(),
    };
  }

  private spec(key: EndpointKey): EndpointSpec {
    return getEndpoint(key);
  }

  private served<T>(key: EndpointKey, ctx: EndpointContext, data: T): EndpointResult<T> {
    const durationMs = this.files.meta.durationsMs[key] ?? 0;
    return {
      key,
      endpoint: buildEndpoint(this.spec(key), ctx),
      ok: true,
      data,
      httpStatus: 200,
      error: null,
      fetchedAt: addMs(this.files.meta.capturedAt, durationMs),
      durationMs,
    };
  }

  private skippedCoinData(): EndpointResult<CoinDataResponse> {
    return {
      key: 'coins.data',
      endpoint: SKIPPED_ENDPOINT_PATHS['coins.data'] ?? 'coins.data',
      ok: false,
      data: null,
      httpStatus: null,
      error: 'skipped: the specimen token has no CoinGecko id, so there is no listed coin to read',
      fetchedAt: this.files.meta.capturedAt,
      durationMs: 0,
      skipped: true,
    };
  }

  private absent<T>(key: EndpointKey, reason: string): EndpointResult<T> {
    return {
      key,
      endpoint: SKIPPED_ENDPOINT_PATHS[key] ?? key,
      ok: false,
      data: null,
      httpStatus: null,
      error: reason,
      fetchedAt: this.files.meta.capturedAt,
      durationMs: 0,
      skipped: true,
    };
  }
}

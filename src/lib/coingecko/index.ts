/**
 * Public surface of the CoinGecko module.
 *
 * Everything else in the project goes through `createTokenSource`: it is the only place that
 * decides whether a capture talks to the API or to the checked-in fixtures, so no caller has to
 * know which, and no caller has to hold an API key to find out.
 */

export {
  API_KEY_HEADER,
  CoinGeckoClient,
  createGate,
  DEFAULT_BACKOFF_BASE_MS,
  DEFAULT_BACKOFF_CAP_MS,
  DEFAULT_BASE_URL,
  DEFAULT_CONCURRENCY,
  DEFAULT_NETWORK,
  isRetryableStatus,
  readCoingeckoId,
  readTopPoolAddress,
  REDACTED,
  redactSecrets,
  type CoinGeckoClientOptions,
  type SleepFn,
} from './client';

export {
  buildEndpoint,
  ENDPOINT_KEYS,
  ENDPOINTS,
  getEndpoint,
  HOLDERS_CHART_DAYS,
  MissingEndpointInputError,
  SKIPPED_ENDPOINT_PATHS,
  TOP_HOLDERS_LIMIT,
  TRADES_LIMIT,
  type EndpointContext,
  type EndpointKey,
  type EndpointSpec,
  type PlanTier,
} from './endpoints';

export {
  DEFAULT_FIXTURE_VARIANT,
  FIXTURE_MINTS,
  FIXTURE_VARIANTS,
  FixtureTokenSource,
  getFixtureVariant,
  isFixtureVariant,
  type FixtureMeta,
  type FixtureVariant,
  type FixtureVariantFiles,
} from './fixture-source';

export type {
  CoinDataResponse,
  CoinMarketData,
  EndpointResult,
  IncludedResource,
  OnchainHolderDistribution,
  OnchainHoldersChartResponse,
  OnchainLiquidityEventAttributes,
  OnchainPoolAttributes,
  OnchainPoolLiquidityEventsResponse,
  OnchainPoolResource,
  OnchainTokenAttributes,
  OnchainTokenDataResponse,
  OnchainTokenInfoAttributes,
  OnchainTokenInfoResponse,
  OnchainTokenTradesResponse,
  OnchainTopHolderEntry,
  OnchainTopHoldersResponse,
  OnchainTopPoolsResponse,
  OnchainTradeAttributes,
  RelationshipRef,
  ResourceIdentifier,
  TokenBundle,
  TokenSource,
} from './types';

import { CoinGeckoClient } from './client';
import { FixtureTokenSource } from './fixture-source';
import type { TokenSource } from './types';

/** What `createTokenSource` needs to decide where a capture's data comes from. */
export interface TokenSourceConfig {
  dataSource: 'live' | 'fixture';
  /** Required for `live`; ignored for `fixture`. Sent as a header, never as a query parameter. */
  apiKey?: string;
  /** Override the API base, e.g. to point a test at a local server. */
  baseUrl?: string;
  /** Override the header the key is sent in. Defaults to `x-cg-pro-api-key`. */
  apiKeyHeader?: string;
  /** Which fixture variant to serve. Ignored for `live`. Defaults to the earlier capture. */
  variant?: string;
}

/**
 * Build the `TokenSource` for a capture.
 *
 * `fixture` needs nothing and reaches no network. `live` requires an API key and throws without
 * one — deliberately loudly, because the alternative is a capture that silently serves synthetic
 * data under a `live` label, and the whole product rests on that label being true.
 */
export function createTokenSource(config: TokenSourceConfig): TokenSource {
  if (config.dataSource === 'fixture') {
    return new FixtureTokenSource(config.variant ? { variant: config.variant } : undefined);
  }
  if (!config.apiKey) {
    throw new Error(
      'createTokenSource({ dataSource: "live" }) requires an apiKey; set COINGECKO_API_KEY or use dataSource "fixture"',
    );
  }
  return new CoinGeckoClient({
    apiKey: config.apiKey,
    ...(config.baseUrl ? { baseUrl: config.baseUrl } : {}),
    ...(config.apiKeyHeader ? { apiKeyHeader: config.apiKeyHeader } : {}),
  });
}

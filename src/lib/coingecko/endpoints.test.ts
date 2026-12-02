import { describe, expect, it } from 'vitest';

import {
  buildEndpoint,
  ENDPOINT_KEYS,
  ENDPOINTS,
  getEndpoint,
  MissingEndpointInputError,
  SKIPPED_ENDPOINT_PATHS,
  TOP_HOLDERS_LIMIT,
  type EndpointContext,
  type EndpointKey,
} from './endpoints';
import type { TokenBundle } from './types';

const MINT = 'HoLotypeSpecimenTokencMefPcy3UGJCvqexAAG8zNw';
const POOL = 'HoLoPooLAaaQtAqFFahPaNqAjdJTpC1ttky8DKi4DJd7';

const base: EndpointContext = { network: 'solana', address: MINT };
const full: EndpointContext = { ...base, poolAddress: POOL, coingeckoId: 'specimen-coin' };

describe('the endpoint table', () => {
  it('declares exactly the eight calls a record is built from', () => {
    expect(ENDPOINTS).toHaveLength(8);
    expect(ENDPOINT_KEYS).toEqual([
      'onchain.token_data',
      'onchain.token_info',
      'onchain.top_pools',
      'onchain.top_holders',
      'onchain.holders_chart',
      'onchain.trades',
      'onchain.pool_liquidity_events',
      'coins.data',
    ]);
  });

  it('uses each key and each bundle field exactly once', () => {
    expect(new Set(ENDPOINT_KEYS).size).toBe(ENDPOINTS.length);
    const fields = ENDPOINTS.map((spec) => spec.field);
    expect(new Set(fields).size).toBe(ENDPOINTS.length);

    const expected: Array<keyof TokenBundle> = [
      'tokenData',
      'tokenInfo',
      'topPools',
      'topHolders',
      'holdersChart',
      'trades',
      'liquidityEvents',
      'coinData',
    ];
    expect([...fields].sort()).toEqual([...expected].sort());
  });

  it('marks only the two dependent calls conditional, with the call they depend on', () => {
    const conditional = ENDPOINTS.filter((spec) => spec.conditional);
    expect(conditional.map((spec) => spec.key)).toEqual([
      'onchain.pool_liquidity_events',
      'coins.data',
    ]);
    expect(getEndpoint('onchain.pool_liquidity_events').dependsOn).toBe('onchain.top_pools');
    expect(getEndpoint('coins.data').dependsOn).toBe('onchain.token_data');

    for (const spec of ENDPOINTS.filter((candidate) => !candidate.conditional)) {
      expect(spec.dependsOn).toBeNull();
    }
  });

  it('annotates every call with a known plan tier', () => {
    for (const spec of ENDPOINTS) {
      expect(['analyst', 'lite', 'pro', 'enterprise']).toContain(spec.planTier);
      expect(spec.describe.length).toBeGreaterThan(0);
    }
  });

  it('gives every conditional call a skipped-endpoint template', () => {
    for (const spec of ENDPOINTS.filter((candidate) => candidate.conditional)) {
      expect(SKIPPED_ENDPOINT_PATHS[spec.key]).toMatch(/\{/);
    }
  });

  it('throws for an unknown key instead of returning undefined', () => {
    expect(() => getEndpoint('onchain.nope' as EndpointKey)).toThrow(/unknown endpoint key/);
  });
});

describe('buildEndpoint', () => {
  it('builds the unconditional paths from the mint alone', () => {
    expect(buildEndpoint(getEndpoint('onchain.token_data'), base)).toBe(
      `/onchain/networks/solana/tokens/${MINT}?include=top_pools`,
    );
    expect(buildEndpoint(getEndpoint('onchain.token_info'), base)).toBe(
      `/onchain/networks/solana/tokens/${MINT}/info`,
    );
    expect(buildEndpoint(getEndpoint('onchain.top_holders'), base)).toBe(
      `/onchain/networks/solana/tokens/${MINT}/top_holders?holders=${TOP_HOLDERS_LIMIT}`,
    );
  });

  it('puts the pool address in the liquidity-events path', () => {
    expect(buildEndpoint(getEndpoint('onchain.pool_liquidity_events'), full)).toBe(
      `/onchain/networks/solana/pools/${POOL}/liquidity_events`,
    );
  });

  it('sorts query parameters so the recorded string is stable', () => {
    const endpoint = buildEndpoint(getEndpoint('coins.data'), full);
    expect(endpoint).toBe(
      '/coins/specimen-coin?community_data=false&developer_data=false&localization=false' +
        '&market_data=true&sparkline=false&tickers=false',
    );
    const names = endpoint
      .slice(endpoint.indexOf('?') + 1)
      .split('&')
      .map((pair) => pair.split('=')[0] ?? '');
    expect(names).toEqual([...names].sort());
  });

  it('percent-encodes query values', () => {
    const endpoint = buildEndpoint(
      {
        ...getEndpoint('onchain.trades'),
        query: () => ({ 'a key': 'a value/&' }),
      },
      base,
    );
    expect(endpoint).toContain('a%20key=a%20value%2F%26');
  });

  it('never puts an api key parameter in a path it builds', () => {
    for (const spec of ENDPOINTS) {
      const endpoint = buildEndpoint(spec, full);
      expect(endpoint.toLowerCase()).not.toContain('api_key');
      expect(endpoint.toLowerCase()).not.toContain('x_cg');
    }
  });

  it('refuses to build a dependent path without its input', () => {
    expect(() => buildEndpoint(getEndpoint('onchain.pool_liquidity_events'), base)).toThrow(
      MissingEndpointInputError,
    );
    expect(() => buildEndpoint(getEndpoint('coins.data'), base)).toThrow(
      /needs a CoinGecko coin id/,
    );
  });
});

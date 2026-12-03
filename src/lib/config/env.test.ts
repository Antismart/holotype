import { describe, expect, it } from 'vitest';

import { ConfigError, loadConfig } from './env';

describe('loadConfig', () => {
  it('runs with an empty environment: fixtures, file store, no anchoring', () => {
    const config = loadConfig({});
    expect(config.dataSource).toBe('fixture');
    expect(config.store).toBe('file');
    expect(config.anchor.mode).toBe('none');
    expect(config.anchor.cluster).toBe('devnet');
    expect(config.coingecko.apiKey).toBeNull();
  });

  it('refuses live data without an API key', () => {
    expect(() => loadConfig({ HOLOTYPE_DATA_SOURCE: 'live' })).toThrow(ConfigError);
  });

  it('accepts live data with a key', () => {
    const config = loadConfig({
      HOLOTYPE_DATA_SOURCE: 'live',
      COINGECKO_API_KEY: 'CG-test-key',
    });
    expect(config.dataSource).toBe('live');
    expect(config.coingecko.apiKey).toBe('CG-test-key');
  });

  it('refuses postgres without a DSN, and memo anchoring without a signing key', () => {
    expect(() => loadConfig({ HOLOTYPE_STORE: 'postgres' })).toThrow(ConfigError);
    expect(() => loadConfig({ HOLOTYPE_ANCHOR_MODE: 'memo' })).toThrow(ConfigError);
  });

  it('rejects an unknown value rather than silently falling back', () => {
    expect(() => loadConfig({ HOLOTYPE_STORE: 'sqlite' })).toThrow(/must be one of/);
  });

  it('derives the RPC URL from the cluster and trims the public base URL', () => {
    const config = loadConfig({
      SOLANA_CLUSTER: 'mainnet-beta',
      NEXT_PUBLIC_BASE_URL: 'https://holotype.example///',
    });
    expect(config.anchor.rpcUrl).toBe('https://api.mainnet-beta.solana.com');
    expect(config.baseUrl).toBe('https://holotype.example');
  });

  it('prefers an explicit RPC URL over the cluster default', () => {
    const config = loadConfig({
      SOLANA_CLUSTER: 'devnet',
      SOLANA_RPC_URL: 'https://rpc.example/devnet',
    });
    expect(config.anchor.rpcUrl).toBe('https://rpc.example/devnet');
  });

  it('reads the environment when called, not when the module was loaded', () => {
    // Regression guard. Next.js's production bundler inlines `process.env` references in server
    // code at build time, which froze a built image to its build machine's settings. If someone
    // simplifies loadConfig back to a direct `process.env` default, this test is what should fail
    // rather than a deployed build quietly serving fixtures under a live label.
    const previous = process.env.HOLOTYPE_FIXTURE_VARIANT;
    try {
      process.env.HOLOTYPE_FIXTURE_VARIANT = 'day-02';
      expect(loadConfig().fixtureVariant).toBe('day-02');
      process.env.HOLOTYPE_FIXTURE_VARIANT = 'day-11';
      expect(loadConfig().fixtureVariant).toBe('day-11');
      delete process.env.HOLOTYPE_FIXTURE_VARIANT;
      expect(loadConfig().fixtureVariant).toBeNull();
    } finally {
      if (previous === undefined) delete process.env.HOLOTYPE_FIXTURE_VARIANT;
      else process.env.HOLOTYPE_FIXTURE_VARIANT = previous;
    }
  });

  it('treats whitespace-only values as unset', () => {
    const config = loadConfig({
      COINGECKO_API_KEY: '   ',
      HOLOTYPE_DATA_SOURCE: '  ',
    });
    expect(config.coingecko.apiKey).toBeNull();
    expect(config.dataSource).toBe('fixture');
  });
});

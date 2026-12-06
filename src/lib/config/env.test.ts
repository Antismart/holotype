import { describe, expect, it } from 'vitest';

import { ConfigError, loadConfig } from './env';

describe('loadConfig', () => {
  it('defaults to live data, so synthetic data is never served by accident', () => {
    // The default must not be `fixture`. A record asserts something about a real token, so
    // serving the synthetic specimen has to be a choice someone made, not what they get by
    // configuring nothing.
    const config = loadConfig({ COINGECKO_API_KEY: 'CG-test-key' });
    expect(config.dataSource).toBe('live');
    expect(config.store).toBe('file');
    expect(config.anchor.mode).toBe('none');
    expect(config.anchor.cluster).toBe('devnet');
  });

  it('refuses to start with no API key rather than quietly falling back to fixtures', () => {
    expect(() => loadConfig({})).toThrow(ConfigError);
    expect(() => loadConfig({ HOLOTYPE_DATA_SOURCE: 'live' })).toThrow(ConfigError);
  });

  it('names both remedies when the key is missing', () => {
    // Someone reviewing this project without a CoinGecko key has to be told how to proceed,
    // and told what the fixture source is before they use it.
    expect(() => loadConfig({})).toThrow(/COINGECKO_API_KEY=<your key> in \.env\.local/);
    expect(() => loadConfig({})).toThrow(/HOLOTYPE_DATA_SOURCE=fixture/);
    expect(() => loadConfig({})).toThrow(/never be presented as real market data/);
  });

  it('serves fixtures with no key only when asked explicitly', () => {
    const config = loadConfig({ HOLOTYPE_DATA_SOURCE: 'fixture' });
    expect(config.dataSource).toBe('fixture');
    expect(config.coingecko.apiKey).toBeNull();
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
    const key = { COINGECKO_API_KEY: 'CG-test-key' };
    expect(() => loadConfig({ ...key, HOLOTYPE_STORE: 'postgres' })).toThrow(ConfigError);
    expect(() => loadConfig({ ...key, HOLOTYPE_ANCHOR_MODE: 'memo' })).toThrow(ConfigError);
  });

  it('rejects an unknown value rather than silently falling back', () => {
    expect(() =>
      loadConfig({ COINGECKO_API_KEY: 'CG-test-key', HOLOTYPE_STORE: 'sqlite' }),
    ).toThrow(/must be one of/);
  });

  it('derives the RPC URL from the cluster and trims the public base URL', () => {
    const config = loadConfig({
      COINGECKO_API_KEY: 'CG-test-key',
      SOLANA_CLUSTER: 'mainnet-beta',
      NEXT_PUBLIC_BASE_URL: 'https://holotype.example///',
    });
    expect(config.anchor.rpcUrl).toBe('https://api.mainnet-beta.solana.com');
    expect(config.baseUrl).toBe('https://holotype.example');
  });

  it('reads mint accounts from mainnet even when anchoring on devnet', () => {
    // The bug this pins: one shared RPC URL sent the mint read to the anchoring cluster, so a
    // mainnet token looked like it had no account and every chain fact came back null.
    const config = loadConfig({
      COINGECKO_API_KEY: 'CG-test-key',
      SOLANA_CLUSTER: 'devnet',
    });
    expect(config.anchor.rpcUrl).toBe('https://api.devnet.solana.com');
    expect(config.solanaReadRpcUrl).toBe('https://api.mainnet-beta.solana.com');
    expect(config.solanaReadRpcUrl).not.toBe(config.anchor.rpcUrl);
  });

  it('lets the read RPC be overridden on its own', () => {
    const config = loadConfig({
      COINGECKO_API_KEY: 'CG-test-key',
      SOLANA_CLUSTER: 'devnet',
      SOLANA_READ_RPC_URL: 'https://rpc.example/mainnet',
    });
    expect(config.solanaReadRpcUrl).toBe('https://rpc.example/mainnet');
    expect(config.anchor.rpcUrl).toBe('https://api.devnet.solana.com');
  });

  it('prefers an explicit RPC URL over the cluster default', () => {
    const config = loadConfig({
      COINGECKO_API_KEY: 'CG-test-key',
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
    const previousSource = process.env.HOLOTYPE_DATA_SOURCE;
    try {
      process.env.HOLOTYPE_DATA_SOURCE = 'fixture';
      process.env.HOLOTYPE_FIXTURE_VARIANT = 'day-02';
      expect(loadConfig().fixtureVariant).toBe('day-02');
      process.env.HOLOTYPE_FIXTURE_VARIANT = 'day-11';
      expect(loadConfig().fixtureVariant).toBe('day-11');
      delete process.env.HOLOTYPE_FIXTURE_VARIANT;
      expect(loadConfig().fixtureVariant).toBeNull();
    } finally {
      if (previous === undefined) delete process.env.HOLOTYPE_FIXTURE_VARIANT;
      else process.env.HOLOTYPE_FIXTURE_VARIANT = previous;
      if (previousSource === undefined) delete process.env.HOLOTYPE_DATA_SOURCE;
      else process.env.HOLOTYPE_DATA_SOURCE = previousSource;
    }
  });

  it('treats whitespace-only values as unset', () => {
    expect(() => loadConfig({ COINGECKO_API_KEY: '   ', HOLOTYPE_DATA_SOURCE: '  ' })).toThrow(
      ConfigError,
    );
    const config = loadConfig({ COINGECKO_API_KEY: '  ', HOLOTYPE_DATA_SOURCE: 'fixture' });
    expect(config.coingecko.apiKey).toBeNull();
  });
});

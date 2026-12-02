import { describe, expect, it } from 'vitest';

import { CoinGeckoClient } from './client';
import { FixtureTokenSource } from './fixture-source';
import { createTokenSource } from './index';

describe('createTokenSource', () => {
  it('builds a fixture source with no key and no network', () => {
    const source = createTokenSource({ dataSource: 'fixture' });
    expect(source).toBeInstanceOf(FixtureTokenSource);
    expect(source.dataSource).toBe('fixture');
  });

  it('passes a requested fixture variant through', () => {
    const source = createTokenSource({ dataSource: 'fixture', variant: 'day-11' });
    expect(source).toBeInstanceOf(FixtureTokenSource);
    expect((source as FixtureTokenSource).variant).toBe('day-11');
  });

  it('ignores an api key for a fixture source', () => {
    const source = createTokenSource({ dataSource: 'fixture', apiKey: 'CG-unused' });
    expect(source.dataSource).toBe('fixture');
  });

  it('builds a live client when given a key', () => {
    const source = createTokenSource({ dataSource: 'live', apiKey: 'CG-testkey' });
    expect(source).toBeInstanceOf(CoinGeckoClient);
    expect(source.dataSource).toBe('live');
  });

  it('refuses to build a live client without a key, rather than quietly serving fixtures', () => {
    expect(() => createTokenSource({ dataSource: 'live' })).toThrow(/requires an apiKey/);
    expect(() => createTokenSource({ dataSource: 'live', apiKey: '' })).toThrow(
      /requires an apiKey/,
    );
  });

  it('accepts a base url override for a live client', () => {
    const source = createTokenSource({
      dataSource: 'live',
      apiKey: 'CG-testkey',
      baseUrl: 'http://127.0.0.1:9999/api/v3',
    });
    expect(source.dataSource).toBe('live');
  });
});

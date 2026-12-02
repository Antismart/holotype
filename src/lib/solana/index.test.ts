import { describe, expect, it } from 'vitest';

import { MemoAnchorer, NoopAnchorer } from './anchor';
import { createAnchorer, createMintReader } from './index';
import { createConnectionMintRpc } from './mint-reader';
import { createConnectionTxFetcher } from './verify';
import { FixtureMintReader, RpcMintReader } from './mint-reader';

describe('createMintReader', () => {
  it('builds a fixture reader for fixture data', () => {
    expect(createMintReader({ dataSource: 'fixture' })).toBeInstanceOf(FixtureMintReader);
  });

  it('builds an RPC reader when live with an rpcUrl', () => {
    const reader = createMintReader({ dataSource: 'live', rpcUrl: 'http://example.invalid' });
    expect(reader).toBeInstanceOf(RpcMintReader);
  });

  it('refuses to go live without an rpcUrl', () => {
    expect(() => createMintReader({ dataSource: 'live' })).toThrow(/rpcUrl/);
    expect(() => createMintReader({ dataSource: 'live', rpcUrl: '  ' })).toThrow(/rpcUrl/);
  });

  it('passes the variant through to the fixture reader', async () => {
    const reader = createMintReader({ dataSource: 'fixture', variant: 'day-11' });
    const result = await reader.readMint('EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v');
    expect(result.facts?.mintAuthority).toBeNull();
  });
});

describe('createAnchorer', () => {
  it('builds a no-op anchorer for mode none, ignoring missing credentials', () => {
    const anchorer = createAnchorer({ mode: 'none', cluster: 'devnet' });
    expect(anchorer).toBeInstanceOf(NoopAnchorer);
    expect(anchorer.mode).toBe('none');
  });

  it('builds a memo anchorer when given an rpcUrl and a key', () => {
    const anchorer = createAnchorer({
      mode: 'memo',
      cluster: 'devnet',
      rpcUrl: 'http://example.invalid',
      secretKeyBase58:
        '6sWzYkfjgMzEyjxmZdkyfV94EpFMgwbDbK3UUf9kaKdEmLSBCTJ7TK7mmsMYkV4DEuAksnmf9WycdqPCg7oKaZf',
    });
    expect(anchorer).toBeInstanceOf(MemoAnchorer);
    expect(anchorer.mode).toBe('memo');
  });

  it('refuses memo mode without an rpcUrl or without a key', () => {
    expect(() => createAnchorer({ mode: 'memo', cluster: 'devnet', secretKeyBase58: 'k' })).toThrow(
      /rpcUrl/,
    );
    expect(() =>
      createAnchorer({ mode: 'memo', cluster: 'devnet', rpcUrl: 'http://example.invalid' }),
    ).toThrow(/secretKeyBase58/);
  });
});

describe('SDK-backed adapters', () => {
  it('builds a mint RPC and a transaction fetcher without reaching the network', () => {
    expect(typeof createConnectionMintRpc('http://example.invalid').getMintAccount).toBe(
      'function',
    );
    expect(typeof createConnectionTxFetcher('http://example.invalid').fetchTransaction).toBe(
      'function',
    );
  });

  it('reports an unusable signing key as an anchor error, with no transaction attempted', async () => {
    // The real transport, so the key handling in @solana/web3.js is exercised; it fails before
    // any request is made, which is why this stays a unit test.
    const anchor = await new MemoAnchorer({
      rpcUrl: 'http://example.invalid',
      cluster: 'devnet',
      secretKeyBase58: 'abc',
    }).anchor('9f2c4e1b7d3a58600f1e2d3c4b5a69788796a5b4c3d2e1f00112233445566778');
    expect(anchor.signature).toBeNull();
    expect(anchor.error).toContain('3 bytes');
  });

  it('reports a non-base58 signing key as an anchor error', async () => {
    const anchor = await new MemoAnchorer({
      rpcUrl: 'http://example.invalid',
      cluster: 'devnet',
      secretKeyBase58: 'not base58 at all!',
    }).anchor('9f2c4e1b7d3a58600f1e2d3c4b5a69788796a5b4c3d2e1f00112233445566778');
    expect(anchor.error).toContain('Invalid Solana address');
    expect(anchor.explorerUrl).toBeNull();
  });
});

import { describe, expect, it } from 'vitest';

import { explorerAddressUrl, explorerTxUrl } from './explorer';

const SIGNATURE =
  '5VERv8NMvzbJMEkV8xnrLkEaWRtSz9CosKDYjCJjBRnbJLgp8uirBgmQpjKhoR4tjF3ZpRzrFmBV6UjKdiSZkQUW';
const ADDRESS = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';

describe('explorerTxUrl', () => {
  it('leaves mainnet without a cluster parameter', () => {
    expect(explorerTxUrl(SIGNATURE, 'mainnet-beta')).toBe(
      `https://explorer.solana.com/tx/${SIGNATURE}`,
    );
  });

  it('names the cluster for devnet and testnet', () => {
    expect(explorerTxUrl(SIGNATURE, 'devnet')).toBe(
      `https://explorer.solana.com/tx/${SIGNATURE}?cluster=devnet`,
    );
    expect(explorerTxUrl(SIGNATURE, 'testnet')).toBe(
      `https://explorer.solana.com/tx/${SIGNATURE}?cluster=testnet`,
    );
  });

  it('points localnet at the default local validator', () => {
    expect(explorerTxUrl(SIGNATURE, 'localnet')).toBe(
      `https://explorer.solana.com/tx/${SIGNATURE}?cluster=custom&customUrl=${encodeURIComponent('http://localhost:8899')}`,
    );
  });

  it('escapes a signature that is not URL-safe', () => {
    expect(explorerTxUrl('a/b c', 'mainnet-beta')).toBe('https://explorer.solana.com/tx/a%2Fb%20c');
  });
});

describe('explorerAddressUrl', () => {
  it('builds an address link per cluster', () => {
    expect(explorerAddressUrl(ADDRESS, 'mainnet-beta')).toBe(
      `https://explorer.solana.com/address/${ADDRESS}`,
    );
    expect(explorerAddressUrl(ADDRESS, 'devnet')).toBe(
      `https://explorer.solana.com/address/${ADDRESS}?cluster=devnet`,
    );
  });
});

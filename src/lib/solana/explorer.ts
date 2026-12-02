/**
 * Links to the Solana block explorer.
 *
 * These are read-only links so a reader can check an anchor themselves. They are never trading
 * links, and no explorer is treated as authoritative: the chain is.
 */

import type { SolanaCluster } from '@/lib/record/types';

const EXPLORER_BASE = 'https://explorer.solana.com';

/** The default local validator RPC endpoint, used to point the explorer at `localnet`. */
const LOCALNET_RPC_URL = 'http://localhost:8899';

/**
 * Returns the explorer's query string for a cluster.
 *
 * Mainnet is the explorer's default and takes no parameter. `localnet` becomes the explorer's
 * `custom` cluster pointed at the default local validator, which only resolves for a reader
 * running that validator.
 */
function clusterQuery(cluster: SolanaCluster): string {
  switch (cluster) {
    case 'mainnet-beta':
      return '';
    case 'devnet':
      return '?cluster=devnet';
    case 'testnet':
      return '?cluster=testnet';
    case 'localnet':
      return `?cluster=custom&customUrl=${encodeURIComponent(LOCALNET_RPC_URL)}`;
  }
}

/** Returns the explorer URL for a transaction signature. The signature is not validated. */
export function explorerTxUrl(signature: string, cluster: SolanaCluster): string {
  return `${EXPLORER_BASE}/tx/${encodeURIComponent(signature)}${clusterQuery(cluster)}`;
}

/** Returns the explorer URL for an address. The address is not validated. */
export function explorerAddressUrl(address: string, cluster: SolanaCluster): string {
  return `${EXPLORER_BASE}/address/${encodeURIComponent(address)}${clusterQuery(cluster)}`;
}

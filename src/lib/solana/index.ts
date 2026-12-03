/**
 * The public surface of the Solana module: read a mint, anchor a hash, verify an anchor, link to
 * an explorer.
 *
 * The two factories below are the only place that turns configuration into an implementation, so
 * callers never decide between live and fixture behaviour themselves.
 */

import type { SolanaCluster } from '@/lib/record/types';

import { MemoAnchorer, NoopAnchorer } from './anchor';
import type { Anchorer } from './anchor';
import { FixtureMintReader, RpcMintReader } from './mint-reader';
import type { MintReader } from './types';

export {
  ADDRESS_LENGTH,
  InvalidAddressError,
  assertMint,
  decodeBase58,
  encodeBase58,
  isValidSolanaAddress,
} from './address';

export {
  MEMO_PREFIX,
  MEMO_PROGRAM_ID,
  MEMO_PROGRAM_IDS,
  MEMO_PROGRAM_ID_V1,
  buildMemoInstruction,
  buildMemoPayload,
  extractMemoTexts,
  isMemoProgramId,
  parseMemoPayload,
} from './memo';

export {
  FIXTURE_VARIANTS,
  FixtureMintReader,
  MINT_ACCOUNT_SIZE,
  MintParseError,
  RpcMintReader,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  TOKEN_PROGRAM_IDS,
  createConnectionMintRpc,
  isTokenProgramId,
  mintAccountToChainFacts,
  parseMintAccount,
} from './mint-reader';
export type { RpcMintReaderOptions } from './mint-reader';

export { MemoAnchorer, NoopAnchorer, createWeb3AnchorTransport, unixSecondsToIso } from './anchor';
export type { Anchorer, MemoAnchorerOptions, Web3AnchorTransportOptions } from './anchor';

export { VERIFY_ERRORS, createConnectionTxFetcher, verifyAnchor } from './verify';
export type { VerifyAnchorOptions } from './verify';

export { explorerAddressUrl, explorerTxUrl } from './explorer';

export type {
  AnchorSendResult,
  AnchorTransport,
  AnchorTxFetcher,
  AnchorVerification,
  InstructionAccount,
  MemoInstructionSpec,
  MintAccountFields,
  MintAccountRpc,
  MintReadResult,
  MintReader,
  RawAnchorTransaction,
  RawInstruction,
  RawMintAccount,
} from './types';

/**
 * Builds the mint reader for a configuration.
 *
 * `fixture` serves checked-in synthetic facts; `live` needs an `rpcUrl` and throws when it is
 * missing, rather than quietly reading fixtures and labelling them live.
 */
export function createMintReader(config: {
  dataSource: 'live' | 'fixture';
  rpcUrl?: string;
  variant?: string;
  /**
   * Injectable clock, forwarded to the reader so a capture's `fetchedAt` is assertable.
   *
   * Without this the mint read stamps itself from the wall clock while the rest of a capture
   * honours the caller's clock, which leaves a record that cannot be reproduced byte for byte
   * even from identical inputs.
   */
  now?: () => Date;
}): MintReader {
  if (config.dataSource === 'fixture') {
    return new FixtureMintReader({ variant: config.variant, now: config.now });
  }
  const rpcUrl = config.rpcUrl;
  if (rpcUrl === undefined || rpcUrl.trim().length === 0) {
    throw new Error('A live mint reader needs an rpcUrl');
  }
  return new RpcMintReader({ rpcUrl, now: config.now });
}

/**
 * Builds the anchorer for a configuration.
 *
 * `none` anchors nothing and makes no network call. `memo` needs both an `rpcUrl` and a signing
 * key and throws when either is missing — a missing key is a configuration mistake, and silently
 * degrading to `none` would make records look deliberately unanchored.
 */
export function createAnchorer(config: {
  mode: 'memo' | 'none';
  cluster: SolanaCluster;
  rpcUrl?: string;
  secretKeyBase58?: string;
}): Anchorer {
  if (config.mode === 'none') {
    return new NoopAnchorer({ cluster: config.cluster });
  }
  const rpcUrl = config.rpcUrl;
  const secretKeyBase58 = config.secretKeyBase58;
  if (rpcUrl === undefined || rpcUrl.trim().length === 0) {
    throw new Error('A memo anchorer needs an rpcUrl');
  }
  if (secretKeyBase58 === undefined || secretKeyBase58.trim().length === 0) {
    throw new Error('A memo anchorer needs a secretKeyBase58 signing key');
  }
  return new MemoAnchorer({ rpcUrl, cluster: config.cluster, secretKeyBase58 });
}

/**
 * Anchoring a record hash on Solana.
 *
 * Anchoring is a timestamp, nothing more: it proves the hash existed by a certain slot. It does
 * not vouch for the record's contents, and a failed anchor must never cost us the record — so
 * `MemoAnchorer` reports failure in the `Anchor` it returns instead of throwing.
 */

import {
  Connection,
  Keypair,
  PublicKey,
  Transaction,
  TransactionInstruction,
  sendAndConfirmTransaction,
} from '@solana/web3.js';

import type { Anchor, Iso8601, SolanaCluster } from '@/lib/record/types';

import { decodeBase58 } from './address';
import { explorerTxUrl } from './explorer';
import { MEMO_PREFIX, buildMemoInstruction, buildMemoPayload } from './memo';
import type { AnchorSendResult, AnchorTransport, MemoInstructionSpec } from './types';

/** Writes a record hash somewhere durable, or explains why it could not. */
export interface Anchorer {
  readonly mode: 'memo' | 'none';
  anchor(hash: string): Promise<Anchor>;
}

/** Describes an unknown thrown value in one short sentence, for `Anchor.error`. */
function describeError(error: unknown): string {
  if (error instanceof Error && error.message.length > 0) return error.message;
  return typeof error === 'string' && error.length > 0 ? error : 'unknown error';
}

/**
 * The memo string to report when anchoring failed.
 *
 * `Anchor.memo` is not optional, so even a failed anchor says which payload was attempted. A hash
 * too malformed to build a payload from is echoed as-is after the prefix.
 */
function memoForReport(hash: string): string {
  try {
    return buildMemoPayload(hash);
  } catch {
    return `${MEMO_PREFIX}${typeof hash === 'string' ? hash.trim() : ''}`;
  }
}

/**
 * An anchorer that records nothing on chain.
 *
 * Makes no network call and always succeeds, returning a well-formed `Anchor` with
 * `mode: 'none'`, no signature and no error — "we did not anchor this", which is different from
 * "we tried and failed". Used in development and wherever no signing key is configured.
 */
export class NoopAnchorer implements Anchorer {
  readonly mode = 'none' as const;

  private readonly cluster: SolanaCluster;

  constructor(opts: { cluster: SolanaCluster }) {
    this.cluster = opts.cluster;
  }

  async anchor(hash: string): Promise<Anchor> {
    return {
      mode: 'none',
      cluster: this.cluster,
      memo: memoForReport(hash),
      signature: null,
      slot: null,
      blockTime: null,
      explorerUrl: null,
      error: null,
    };
  }
}

/** Options for {@link createWeb3AnchorTransport}. */
export interface Web3AnchorTransportOptions {
  rpcUrl: string;
  /** Base58 secret key: either the 64-byte key pair or the 32-byte seed. */
  secretKeyBase58: string;
}

/**
 * Builds the `@solana/web3.js` transport used by {@link MemoAnchorer}.
 *
 * Signatures this relies on, all as declared by `@solana/web3.js` 3.2.1:
 * `new Connection(endpoint, commitment)`; `Keypair.fromSecretKey(bytes)` and `Keypair.fromSeed`,
 * both of which return a *promise* in 3.x; `connection.getLatestBlockhash()`, whose
 * `lastValidBlockHeight` is a `bigint`; `new Transaction({ blockhash, lastValidBlockHeight,
 * feePayer })`; `new TransactionInstruction({ keys, programId, data })`;
 * `sendAndConfirmTransaction(connection, transaction, signers)`; and
 * `connection.getTransaction(signature, { maxSupportedTransactionVersion, commitment })`, whose
 * `slot` and `blockTime` are `bigint`.
 */
export function createWeb3AnchorTransport(opts: Web3AnchorTransportOptions): AnchorTransport {
  const connection = new Connection(opts.rpcUrl, 'confirmed');
  let keypair: Promise<Keypair> | null = null;

  const loadKeypair = (): Promise<Keypair> => {
    if (keypair === null) {
      const secret = decodeBase58(opts.secretKeyBase58);
      if (secret.length === 64) {
        keypair = Keypair.fromSecretKey(secret);
      } else if (secret.length === 32) {
        keypair = Keypair.fromSeed(secret);
      } else {
        return Promise.reject(
          new Error(`Anchor secret key decodes to ${secret.length} bytes, expected 32 or 64`),
        );
      }
    }
    return keypair;
  };

  return {
    async getPayerAddress(): Promise<string> {
      return (await loadKeypair()).publicKey.toBase58();
    },

    async sendInstruction(instruction: MemoInstructionSpec): Promise<AnchorSendResult> {
      const payer = await loadKeypair();
      const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash();
      const transaction = new Transaction({
        blockhash,
        lastValidBlockHeight,
        feePayer: payer.publicKey,
      });
      transaction.add(
        new TransactionInstruction({
          programId: new PublicKey(instruction.programId),
          keys: instruction.keys.map((key) => ({
            pubkey: new PublicKey(key.pubkey),
            isSigner: key.isSigner,
            isWritable: key.isWritable,
          })),
          data: instruction.data,
        }),
      );
      const signature = await sendAndConfirmTransaction(connection, transaction, [payer], {
        commitment: 'confirmed',
      });
      // The confirmation itself carries no slot, so the landed transaction is read back once.
      // A node that cannot serve it yet costs us the slot, not the anchor.
      let slot: number | null = null;
      let blockTime: Iso8601 | null = null;
      try {
        const landed = await connection.getTransaction(signature, {
          commitment: 'confirmed',
          maxSupportedTransactionVersion: 0,
        });
        if (landed !== null) {
          slot = Number(landed.slot);
          blockTime = unixSecondsToIso(landed.blockTime ?? null);
        }
      } catch {
        slot = null;
      }
      return { signature, slot, blockTime };
    },
  };
}

/** Converts Unix seconds, as a node reports block time, to the record's ISO 8601 string. */
export function unixSecondsToIso(seconds: number | bigint | null): Iso8601 | null {
  if (seconds === null) return null;
  const asNumber = typeof seconds === 'bigint' ? Number(seconds) : seconds;
  if (!Number.isFinite(asNumber)) return null;
  return new Date(asNumber * 1000).toISOString();
}

/** Options for {@link MemoAnchorer}. */
export interface MemoAnchorerOptions {
  rpcUrl: string;
  cluster: SolanaCluster;
  /** Base58 secret key of the fee payer, which is the memo transaction's only signer. */
  secretKeyBase58: string;
  /**
   * The transport that signs, sends and confirms. Defaults to a `@solana/web3.js` transport built
   * from `rpcUrl` and `secretKeyBase58`; tests pass a double so that no unit test touches the
   * network.
   */
  transport?: AnchorTransport;
}

/**
 * Anchors a record hash in an SPL Memo transaction whose UTF-8 data is `holotype:v1:<hash>`.
 *
 * Never throws. A malformed hash, an unreachable node, a key that will not load or a transaction
 * that will not confirm all come back as an `Anchor` with `error` set and `signature: null`, so
 * the capture still produces a hashed, stored record when the chain is unreachable. It does not
 * retry: a second attempt would be a second transaction, and the caller decides whether to make
 * one.
 */
export class MemoAnchorer implements Anchorer {
  readonly mode = 'memo' as const;

  private readonly cluster: SolanaCluster;
  private readonly rpcUrl: string;
  private readonly secretKeyBase58: string;
  private readonly injectedTransport: AnchorTransport | null;

  constructor(opts: MemoAnchorerOptions) {
    this.cluster = opts.cluster;
    this.rpcUrl = opts.rpcUrl;
    this.secretKeyBase58 = opts.secretKeyBase58;
    this.injectedTransport = opts.transport ?? null;
  }

  async anchor(hash: string): Promise<Anchor> {
    const memo = memoForReport(hash);
    const failed = (error: string): Anchor => ({
      mode: 'memo',
      cluster: this.cluster,
      memo,
      signature: null,
      slot: null,
      blockTime: null,
      explorerUrl: null,
      error,
    });

    try {
      const payload = buildMemoPayload(hash);
      const transport =
        this.injectedTransport ??
        createWeb3AnchorTransport({
          rpcUrl: this.rpcUrl,
          secretKeyBase58: this.secretKeyBase58,
        });
      const payerAddress = await transport.getPayerAddress();
      const sent = await transport.sendInstruction(buildMemoInstruction(payload, payerAddress));
      return {
        mode: 'memo',
        cluster: this.cluster,
        memo: payload,
        signature: sent.signature,
        slot: sent.slot,
        blockTime: sent.blockTime,
        explorerUrl: explorerTxUrl(sent.signature, this.cluster),
        error: null,
      };
    } catch (error) {
      return failed(describeError(error));
    }
  }
}

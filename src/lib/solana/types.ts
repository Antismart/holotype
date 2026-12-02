/**
 * Types for the Solana side of a capture: reading a mint account, anchoring a record hash in an
 * SPL Memo transaction, and verifying that anchor later.
 *
 * Everything here is transport-neutral on purpose. The RPC-shaped interfaces below describe the
 * few things this module needs from a node, so the SDK lives behind one thin adapter per concern
 * and the parsing, payload and verification logic can be unit tested with no network at all.
 */

import type { ChainFacts, Iso8601 } from '@/lib/record/types';

/**
 * The outcome of one attempt to read a mint account.
 *
 * `ok: false` with `facts: null` means "we could not read it" — a failure that belongs in the
 * record's source calls. It is never the same as reading the account successfully and finding a
 * revoked authority, which is `ok: true` with a `null` authority inside `facts`.
 */
export interface MintReadResult {
  ok: boolean;
  facts: ChainFacts | null;
  /** Human-readable failure reason, `null` when the read succeeded. */
  error: string | null;
  fetchedAt: Iso8601;
  durationMs: number;
}

/** Anything that can report the on-chain facts for a mint: live RPC or checked-in fixtures. */
export interface MintReader {
  readMint(mint: string): Promise<MintReadResult>;
}

/**
 * The result of checking an anchoring transaction against a record hash.
 *
 * `ok` is true only when the transaction was found, carried a Holotype memo, and that memo's hash
 * equals the expected hash. Every other outcome sets `error` and leaves `ok` false; `memoHash` is
 * non-null whenever a Holotype memo was found, matching or not, so a reader can see what the chain
 * actually says.
 */
export interface AnchorVerification {
  ok: boolean;
  signature: string;
  expectedHash: string;
  memoHash: string | null;
  slot: number | null;
  blockTime: Iso8601 | null;
  error: string | null;
}

/**
 * The fields of an SPL Token mint account, exactly as the 82-byte layout stores them.
 *
 * A `null` authority means the account's COption discriminator was 0, i.e. the authority is
 * revoked on chain. Failure to read or parse the account is an error, never a `null` here.
 */
export interface MintAccountFields {
  mintAuthority: string | null;
  freezeAuthority: string | null;
  /** Supply in base units as a decimal string, read as a `BigInt` and never as a float. */
  supplyRaw: string;
  decimals: number;
  isInitialized: boolean;
}

/** A raw account as returned by a node: owner program, data bytes, and the slot it was read at. */
export interface RawMintAccount {
  /** Base58 address of the program that owns the account. */
  owner: string;
  data: Uint8Array;
  /** Slot the read was evaluated at, or `null` when the node did not report one. */
  slot: number | null;
}

/** The one call {@link MintReader} implementations need from a node. */
export interface MintAccountRpc {
  /** Resolves to `null` when the account does not exist; rejects when the node cannot be reached. */
  getMintAccount(address: string): Promise<RawMintAccount | null>;
}

/** One instruction of a fetched transaction, reduced to what memo extraction needs. */
export interface RawInstruction {
  /** Base58 program id that executes this instruction. */
  programId: string;
  /** Instruction data as raw bytes, or `null` when the node only returned decoded text. */
  data: Uint8Array | null;
  /** Instruction data already decoded to text by the node (`jsonParsed` memos), else `null`. */
  parsedText: string | null;
}

/** A fetched transaction, reduced to what anchor verification needs. */
export interface RawAnchorTransaction {
  slot: number | null;
  /** Block time as Unix seconds, or `null` when the node did not report one. */
  blockTimeUnix: number | null;
  /** Top-level instructions in order. Inner (CPI) instructions are not included. */
  instructions: readonly RawInstruction[];
}

/** The one call {@link verifyAnchor} needs from a node. */
export interface AnchorTxFetcher {
  /** Resolves to `null` when the node has no such transaction; rejects when it cannot be reached. */
  fetchTransaction(signature: string): Promise<RawAnchorTransaction | null>;
}

/** One account referenced by an instruction. */
export interface InstructionAccount {
  /** Base58 address of the account. */
  pubkey: string;
  isSigner: boolean;
  isWritable: boolean;
}

/**
 * A transport-neutral description of the memo instruction to send.
 *
 * Built by `buildMemoInstruction` and translated into the SDK's `TransactionInstruction` by the
 * transport, so the bytes that go on chain can be asserted in a test without a node.
 */
export interface MemoInstructionSpec {
  /** Base58 id of the memo program to invoke. */
  programId: string;
  keys: readonly InstructionAccount[];
  /** UTF-8 encoded memo payload. */
  data: Uint8Array;
}

/** What a transport reports back after a memo transaction has been confirmed. */
export interface AnchorSendResult {
  signature: string;
  slot: number | null;
  blockTime: Iso8601 | null;
}

/**
 * The seam between `MemoAnchorer` and the network: signs, sends and confirms one instruction.
 *
 * Implementations may reject; `MemoAnchorer` turns any rejection into an `Anchor` carrying an
 * error rather than letting it escape.
 */
export interface AnchorTransport {
  /** Base58 address of the fee payer, which is also the memo transaction's only signer. */
  getPayerAddress(): Promise<string>;
  sendInstruction(instruction: MemoInstructionSpec): Promise<AnchorSendResult>;
}

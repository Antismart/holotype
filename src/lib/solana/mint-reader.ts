/**
 * Reading an SPL Token mint account.
 *
 * The account is parsed from its raw bytes here rather than taken from a node's `jsonParsed`
 * shape, so the facts in a record depend on the chain's layout and not on one provider's
 * convenience format. Every offset is documented below.
 */

import { Connection, PublicKey } from '@solana/web3.js';

import type { ChainFacts, Iso8601 } from '@/lib/record/types';

import { assertMint, encodeBase58 } from './address';
import type {
  MintAccountFields,
  MintAccountRpc,
  MintReadResult,
  MintReader,
  RawMintAccount,
} from './types';

/** The original SPL Token program. */
export const TOKEN_PROGRAM_ID = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';

/** The Token-2022 program. Its mint accounts start with the same 82 bytes, then extensions. */
export const TOKEN_2022_PROGRAM_ID = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';

/** The programs whose mint accounts this parser understands. */
export const TOKEN_PROGRAM_IDS: readonly string[] = [TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID];

/**
 * Size of the base SPL Token mint account, in bytes.
 *
 * The layout, little-endian throughout:
 *
 * | offset | size | field                                                          |
 * | ------ | ---- | -------------------------------------------------------------- |
 * | 0      | 4    | `mint_authority` COption discriminator: 0 = none, 1 = some     |
 * | 4      | 32   | `mint_authority` pubkey (zero-filled and ignored when none)    |
 * | 36     | 8    | `supply`, u64                                                  |
 * | 44     | 1    | `decimals`, u8                                                 |
 * | 45     | 1    | `is_initialized`, bool (0 or 1)                                |
 * | 46     | 4    | `freeze_authority` COption discriminator: 0 = none, 1 = some   |
 * | 50     | 32   | `freeze_authority` pubkey (zero-filled and ignored when none)  |
 *
 * A Token-2022 mint repeats these 82 bytes exactly and appends an account type byte plus any
 * TLV extensions, so the parser reads the first 82 bytes and leaves the rest alone.
 */
export const MINT_ACCOUNT_SIZE = 82;

const OFFSET_MINT_AUTHORITY_OPTION = 0;
const OFFSET_MINT_AUTHORITY = 4;
const OFFSET_SUPPLY = 36;
const OFFSET_DECIMALS = 44;
const OFFSET_IS_INITIALIZED = 45;
const OFFSET_FREEZE_AUTHORITY_OPTION = 46;
const OFFSET_FREEZE_AUTHORITY = 50;
const PUBKEY_SIZE = 32;

/** Thrown when account bytes cannot be read as an SPL Token mint. */
export class MintParseError extends Error {
  constructor(reason: string) {
    super(`Not a readable SPL Token mint account: ${reason}`);
    this.name = 'MintParseError';
  }
}

/** True when `programId` is the SPL Token or the Token-2022 program. */
export function isTokenProgramId(programId: string): boolean {
  return TOKEN_PROGRAM_IDS.includes(programId);
}

/**
 * Reads a COption<Pubkey> at `optionOffset`, returning the base58 pubkey or `null`.
 *
 * A discriminator of 0 means the authority is revoked on chain, which is the `null` this returns.
 * Any discriminator other than 0 or 1 means the bytes are not a mint account, which is an error.
 */
function readOptionalAuthority(
  view: DataView,
  bytes: Uint8Array,
  optionOffset: number,
  keyOffset: number,
  field: string,
): string | null {
  const discriminator = view.getUint32(optionOffset, true);
  if (discriminator === 0) return null;
  if (discriminator !== 1) {
    throw new MintParseError(`${field} option discriminator is ${discriminator}, expected 0 or 1`);
  }
  return encodeBase58(bytes.subarray(keyOffset, keyOffset + PUBKEY_SIZE));
}

/**
 * Parses the base 82 bytes of an SPL Token mint account.
 *
 * Accepts longer input, which is how a Token-2022 mint with extensions arrives, and ignores
 * everything past byte 82. Throws `MintParseError` on anything shorter than 82 bytes or on a
 * malformed option or boolean, so a truncated account can never be mistaken for a mint with a
 * zero supply and revoked authorities.
 */
export function parseMintAccount(data: Uint8Array): MintAccountFields {
  if (data.length < MINT_ACCOUNT_SIZE) {
    throw new MintParseError(`account data is ${data.length} bytes, expected at least 82`);
  }
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);

  const mintAuthority = readOptionalAuthority(
    view,
    data,
    OFFSET_MINT_AUTHORITY_OPTION,
    OFFSET_MINT_AUTHORITY,
    'mint authority',
  );
  // u64 via BigInt: a supply of 2^53 or more would lose digits as a double, so no number ever
  // holds it. The decimal string is what goes in the record.
  const supplyRaw = view.getBigUint64(OFFSET_SUPPLY, true).toString(10);
  const decimals = data[OFFSET_DECIMALS] ?? 0;
  const initializedByte = data[OFFSET_IS_INITIALIZED] ?? 0;
  if (initializedByte > 1) {
    throw new MintParseError(`is_initialized byte is ${initializedByte}, expected 0 or 1`);
  }
  const freezeAuthority = readOptionalAuthority(
    view,
    data,
    OFFSET_FREEZE_AUTHORITY_OPTION,
    OFFSET_FREEZE_AUTHORITY,
    'freeze authority',
  );

  return {
    mintAuthority,
    freezeAuthority,
    supplyRaw,
    decimals,
    isInitialized: initializedByte === 1,
  };
}

/**
 * Turns a raw account into the record's `ChainFacts`.
 *
 * Throws `MintParseError` when the account is not owned by a token program or its bytes do not
 * parse, because a record must not claim chain facts it could not read.
 */
export function mintAccountToChainFacts(account: RawMintAccount): ChainFacts {
  if (!isTokenProgramId(account.owner)) {
    throw new MintParseError(`owner program is ${account.owner}`);
  }
  const fields = parseMintAccount(account.data);
  return {
    programId: account.owner,
    mintAuthority: fields.mintAuthority,
    freezeAuthority: fields.freezeAuthority,
    supplyRaw: fields.supplyRaw,
    decimals: fields.decimals,
    isInitialized: fields.isInitialized,
    slot: account.slot,
  };
}

/** Describes an unknown thrown value in one short sentence, for `MintReadResult.error`. */
function describeError(error: unknown): string {
  if (error instanceof Error && error.message.length > 0) return error.message;
  return typeof error === 'string' && error.length > 0 ? error : 'unknown error';
}

/** Rejects with a timeout error when `work` has not settled within `timeoutMs`. */
async function withTimeout<T>(work: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(
          () => reject(new Error(`${label} timed out after ${timeoutMs}ms`)),
          timeoutMs,
        );
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

/**
 * Builds a {@link MintAccountRpc} backed by `@solana/web3.js`.
 *
 * Uses `getAccountInfoAndContext`, whose context carries the slot the read was evaluated at, so
 * the record can say when the chain was observed. In web3.js 3.x the account's `data` is a
 * `Uint8Array` and both `lamports` and `context.slot` are `bigint`.
 */
export function createConnectionMintRpc(rpcUrl: string): MintAccountRpc {
  const connection = new Connection(rpcUrl, 'confirmed');
  return {
    async getMintAccount(address: string): Promise<RawMintAccount | null> {
      const response = await connection.getAccountInfoAndContext(new PublicKey(address), {
        commitment: 'confirmed',
      });
      const value = response.value;
      if (value === null) return null;
      return {
        owner: value.owner.toBase58(),
        data: value.data,
        slot: Number(response.context.slot),
      };
    },
  };
}

/** Options for {@link RpcMintReader}. */
export interface RpcMintReaderOptions {
  rpcUrl: string;
  /** Milliseconds before a read is abandoned. Default 10_000. */
  timeoutMs?: number;
  /**
   * The node to read through. Defaults to a `@solana/web3.js` connection on `rpcUrl`; tests pass
   * a double so that no unit test touches the network.
   */
  rpc?: MintAccountRpc;
  /** Injectable clock, so `fetchedAt` and `durationMs` are assertable. Default `Date`. */
  now?: () => Date;
}

/**
 * Reads a mint account over JSON-RPC.
 *
 * Never throws: every failure — bad address, missing account, unreachable node, unparseable
 * bytes — comes back as a `MintReadResult` with `ok: false` and a reason, so a capture still
 * produces a record that says plainly what could not be read.
 */
export class RpcMintReader implements MintReader {
  private readonly rpcUrl: string;
  private readonly timeoutMs: number;
  private readonly now: () => Date;
  /** Built on first use, so even an unusable `rpcUrl` becomes a read failure, not a throw. */
  private rpc: MintAccountRpc | null;

  constructor(opts: RpcMintReaderOptions) {
    this.rpcUrl = opts.rpcUrl;
    this.timeoutMs = opts.timeoutMs ?? 10_000;
    this.rpc = opts.rpc ?? null;
    this.now = opts.now ?? (() => new Date());
  }

  /** The endpoint this reader talks to. Kept for the capture's source call record. */
  get endpoint(): string {
    return this.rpcUrl;
  }

  async readMint(mint: string): Promise<MintReadResult> {
    const startedAt = this.now();
    const finish = (facts: ChainFacts | null, error: string | null): MintReadResult => ({
      ok: error === null,
      facts,
      error,
      fetchedAt: toIso(startedAt),
      durationMs: Math.max(0, this.now().getTime() - startedAt.getTime()),
    });

    let address: string;
    try {
      address = assertMint(mint);
    } catch (error) {
      return finish(null, describeError(error));
    }

    try {
      const rpc = (this.rpc ??= createConnectionMintRpc(this.rpcUrl));
      const account = await withTimeout(
        rpc.getMintAccount(address),
        this.timeoutMs,
        'getAccountInfo',
      );
      if (account === null) {
        return finish(null, `no account exists at ${address}`);
      }
      return finish(mintAccountToChainFacts(account), null);
    } catch (error) {
      return finish(null, describeError(error));
    }
  }
}

/** Formats a date as the record's ISO 8601 UTC string. */
function toIso(value: Date): Iso8601 {
  return value.toISOString();
}

/**
 * Synthetic chain facts, hand-written to the SPL Token layout. Not real market or chain data.
 *
 * The two variants pair with the CoinGecko fixtures of the same names so a diff of two fixture
 * captures has something to show: in `day-11` the mint authority has been revoked.
 */
const FIXTURE_FACTS: Readonly<Record<string, ChainFacts>> = {
  'day-02': {
    programId: TOKEN_PROGRAM_ID,
    mintAuthority: '3yYFBt8oxk2V4tEhF7Z6LgmWdnE9LDeWYfEZjNRb7MgG',
    freezeAuthority: null,
    supplyRaw: '1000000000000000',
    decimals: 6,
    isInitialized: true,
    slot: 302_114_880,
  },
  'day-11': {
    programId: TOKEN_PROGRAM_ID,
    mintAuthority: null,
    freezeAuthority: null,
    supplyRaw: '1000000000000000',
    decimals: 6,
    isInitialized: true,
    slot: 304_059_412,
  },
};

/** The fixture variants {@link FixtureMintReader} can serve. */
export const FIXTURE_VARIANTS: readonly string[] = Object.keys(FIXTURE_FACTS);

/**
 * Serves checked-in synthetic chain facts, with no network access at all.
 *
 * The facts are invented for development and tests and are labelled as such wherever they are
 * shown; they are not a recording of any real token. An unknown variant is a read failure, not a
 * silent fallback to another variant's numbers.
 */
export class FixtureMintReader implements MintReader {
  private readonly variant: string;
  private readonly now: () => Date;

  constructor(opts?: { variant?: string; now?: () => Date }) {
    this.variant = opts?.variant ?? 'day-02';
    this.now = opts?.now ?? (() => new Date());
  }

  async readMint(mint: string): Promise<MintReadResult> {
    void mint; // The variant decides what is served; the mint asked for does not.
    const at = this.now();
    const facts = FIXTURE_FACTS[this.variant];
    if (facts === undefined) {
      return {
        ok: false,
        facts: null,
        error: `unknown fixture variant ${JSON.stringify(this.variant)}`,
        fetchedAt: toIso(at),
        durationMs: 0,
      };
    }
    return {
      ok: true,
      facts: { ...facts },
      error: null,
      fetchedAt: toIso(at),
      durationMs: 0,
    };
  }
}

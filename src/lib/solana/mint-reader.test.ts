import { describe, expect, it } from 'vitest';

import { decodeBase58 } from './address';
import {
  FIXTURE_VARIANTS,
  FixtureMintReader,
  MINT_ACCOUNT_SIZE,
  MintParseError,
  RpcMintReader,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  isTokenProgramId,
  mintAccountToChainFacts,
  parseMintAccount,
} from './mint-reader';
import type { MintAccountRpc, RawMintAccount } from './types';

const MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const MINT_AUTHORITY = '3yYFBt8oxk2V4tEhF7Z6LgmWdnE9LDeWYfEZjNRb7MgG';
const FREEZE_AUTHORITY = '652QdDa8HzEWPgzRmNfaMphAChkPDBvvsJtsLAwwM867';

interface MintLayout {
  mintAuthority?: string | null;
  freezeAuthority?: string | null;
  supply?: bigint;
  decimals?: number;
  initialized?: boolean;
  /** Extra bytes appended after the base 82, as a Token-2022 mint with extensions carries. */
  trailing?: Uint8Array;
  /** Raw override of the mint authority COption discriminator, to build malformed accounts. */
  mintAuthorityOption?: number;
  /** Raw override of the `is_initialized` byte, to build malformed accounts. */
  initializedByte?: number;
}

/**
 * Builds mint account bytes by hand, at the documented offsets, so the parser is tested against
 * the layout itself and not against another copy of its own logic.
 */
function buildMintData(layout: MintLayout = {}): Uint8Array {
  const trailing = layout.trailing ?? new Uint8Array(0);
  const bytes = new Uint8Array(MINT_ACCOUNT_SIZE + trailing.length);
  const view = new DataView(bytes.buffer);

  const mintAuthority = layout.mintAuthority === undefined ? MINT_AUTHORITY : layout.mintAuthority;
  const option = layout.mintAuthorityOption ?? (mintAuthority === null ? 0 : 1);
  view.setUint32(0, option, true);
  if (mintAuthority !== null) bytes.set(decodeBase58(mintAuthority), 4);

  view.setBigUint64(36, layout.supply ?? 1_000n, true);
  bytes[44] = layout.decimals ?? 6;
  bytes[45] = layout.initializedByte ?? ((layout.initialized ?? true) ? 1 : 0);

  const freezeAuthority =
    layout.freezeAuthority === undefined ? FREEZE_AUTHORITY : layout.freezeAuthority;
  view.setUint32(46, freezeAuthority === null ? 0 : 1, true);
  if (freezeAuthority !== null) bytes.set(decodeBase58(freezeAuthority), 50);

  bytes.set(trailing, MINT_ACCOUNT_SIZE);
  return bytes;
}

function account(partial: Partial<RawMintAccount> = {}): RawMintAccount {
  return { owner: TOKEN_PROGRAM_ID, data: buildMintData(), slot: 300_000_001, ...partial };
}

function stubRpc(impl: (address: string) => Promise<RawMintAccount | null>): MintAccountRpc {
  return { getMintAccount: impl };
}

describe('parseMintAccount', () => {
  it('reads both authorities when both are present', () => {
    expect(parseMintAccount(buildMintData())).toEqual({
      mintAuthority: MINT_AUTHORITY,
      freezeAuthority: FREEZE_AUTHORITY,
      supplyRaw: '1000',
      decimals: 6,
      isInitialized: true,
    });
  });

  it('returns null for each authority whose COption discriminator is 0', () => {
    const fields = parseMintAccount(
      buildMintData({ mintAuthority: null, freezeAuthority: null, decimals: 9 }),
    );
    expect(fields.mintAuthority).toBeNull();
    expect(fields.freezeAuthority).toBeNull();
    expect(fields.decimals).toBe(9);
  });

  it('ignores the pubkey bytes of a revoked authority', () => {
    // Discriminator 0 but the 32 key bytes still hold an old key: the key must not be reported.
    const bytes = buildMintData({ mintAuthority: MINT_AUTHORITY });
    new DataView(bytes.buffer).setUint32(0, 0, true);
    expect(parseMintAccount(bytes).mintAuthority).toBeNull();
  });

  it('reads an uninitialized mint as isInitialized false', () => {
    expect(parseMintAccount(buildMintData({ initialized: false })).isInitialized).toBe(false);
  });

  it('parses a Token-2022 account with trailing extension bytes', () => {
    const trailing = new Uint8Array(96).fill(0xab);
    trailing[0] = 1; // account type discriminator, then TLV extension data
    const data = buildMintData({ supply: 42n, decimals: 0, trailing });
    expect(data.length).toBeGreaterThan(MINT_ACCOUNT_SIZE);
    expect(parseMintAccount(data)).toEqual({
      mintAuthority: MINT_AUTHORITY,
      freezeAuthority: FREEZE_AUTHORITY,
      supplyRaw: '42',
      decimals: 0,
      isInitialized: true,
    });
  });

  it('errors on a truncated buffer instead of misparsing it', () => {
    for (const length of [0, 1, 45, MINT_ACCOUNT_SIZE - 1]) {
      const truncated = buildMintData().subarray(0, length);
      expect(() => parseMintAccount(truncated)).toThrow(MintParseError);
    }
    expect(() => parseMintAccount(buildMintData().subarray(0, 50))).toThrow(/81|at least 82/);
  });

  it('errors on a COption discriminator that is neither 0 nor 1', () => {
    expect(() => parseMintAccount(buildMintData({ mintAuthorityOption: 2 }))).toThrow(
      MintParseError,
    );
  });

  it('errors on an is_initialized byte that is neither 0 nor 1', () => {
    expect(() => parseMintAccount(buildMintData({ initializedByte: 7 }))).toThrow(MintParseError);
  });

  it('keeps a supply that a double would round', () => {
    const supply = 9_007_199_254_740_993n; // 2^53 + 1
    const fields = parseMintAccount(buildMintData({ supply }));
    expect(fields.supplyRaw).toBe('9007199254740993');
    // The same value through a float loses its last digit, which is why it stays a string.
    expect(Number(fields.supplyRaw).toString()).toBe('9007199254740992');
  });

  it('keeps the largest possible u64 supply exactly', () => {
    const fields = parseMintAccount(buildMintData({ supply: 18_446_744_073_709_551_615n }));
    expect(fields.supplyRaw).toBe('18446744073709551615');
  });

  it('reads a zero supply as "0"', () => {
    expect(parseMintAccount(buildMintData({ supply: 0n })).supplyRaw).toBe('0');
  });

  it('reads the layout at the documented offsets, not by luck', () => {
    const data = buildMintData({ supply: 7n, decimals: 3 });
    // Corrupting byte 44 changes decimals and nothing else.
    data[44] = 11;
    expect(parseMintAccount(data).decimals).toBe(11);
    expect(parseMintAccount(data).supplyRaw).toBe('7');
  });

  it('is unaffected by a non-zero byteOffset in the underlying buffer', () => {
    const base = buildMintData({ supply: 5n });
    const padded = new Uint8Array(8 + base.length);
    padded.set(base, 8);
    expect(parseMintAccount(padded.subarray(8)).supplyRaw).toBe('5');
  });
});

describe('isTokenProgramId', () => {
  it('accepts both token programs only', () => {
    expect(isTokenProgramId(TOKEN_PROGRAM_ID)).toBe(true);
    expect(isTokenProgramId(TOKEN_2022_PROGRAM_ID)).toBe(true);
    expect(isTokenProgramId('11111111111111111111111111111111')).toBe(false);
  });
});

describe('mintAccountToChainFacts', () => {
  it('carries the owning program and the read slot into the facts', () => {
    expect(mintAccountToChainFacts(account({ owner: TOKEN_2022_PROGRAM_ID, slot: 7 }))).toEqual({
      programId: TOKEN_2022_PROGRAM_ID,
      mintAuthority: MINT_AUTHORITY,
      freezeAuthority: FREEZE_AUTHORITY,
      supplyRaw: '1000',
      decimals: 6,
      isInitialized: true,
      slot: 7,
    });
  });

  it('refuses an account owned by some other program', () => {
    expect(() =>
      mintAccountToChainFacts(account({ owner: '11111111111111111111111111111111' })),
    ).toThrow(MintParseError);
  });
});

describe('RpcMintReader', () => {
  const now = (times: number[]): (() => Date) => {
    let index = 0;
    return () => new Date(times[Math.min(index++, times.length - 1)] ?? 0);
  };

  it('reads a mint through the injected node', async () => {
    const seen: string[] = [];
    const reader = new RpcMintReader({
      rpcUrl: 'http://example.invalid',
      rpc: stubRpc(async (address) => {
        seen.push(address);
        return account();
      }),
      now: now([1_000, 1_250]),
    });

    const result = await reader.readMint(`  ${MINT}  `);

    expect(seen).toEqual([MINT]);
    expect(result.ok).toBe(true);
    expect(result.error).toBeNull();
    expect(result.facts?.supplyRaw).toBe('1000');
    expect(result.facts?.slot).toBe(300_000_001);
    expect(result.fetchedAt).toBe('1970-01-01T00:00:01.000Z');
    expect(result.durationMs).toBe(250);
  });

  it('reports a missing account as a failure, not as empty facts', async () => {
    const reader = new RpcMintReader({
      rpcUrl: 'http://example.invalid',
      rpc: stubRpc(async () => null),
    });
    const result = await reader.readMint(MINT);
    expect(result.ok).toBe(false);
    expect(result.facts).toBeNull();
    expect(result.error).toContain('no account exists');
  });

  it('turns an unreachable node into an error result instead of throwing', async () => {
    const reader = new RpcMintReader({
      rpcUrl: 'http://example.invalid',
      rpc: stubRpc(async () => {
        throw new Error('fetch failed');
      }),
    });
    const result = await reader.readMint(MINT);
    expect(result.ok).toBe(false);
    expect(result.error).toBe('fetch failed');
    expect(result.facts).toBeNull();
  });

  it('rejects an invalid mint without calling the node', async () => {
    let calls = 0;
    const reader = new RpcMintReader({
      rpcUrl: 'http://example.invalid',
      rpc: stubRpc(async () => {
        calls += 1;
        return account();
      }),
    });
    const result = await reader.readMint('not-a-mint');
    expect(calls).toBe(0);
    expect(result.ok).toBe(false);
    expect(result.error).toContain('Invalid Solana address');
  });

  it('reports unparseable account data as a failure', async () => {
    const reader = new RpcMintReader({
      rpcUrl: 'http://example.invalid',
      rpc: stubRpc(async () => account({ data: new Uint8Array(40) })),
    });
    const result = await reader.readMint(MINT);
    expect(result.ok).toBe(false);
    expect(result.error).toContain('40 bytes');
  });

  it('gives up after the timeout', async () => {
    const reader = new RpcMintReader({
      rpcUrl: 'http://example.invalid',
      timeoutMs: 5,
      rpc: stubRpc(() => new Promise(() => {})),
    });
    const result = await reader.readMint(MINT);
    expect(result.ok).toBe(false);
    expect(result.error).toContain('timed out after 5ms');
  });

  it('exposes the endpoint it was configured with', () => {
    const reader = new RpcMintReader({
      rpcUrl: 'http://example.invalid/rpc',
      rpc: stubRpc(async () => null),
    });
    expect(reader.endpoint).toBe('http://example.invalid/rpc');
  });
});

describe('FixtureMintReader', () => {
  it('serves synthetic facts with no network access', async () => {
    const result = await new FixtureMintReader({ variant: 'day-02' }).readMint(MINT);
    expect(result.ok).toBe(true);
    expect(result.facts?.programId).toBe(TOKEN_PROGRAM_ID);
    expect(result.facts?.mintAuthority).not.toBeNull();
    expect(result.facts?.supplyRaw).toBe('1000000000000000');
  });

  it('differs between variants, so a fixture diff has something to show', async () => {
    const early = await new FixtureMintReader({ variant: 'day-02' }).readMint(MINT);
    const late = await new FixtureMintReader({ variant: 'day-11' }).readMint(MINT);
    expect(early.facts?.mintAuthority).not.toBeNull();
    expect(late.facts?.mintAuthority).toBeNull();
    expect(late.facts?.slot).toBeGreaterThan(early.facts?.slot ?? 0);
    expect(FIXTURE_VARIANTS).toEqual(['day-02', 'day-11']);
  });

  it('fails loudly on an unknown variant rather than serving another one', async () => {
    const result = await new FixtureMintReader({ variant: 'day-99' }).readMint(MINT);
    expect(result.ok).toBe(false);
    expect(result.facts).toBeNull();
    expect(result.error).toContain('day-99');
  });
});

describe('RpcMintReader without an injected node', () => {
  it('turns an unusable rpcUrl into a read failure instead of throwing', async () => {
    const reader = new RpcMintReader({ rpcUrl: 'not a url', timeoutMs: 50 });
    const result = await reader.readMint(MINT);
    expect(result.ok).toBe(false);
    expect(result.facts).toBeNull();
    expect(result.error).not.toBeNull();
  });
});

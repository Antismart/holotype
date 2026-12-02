import { describe, expect, it } from 'vitest';

import { MemoAnchorer, NoopAnchorer, unixSecondsToIso } from './anchor';
import { MEMO_PREFIX, MEMO_PROGRAM_ID, parseMemoPayload } from './memo';
import type { AnchorSendResult, AnchorTransport, MemoInstructionSpec } from './types';

const HASH = '9f2c4e1b7d3a58600f1e2d3c4b5a69788796a5b4c3d2e1f00112233445566778';
const PAYER = '3yYFBt8oxk2V4tEhF7Z6LgmWdnE9LDeWYfEZjNRb7MgG';
const SIGNATURE =
  '5VERv8NMvzbJMEkV8xnrLkEaWRtSz9CosKDYjCJjBRnbJLgp8uirBgmQpjKhoR4tjF3ZpRzrFmBV6UjKdiSZkQUW';

/** A transport double: records what it was asked to send and never touches the network. */
function fakeTransport(
  overrides: {
    payer?: string;
    send?: (instruction: MemoInstructionSpec) => Promise<AnchorSendResult>;
    payerError?: Error;
  } = {},
): AnchorTransport & { sent: MemoInstructionSpec[] } {
  const sent: MemoInstructionSpec[] = [];
  return {
    sent,
    async getPayerAddress(): Promise<string> {
      if (overrides.payerError) throw overrides.payerError;
      return overrides.payer ?? PAYER;
    },
    async sendInstruction(instruction: MemoInstructionSpec): Promise<AnchorSendResult> {
      sent.push(instruction);
      if (overrides.send) return overrides.send(instruction);
      return { signature: SIGNATURE, slot: 301_044_112, blockTime: '2026-12-02T09:41:07.000Z' };
    },
  };
}

describe('NoopAnchorer', () => {
  it('returns a well-formed anchor that records nothing', async () => {
    const anchorer = new NoopAnchorer({ cluster: 'devnet' });
    expect(anchorer.mode).toBe('none');

    const anchor = await anchorer.anchor(HASH);

    expect(anchor).toEqual({
      mode: 'none',
      cluster: 'devnet',
      memo: `${MEMO_PREFIX}${HASH}`,
      signature: null,
      slot: null,
      blockTime: null,
      explorerUrl: null,
      error: null,
    });
  });

  it('reports no error, because not anchoring is not a failure', async () => {
    const anchor = await new NoopAnchorer({ cluster: 'mainnet-beta' }).anchor(HASH);
    expect(anchor.error).toBeNull();
    expect(anchor.signature).toBeNull();
  });

  it('still echoes the attempted memo when the hash is malformed', async () => {
    const anchor = await new NoopAnchorer({ cluster: 'localnet' }).anchor('nonsense');
    expect(anchor.memo).toBe(`${MEMO_PREFIX}nonsense`);
    expect(anchor.mode).toBe('none');
  });
});

describe('MemoAnchorer', () => {
  it('sends one memo instruction carrying holotype:v1:<hash> as UTF-8', async () => {
    const transport = fakeTransport();
    const anchorer = new MemoAnchorer({
      rpcUrl: 'http://example.invalid',
      cluster: 'devnet',
      secretKeyBase58: 'unused-because-a-transport-was-injected',
      transport,
    });

    const anchor = await anchorer.anchor(HASH);

    expect(transport.sent).toHaveLength(1);
    const instruction = transport.sent[0];
    expect(instruction?.programId).toBe(MEMO_PROGRAM_ID);
    expect(new TextDecoder().decode(instruction?.data)).toBe(`${MEMO_PREFIX}${HASH}`);
    expect(parseMemoPayload(new TextDecoder().decode(instruction?.data))).toBe(HASH);
    expect(anchor.error).toBeNull();
    expect(anchor.mode).toBe('memo');
    expect(anchor.signature).toBe(SIGNATURE);
    expect(anchor.slot).toBe(301_044_112);
    expect(anchor.blockTime).toBe('2026-12-02T09:41:07.000Z');
    expect(anchor.explorerUrl).toBe(`https://explorer.solana.com/tx/${SIGNATURE}?cluster=devnet`);
  });

  it('makes the fee payer the single signer', async () => {
    const transport = fakeTransport({ payer: PAYER });
    await new MemoAnchorer({
      rpcUrl: 'http://example.invalid',
      cluster: 'mainnet-beta',
      secretKeyBase58: 'unused',
      transport,
    }).anchor(HASH);

    expect(transport.sent[0]?.keys).toEqual([{ pubkey: PAYER, isSigner: true, isWritable: false }]);
    expect(transport.sent[0]?.keys.filter((key) => key.isSigner)).toHaveLength(1);
  });

  it('returns an anchor with an error when the node rejects, and does not throw', async () => {
    const transport = fakeTransport({
      send: async () => {
        throw new Error('503 Service Unavailable');
      },
    });
    const anchor = await new MemoAnchorer({
      rpcUrl: 'http://example.invalid',
      cluster: 'devnet',
      secretKeyBase58: 'unused',
      transport,
    }).anchor(HASH);

    expect(anchor).toEqual({
      mode: 'memo',
      cluster: 'devnet',
      memo: `${MEMO_PREFIX}${HASH}`,
      signature: null,
      slot: null,
      blockTime: null,
      explorerUrl: null,
      error: '503 Service Unavailable',
    });
  });

  it('returns an anchor with an error when the signing key will not load', async () => {
    const anchor = await new MemoAnchorer({
      rpcUrl: 'http://example.invalid',
      cluster: 'devnet',
      secretKeyBase58: 'unused',
      transport: fakeTransport({ payerError: new Error('secret key decodes to 3 bytes') }),
    }).anchor(HASH);

    expect(anchor.error).toBe('secret key decodes to 3 bytes');
    expect(anchor.signature).toBeNull();
  });

  it('refuses a malformed hash without sending anything', async () => {
    const transport = fakeTransport();
    const anchor = await new MemoAnchorer({
      rpcUrl: 'http://example.invalid',
      cluster: 'devnet',
      secretKeyBase58: 'unused',
      transport,
    }).anchor('deadbeef');

    expect(transport.sent).toHaveLength(0);
    expect(anchor.signature).toBeNull();
    expect(anchor.error).toContain('64-character hex');
    expect(anchor.memo).toBe(`${MEMO_PREFIX}deadbeef`);
  });

  it('describes a non-Error rejection rather than reporting nothing', async () => {
    const anchor = await new MemoAnchorer({
      rpcUrl: 'http://example.invalid',
      cluster: 'testnet',
      secretKeyBase58: 'unused',
      transport: fakeTransport({
        send: async () => {
          throw 'blockhash not found';
        },
      }),
    }).anchor(HASH);

    expect(anchor.error).toBe('blockhash not found');
  });

  it('keeps a missing slot null rather than inventing one', async () => {
    const anchor = await new MemoAnchorer({
      rpcUrl: 'http://example.invalid',
      cluster: 'devnet',
      secretKeyBase58: 'unused',
      transport: fakeTransport({
        send: async () => ({ signature: SIGNATURE, slot: null, blockTime: null }),
      }),
    }).anchor(HASH);

    expect(anchor.error).toBeNull();
    expect(anchor.slot).toBeNull();
    expect(anchor.blockTime).toBeNull();
    expect(anchor.signature).toBe(SIGNATURE);
  });
});

describe('unixSecondsToIso', () => {
  it('converts Unix seconds, as a number or a bigint, to UTC', () => {
    expect(unixSecondsToIso(1_764_668_467)).toBe('2025-12-02T09:41:07.000Z');
    expect(unixSecondsToIso(1_764_668_467n)).toBe('2025-12-02T09:41:07.000Z');
  });

  it('keeps null as null', () => {
    expect(unixSecondsToIso(null)).toBeNull();
  });
});

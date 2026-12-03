import { loadConfig } from '@/lib/config/env';
import { canonicalize, isRecordId, verifyRecordIntegrity } from '@/lib/record';
import type { AnchorVerification } from '@/lib/solana/types';
import { verifyAnchor } from '@/lib/solana';
import { getStore } from '@/lib/store';

export const dynamic = 'force-dynamic';

/** The request body this route accepts. Every field is optional, but not every combination is. */
interface VerifyRequestBody {
  recordId?: unknown;
  recordJson?: unknown;
  hash?: unknown;
  signature?: unknown;
}

/** What this route answers. Two independent checks, reported separately and never merged. */
interface VerifyResponseBody {
  recordId: string | null;
  /** Did the JSON we were given hash to the expected value? */
  integrity: {
    ok: boolean;
    computedHash: string;
    expectedHash: string;
    error: string | null;
    /** Where the JSON came from, so the caller knows what was actually hashed. */
    source: 'request-body' | 'stored-record';
  };
  /** Did a Solana transaction commit to that hash? `checked: false` says why not. */
  anchor: {
    checked: boolean;
    reason: string | null;
    result: AnchorVerification | null;
  };
  /** The limit of what a pass means, in one sentence, returned with every answer. */
  proves: string;
}

const PROVES =
  'A passing integrity check proves the record has not changed since it was captured and ' +
  'hashed. It does not prove that Holotype reported CoinGecko’s answers honestly at ' +
  'capture time; it only shows that nobody has altered the record since.';

/**
 * Verifies a record two ways: the hash over its bytes, and the Solana transaction over the hash.
 *
 * Accepts `{ recordId }` to check a stored record, `{ recordJson, hash }` to check a document a
 * reader holds, or both — in which case the supplied JSON is what gets hashed, because the point
 * of bringing your own copy is to test it against ours. The two results are kept apart: a good
 * hash with an unreachable RPC node is reported as exactly that, never rounded up to "verified".
 */
export async function POST(request: Request): Promise<Response> {
  let body: VerifyRequestBody;
  try {
    body = (await request.json()) as VerifyRequestBody;
  } catch {
    return Response.json(
      {
        error:
          'The request body must be JSON with at least a recordId, or a recordJson and a hash.',
      },
      { status: 400 },
    );
  }

  if (typeof body !== 'object' || body === null) {
    return Response.json({ error: 'The request body must be a JSON object.' }, { status: 400 });
  }

  const recordId = typeof body.recordId === 'string' ? body.recordId.trim() : null;
  const suppliedJson = typeof body.recordJson === 'string' ? body.recordJson : null;
  const suppliedHash = typeof body.hash === 'string' ? body.hash.trim() : null;
  const suppliedSignature = typeof body.signature === 'string' ? body.signature.trim() : null;

  if (recordId === null && suppliedJson === null) {
    return Response.json(
      { error: 'Provide a recordId, or a recordJson together with the hash to check it against.' },
      { status: 400 },
    );
  }

  if (recordId !== null && !isRecordId(recordId)) {
    return Response.json(
      { error: `"${recordId}" is not a Holotype catalogue number.` },
      { status: 400 },
    );
  }

  let stored = null;
  if (recordId !== null) {
    try {
      stored = await getStore().get(recordId);
    } catch (error) {
      return Response.json(
        {
          error: 'The record store could not be read.',
          cause: error instanceof Error ? error.message : 'unknown store error',
        },
        { status: 503 },
      );
    }
    if (!stored) {
      return Response.json({ error: `No record ${recordId} exists.` }, { status: 404 });
    }
  }

  const recordJson = suppliedJson ?? (stored ? canonicalize(stored.record) : null);
  const jsonSource: 'request-body' | 'stored-record' =
    suppliedJson !== null ? 'request-body' : 'stored-record';
  const expectedHash = suppliedHash ?? stored?.hash ?? null;

  if (recordJson === null) {
    return Response.json({ error: 'No record JSON was available to hash.' }, { status: 400 });
  }
  if (expectedHash === null || expectedHash === '') {
    return Response.json(
      {
        error:
          'No expected hash was given. Supply hash, or a recordId whose stored hash can be used.',
      },
      { status: 400 },
    );
  }

  const integrity = verifyRecordIntegrity(recordJson, expectedHash);

  const config = loadConfig();
  const signature = suppliedSignature ?? stored?.anchor?.signature ?? null;
  const rpcUrl = config.anchor.rpcUrl;

  let anchor: VerifyResponseBody['anchor'];
  if (signature === null) {
    anchor = {
      checked: false,
      reason:
        stored?.anchor?.mode === 'none'
          ? 'This record was captured with anchoring switched off, so there is no transaction to check.'
          : 'No transaction signature was supplied or stored, so there is no transaction to check.',
      result: null,
    };
  } else if (!rpcUrl) {
    anchor = {
      checked: false,
      reason:
        'This deployment has no Solana RPC endpoint configured, so the transaction was not read.',
      result: null,
    };
  } else {
    try {
      const result = await verifyAnchor({
        rpcUrl,
        signature,
        expectedHash: integrity.expectedHash,
      });
      anchor = { checked: true, reason: null, result };
    } catch (error) {
      anchor = {
        checked: false,
        reason: `The Solana RPC read failed, so the transaction was not checked: ${
          error instanceof Error ? error.message : 'unknown RPC error'
        }`,
        result: null,
      };
    }
  }

  const payload: VerifyResponseBody = {
    recordId: stored?.record.recordId ?? recordId,
    integrity: {
      ok: integrity.ok,
      computedHash: integrity.computedHash,
      expectedHash: integrity.expectedHash,
      error: integrity.error,
      source: jsonSource,
    },
    anchor,
    proves: PROVES,
  };

  return Response.json(payload, { status: 200 });
}

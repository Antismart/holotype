import { isRecordId } from '@/lib/record';
import { getStore } from '@/lib/store';

export const dynamic = 'force-dynamic';

/**
 * Returns one `StoredRecord`: the record, its hash, the canonical byte count and the anchor.
 *
 * This is the convenient shape for a program. It is not the hashed document — re-serialising
 * this response will not reproduce the hash, because the hash covers only the canonical form of
 * `record`. Use `/records/<id>/raw` when the bytes matter.
 */
export async function GET(
  _request: Request,
  context: { params: Promise<{ recordId: string }> },
): Promise<Response> {
  const { recordId } = await context.params;

  if (!isRecordId(recordId)) {
    return Response.json(
      { error: `"${recordId}" is not a Holotype catalogue number.` },
      { status: 400 },
    );
  }

  let stored;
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

  return Response.json(stored, {
    status: 200,
    headers: {
      'x-holotype-hash': stored.hash,
      'x-holotype-hash-algorithm': stored.hashAlgorithm,
      'cache-control': 'public, max-age=31536000, immutable',
    },
  });
}

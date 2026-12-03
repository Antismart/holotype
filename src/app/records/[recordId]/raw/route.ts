import { canonicalize, isRecordId } from '@/lib/record';
import { getStore } from '@/lib/store';

export const dynamic = 'force-dynamic';

/**
 * Serves the exact canonical JSON that was hashed, byte for byte.
 *
 * This is the document the record's hash commits to, so it is produced by re-canonicalising the
 * stored record rather than by pretty-printing it: any reformatting here would change the hash a
 * reader computes and make an untouched record look altered. The hash is echoed in
 * `x-holotype-hash` so a client can check the two without a second request.
 *
 * It does not serve the anchor, which is deliberately outside the hashed document — fetch
 * `/api/records/<id>` for the stored record including its anchor.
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
        error: 'The record store could not be read, so no canonical JSON can be served.',
        cause: error instanceof Error ? error.message : 'unknown store error',
      },
      { status: 503 },
    );
  }

  if (!stored) {
    return Response.json({ error: `No record ${recordId} exists.` }, { status: 404 });
  }

  const canonical = canonicalize(stored.record);

  return new Response(canonical, {
    status: 200,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'content-disposition': `inline; filename="${stored.record.recordId}.json"`,
      'x-holotype-hash': stored.hash,
      'x-holotype-hash-algorithm': stored.hashAlgorithm,
      'x-holotype-record-id': stored.record.recordId,
      'x-holotype-canonicalisation': 'RFC-8785-JCS',
      'cache-control': 'public, max-age=31536000, immutable',
    },
  });
}

import { CaptureError, captureToken } from '@/lib/capture';

export const dynamic = 'force-dynamic';

/** The request body this route accepts. Anything else is a 400. */
interface CaptureRequestBody {
  mint?: unknown;
}

/**
 * Captures a token and returns the new record's catalogue number.
 *
 * `201 { recordId }` on success, `400` when the mint is not a Solana mint address, `502` when a
 * source call failed in a way that made the capture impossible, `500` when the record was built
 * but could not be stored. The API key lives only in this process; nothing about it appears in
 * the response, including in an error message.
 */
export async function POST(request: Request): Promise<Response> {
  let body: CaptureRequestBody;
  try {
    body = (await request.json()) as CaptureRequestBody;
  } catch {
    return Response.json(
      { error: 'The request body must be JSON of the form { "mint": "<address>" }.' },
      { status: 400 },
    );
  }

  if (typeof body !== 'object' || body === null || typeof body.mint !== 'string') {
    return Response.json(
      { error: 'Provide a token mint address as { "mint": "<address>" }.' },
      { status: 400 },
    );
  }

  const mint = body.mint.trim();
  if (mint === '') {
    return Response.json({ error: 'The mint address is empty.' }, { status: 400 });
  }

  try {
    const stored = await captureToken({ mint });
    return Response.json(
      { recordId: stored.record.recordId, hash: stored.hash },
      {
        status: 201,
        headers: {
          location: `/records/${stored.record.recordId}`,
          'x-holotype-hash': stored.hash,
        },
      },
    );
  } catch (error) {
    if (error instanceof CaptureError) {
      switch (error.code) {
        case 'invalid-mint':
          return Response.json({ error: error.message }, { status: 400 });
        case 'source-failure':
          return Response.json(
            {
              error: `No record was written: ${error.message}`,
              detail: 'Nothing partial is ever stored. Try again once the source responds.',
            },
            { status: 502 },
          );
        case 'store-failure':
          return Response.json(
            {
              error: `The record was built but could not be stored: ${error.message}`,
            },
            { status: 500 },
          );
        default:
          return Response.json({ error: error.message }, { status: 500 });
      }
    }
    return Response.json(
      {
        error: 'The capture failed for an unexpected reason and no record was written.',
        cause: error instanceof Error ? error.message : 'unknown error',
      },
      { status: 500 },
    );
  }
}

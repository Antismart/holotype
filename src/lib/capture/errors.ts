/** Why a capture could not produce a stored record. */
export type CaptureErrorCode = 'invalid-mint' | 'source-failure' | 'store-failure';

/**
 * A capture failure the caller can act on.
 *
 * Note what is *not* here: a single CoinGecko endpoint returning an error is not a capture
 * failure. It is recorded in `capture.sources` and the record is still produced, because a partial
 * record that says what it could not fetch is more useful — and more honest — than no record.
 * `source-failure` is reserved for a capture that produced nothing usable at all.
 */
export class CaptureError extends Error {
  constructor(
    readonly code: CaptureErrorCode,
    message: string,
    override readonly cause?: unknown,
  ) {
    super(message);
    this.name = 'CaptureError';
  }
}

import type { StoredRecord } from '@/lib/record/types';

/**
 * Where captured records live.
 *
 * Records are append-only: a capture is a statement about a moment, so it is never updated in
 * place and never deleted through this interface. Re-capturing a token produces a new record with
 * its own catalogue number, which is what makes a diff possible.
 */
export interface RecordStore {
  /** Store a record. Storing the same catalogue number twice is a programming error. */
  put(stored: StoredRecord): Promise<void>;
  get(recordId: string): Promise<StoredRecord | null>;
  /** Every record for one mint, newest capture first. */
  listByMint(mint: string, limit?: number): Promise<StoredRecord[]>;
  /** The most recent records across all mints, newest capture first. */
  listRecent(limit?: number): Promise<StoredRecord[]>;
}

/** Thrown when a store cannot complete an operation. */
export class StoreError extends Error {
  constructor(
    message: string,
    override readonly cause?: unknown,
  ) {
    super(message);
    this.name = 'StoreError';
  }
}

/** Thrown when a catalogue number is reused. */
export class DuplicateRecordError extends StoreError {
  constructor(recordId: string) {
    super(`Record ${recordId} already exists. Catalogue numbers are never reused.`);
    this.name = 'DuplicateRecordError';
  }
}

export const DEFAULT_LIST_LIMIT = 25;

/** Newest capture first, with the catalogue number as a stable tie-breaker. */
export function byCapturedAtDesc(a: StoredRecord, b: StoredRecord): number {
  if (a.record.capturedAt === b.record.capturedAt) {
    return b.record.recordId.localeCompare(a.record.recordId);
  }
  return a.record.capturedAt < b.record.capturedAt ? 1 : -1;
}

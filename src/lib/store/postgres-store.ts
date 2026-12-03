import { Pool } from 'pg';

import { parseStoredRecord } from '@/lib/record/schema';
import type { StoredRecord } from '@/lib/record/types';
import { DEFAULT_LIST_LIMIT, DuplicateRecordError, type RecordStore, StoreError } from './types';

/**
 * Postgres-backed storage: an index of columns worth querying, plus the record as `jsonb`.
 *
 * The record is stored whole and unmodified rather than spread across normalised tables. That is
 * deliberate: the hash commits to the exact JSON, so any reshaping on the way in or out risks
 * serving something that no longer hashes to the value anchored on Solana. Columns are projections
 * for querying, never the source of truth.
 */
export class PostgresRecordStore implements RecordStore {
  private readonly pool: Pool;
  private ready: Promise<void> | null = null;

  constructor(connectionString: string) {
    this.pool = new Pool({ connectionString, max: 4 });
  }

  /** Create the table on first use so a fresh database needs no separate migration step. */
  private async ensureSchema(): Promise<void> {
    this.ready ??= this.pool
      .query(
        `CREATE TABLE IF NOT EXISTS holotype_records (
           record_id      text PRIMARY KEY,
           mint           text NOT NULL,
           captured_at    timestamptz NOT NULL,
           hash           text NOT NULL,
           anchor_mode    text,
           anchor_signature text,
           payload        jsonb NOT NULL
         );
         CREATE INDEX IF NOT EXISTS holotype_records_mint_captured_at_idx
           ON holotype_records (mint, captured_at DESC);
         CREATE INDEX IF NOT EXISTS holotype_records_captured_at_idx
           ON holotype_records (captured_at DESC);`,
      )
      .then(() => undefined);
    return this.ready;
  }

  async put(stored: StoredRecord): Promise<void> {
    await this.ensureSchema();
    try {
      await this.pool.query(
        `INSERT INTO holotype_records
           (record_id, mint, captured_at, hash, anchor_mode, anchor_signature, payload)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
          stored.record.recordId,
          stored.record.identity.mint,
          stored.record.capturedAt,
          stored.hash,
          stored.anchor?.mode ?? null,
          stored.anchor?.signature ?? null,
          JSON.stringify(stored),
        ],
      );
    } catch (cause) {
      if (isUniqueViolation(cause)) throw new DuplicateRecordError(stored.record.recordId);
      throw new StoreError(`Could not store record ${stored.record.recordId}.`, cause);
    }
  }

  async get(recordId: string): Promise<StoredRecord | null> {
    await this.ensureSchema();
    const result = await this.pool.query<{ payload: unknown }>(
      'SELECT payload FROM holotype_records WHERE record_id = $1',
      [recordId],
    );
    const row = result.rows[0];
    return row ? parseStoredRecord(row.payload) : null;
  }

  async listByMint(mint: string, limit: number = DEFAULT_LIST_LIMIT): Promise<StoredRecord[]> {
    await this.ensureSchema();
    const result = await this.pool.query<{ payload: unknown }>(
      `SELECT payload FROM holotype_records
       WHERE mint = $1
       ORDER BY captured_at DESC, record_id DESC
       LIMIT $2`,
      [mint, limit],
    );
    return result.rows.map((row) => parseStoredRecord(row.payload));
  }

  async listRecent(limit: number = DEFAULT_LIST_LIMIT): Promise<StoredRecord[]> {
    await this.ensureSchema();
    const result = await this.pool.query<{ payload: unknown }>(
      `SELECT payload FROM holotype_records
       ORDER BY captured_at DESC, record_id DESC
       LIMIT $1`,
      [limit],
    );
    return result.rows.map((row) => parseStoredRecord(row.payload));
  }

  /** Release pooled connections. */
  async close(): Promise<void> {
    await this.pool.end();
  }
}

function isUniqueViolation(cause: unknown): boolean {
  return typeof cause === 'object' && cause !== null && 'code' in cause && cause.code === '23505';
}

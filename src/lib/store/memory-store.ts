import type { StoredRecord } from '@/lib/record/types';
import {
  byCapturedAtDesc,
  DEFAULT_LIST_LIMIT,
  DuplicateRecordError,
  type RecordStore,
} from './types';

/**
 * An in-process store.
 *
 * Used by tests and by `HOLOTYPE_STORE=memory`. Contents are lost when the process exits, which
 * is why it is not the default: a demo that loses its day-2 record has nothing to diff against.
 */
export class MemoryRecordStore implements RecordStore {
  private readonly records = new Map<string, StoredRecord>();

  async put(stored: StoredRecord): Promise<void> {
    if (this.records.has(stored.record.recordId)) {
      throw new DuplicateRecordError(stored.record.recordId);
    }
    this.records.set(stored.record.recordId, stored);
  }

  async get(recordId: string): Promise<StoredRecord | null> {
    return this.records.get(recordId) ?? null;
  }

  async listByMint(mint: string, limit: number = DEFAULT_LIST_LIMIT): Promise<StoredRecord[]> {
    return [...this.records.values()]
      .filter((entry) => entry.record.identity.mint === mint)
      .sort(byCapturedAtDesc)
      .slice(0, limit);
  }

  async listRecent(limit: number = DEFAULT_LIST_LIMIT): Promise<StoredRecord[]> {
    return [...this.records.values()].sort(byCapturedAtDesc).slice(0, limit);
  }

  /** Empty the store. For tests only. */
  clear(): void {
    this.records.clear();
  }
}

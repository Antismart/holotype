import { randomBytes } from 'node:crypto';
import { mkdir, readdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { parseStoredRecord } from '@/lib/record/schema';
import type { StoredRecord } from '@/lib/record/types';
import {
  byCapturedAtDesc,
  DEFAULT_LIST_LIMIT,
  DuplicateRecordError,
  type RecordStore,
  StoreError,
} from './types';

/**
 * One JSON file per record under a directory, which survives a restart with no database.
 *
 * This is the default store because the demo depends on records captured days apart still being
 * there. Writes go to a temporary file and are renamed into place, so a crash mid-write cannot
 * leave a half-written record that would then fail to verify.
 *
 * It reads the whole directory to list, so it is fine for a hackathon's volume and wrong for
 * production — that is what the Postgres store is for.
 */
export class FileRecordStore implements RecordStore {
  constructor(private readonly directory: string) {}

  private filePath(recordId: string): string {
    // Catalogue numbers are validated upstream; re-check here so this store cannot be used to
    // write outside its directory even if a caller passes something unexpected.
    if (!/^[A-Z0-9-]{1,64}$/.test(recordId)) {
      throw new StoreError(`Refusing to use "${recordId}" as a file name.`);
    }
    return path.join(this.directory, `${recordId}.json`);
  }

  async put(stored: StoredRecord): Promise<void> {
    await mkdir(this.directory, { recursive: true });
    const target = this.filePath(stored.record.recordId);
    if (await this.exists(target)) {
      throw new DuplicateRecordError(stored.record.recordId);
    }
    const temporary = `${target}.${randomBytes(6).toString('hex')}.tmp`;
    try {
      await writeFile(temporary, `${JSON.stringify(stored, null, 2)}\n`, 'utf8');
      await rename(temporary, target);
    } catch (cause) {
      throw new StoreError(`Could not write record ${stored.record.recordId}.`, cause);
    }
  }

  async get(recordId: string): Promise<StoredRecord | null> {
    try {
      const text = await readFile(this.filePath(recordId), 'utf8');
      return parseStoredRecord(JSON.parse(text));
    } catch (cause) {
      if (isNotFound(cause)) return null;
      throw new StoreError(`Could not read record ${recordId}.`, cause);
    }
  }

  async listByMint(mint: string, limit: number = DEFAULT_LIST_LIMIT): Promise<StoredRecord[]> {
    const all = await this.readAll();
    return all
      .filter((entry) => entry.record.identity.mint === mint)
      .sort(byCapturedAtDesc)
      .slice(0, limit);
  }

  async listRecent(limit: number = DEFAULT_LIST_LIMIT): Promise<StoredRecord[]> {
    const all = await this.readAll();
    return all.sort(byCapturedAtDesc).slice(0, limit);
  }

  private async readAll(): Promise<StoredRecord[]> {
    let names: string[];
    try {
      names = await readdir(this.directory);
    } catch (cause) {
      if (isNotFound(cause)) return [];
      throw new StoreError(`Could not list records in ${this.directory}.`, cause);
    }

    const records: StoredRecord[] = [];
    for (const name of names) {
      if (!name.endsWith('.json')) continue;
      const text = await readFile(path.join(this.directory, name), 'utf8');
      // A file that no longer parses is a real problem, but it must not take the whole index down:
      // report it and keep going so the rest of the catalogue stays readable.
      try {
        records.push(parseStoredRecord(JSON.parse(text)));
      } catch (cause) {
        console.error(`Skipping unreadable record file ${name}:`, cause);
      }
    }
    return records;
  }

  private async exists(target: string): Promise<boolean> {
    try {
      await readFile(target);
      return true;
    } catch {
      return false;
    }
  }
}

function isNotFound(cause: unknown): boolean {
  return typeof cause === 'object' && cause !== null && 'code' in cause && cause.code === 'ENOENT';
}

import path from 'node:path';

import { getConfig } from '@/lib/config/env';

import { FileRecordStore } from './file-store';
import { MemoryRecordStore } from './memory-store';
import { PostgresRecordStore } from './postgres-store';
import type { RecordStore } from './types';

export { FileRecordStore } from './file-store';
export { MemoryRecordStore } from './memory-store';
export { PostgresRecordStore } from './postgres-store';
export {
  byCapturedAtDesc,
  DEFAULT_LIST_LIMIT,
  DuplicateRecordError,
  type RecordStore,
  StoreError,
} from './types';

/** Where the file store keeps records when `HOLOTYPE_STORE=file`. */
export const FILE_STORE_DIRECTORY = path.join(process.cwd(), '.holotype', 'records');

let instance: RecordStore | null = null;

/**
 * The store this process should use, chosen by configuration and created once.
 *
 * Next.js reloads modules in development, so the instance is cached at module scope rather than
 * created per request — otherwise the memory store would lose its contents between navigations.
 */
export function getStore(): RecordStore {
  if (instance) return instance;
  const config = getConfig();
  switch (config.store) {
    case 'memory':
      instance = new MemoryRecordStore();
      break;
    case 'postgres':
      // loadConfig has already rejected 'postgres' without a DSN.
      instance = new PostgresRecordStore(config.databaseUrl as string);
      break;
    case 'file':
      instance = new FileRecordStore(FILE_STORE_DIRECTORY);
      break;
  }
  return instance;
}

/** Replace the process store. For tests only. */
export function setStore(store: RecordStore | null): void {
  instance = store;
}

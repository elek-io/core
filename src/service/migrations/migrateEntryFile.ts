import type { Version } from '../../schema/baseSchema.js';
import {
  entryFileSchema,
  migrateEntrySchema,
  type EntryFile,
} from '../../schema/index.js';
import { applyMigrations } from './applyMigrations.js';
import { migrating } from './migrating.js';
import { entryMigrations } from './entryMigrations.js';

/**
 * Upgrades a potentially outdated raw Entry file through the entry migration
 * chain and parses it into the current `EntryFile` shape.
 *
 * `fromVersion` is the Core version of the `project.json` the file belongs
 * to, because no other file carries one.
 *
 * The pure transform behind `EntryService.migrate` (and, through it,
 * `ProjectService.upgrade`) and `ReferenceService.readEntryFileMigrating`. It
 * lives beside `applyMigrations` / `entryMigrations` so the read-with-migrate
 * reader and the public `migrate` method share one implementation.
 */
export function migrateEntryFile(
  fromVersion: Version,
  potentiallyOutdatedEntryFile: unknown
): EntryFile {
  return migrating('Entry', () => {
    const loose = migrateEntrySchema.parse(potentiallyOutdatedEntryFile);
    const migrated = applyMigrations(loose, entryMigrations, fromVersion);
    return entryFileSchema.parse(migrated);
  });
}

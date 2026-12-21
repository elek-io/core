import type { Version } from '../../schema/baseSchema.js';
import {
  collectionFileSchema,
  migrateCollectionSchema,
  type CollectionFile,
} from '../../schema/index.js';
import { applyMigrations } from './applyMigrations.js';
import { migrating } from './migrating.js';
import { collectionMigrations } from './collectionMigrations.js';

/**
 * Upgrades a potentially outdated raw Collection file through the collection
 * migration chain and parses it into the current `CollectionFile` shape.
 *
 * `fromVersion` is the Core version of the `project.json` the file belongs
 * to, because no other file carries one.
 *
 * The pure transform behind `CollectionService.migrate` and the release
 * diff's reads at a git ref, which share it the way `migrateEntryFile` is
 * shared.
 */
export function migrateCollectionFile(
  fromVersion: Version,
  potentiallyOutdatedCollectionFile: unknown
): CollectionFile {
  return migrating('Collection', () => {
    const loose = migrateCollectionSchema.parse(
      potentiallyOutdatedCollectionFile
    );
    const migrated = applyMigrations(loose, collectionMigrations, fromVersion);
    return collectionFileSchema.parse(migrated);
  });
}

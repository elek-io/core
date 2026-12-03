import {
  destinationFileSchema,
  migrateDestinationSchema,
  type DestinationFile,
} from '../../schema/index.js';
import { applyMigrations } from './applyMigrations.js';
import { migrating } from './migrating.js';
import { destinationMigrations } from './destinationMigrations.js';

/**
 * Upgrades a potentially outdated raw Destination file through the
 * destination migration chain and parses it into the current
 * `DestinationFile` shape.
 *
 * The pure transform behind `DestinationService.migrate` and the release
 * diff's reads at a git ref, which share it the way `migrateEntryFile` is
 * shared.
 */
export function migrateDestinationFile(
  coreVersion: string,
  potentiallyOutdatedDestinationFile: unknown
): DestinationFile {
  return migrating('Destination', () => {
    const loose = migrateDestinationSchema.parse(
      potentiallyOutdatedDestinationFile
    );
    const migrated = applyMigrations(loose, destinationMigrations, coreVersion);
    return destinationFileSchema.parse(migrated);
  });
}

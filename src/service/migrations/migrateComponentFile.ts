import type { Version } from '../../schema/baseSchema.js';
import {
  componentFileSchema,
  migrateComponentSchema,
  type ComponentFile,
} from '../../schema/index.js';
import { applyMigrations } from './applyMigrations.js';
import { migrating } from './migrating.js';
import { componentMigrations } from './componentMigrations.js';

/**
 * Upgrades a potentially outdated raw Component file through the component
 * migration chain and parses it into the current `ComponentFile` shape.
 *
 * `fromVersion` is the Core version of the `project.json` the file belongs
 * to, because no other file carries one.
 *
 * The pure transform behind `ComponentService.migrate` and the release
 * diff's reads at a git ref, which share it the way `migrateEntryFile` is
 * shared.
 */
export function migrateComponentFile(
  fromVersion: Version,
  potentiallyOutdatedComponentFile: unknown
): ComponentFile {
  return migrating('Component', () => {
    const loose = migrateComponentSchema.parse(
      potentiallyOutdatedComponentFile
    );
    const migrated = applyMigrations(loose, componentMigrations, fromVersion);
    return componentFileSchema.parse(migrated);
  });
}

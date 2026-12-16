import type { Migration } from '../../schema/migrationSchema.js';
import type { Version } from '../../schema/baseSchema.js';
import {
  compareCoreVersion,
  versionSkewError,
} from '../../util/coreVersion.js';

/**
 * Walks `data` forward from `fromVersion`, one registered migration at a
 * time. It clones its input and reads no disk.
 *
 * `fromVersion` is the Core version of the `project.json` the data belongs
 * to, because no other file carries one. Data a newer major or minor wrote
 * throws `VersionSkew` naming both versions rather than being migrated, and
 * an older version with no migration whose `from` matches is assumed
 * backward-compatible and handed back as it is.
 */
export function applyMigrations(
  data: Record<string, unknown>,
  migrations: Migration[],
  fromVersion: Version
): Record<string, unknown> {
  if (compareCoreVersion(fromVersion) === 'newer') {
    throw versionSkewError({
      what: 'The data',
      version: fromVersion,
      comparison: 'newer',
    });
  }

  let current = structuredClone(data);
  let version = fromVersion;
  for (;;) {
    const migration = migrations.find((candidate) => {
      return candidate.from === version;
    });
    if (migration === undefined) {
      return current;
    }
    current = migration.run(current);
    version = migration.to;
  }
}

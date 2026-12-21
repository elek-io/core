import type { Version } from '../../schema/baseSchema.js';
import {
  contractFileSchema,
  migrateContractSchema,
  type ContractFile,
} from '../../schema/index.js';
import { applyMigrations } from './applyMigrations.js';
import { migrating } from './migrating.js';
import { contractMigrations } from './contractMigrations.js';

/**
 * Upgrades a potentially outdated raw Contract file through the contract
 * migration chain and parses it into the current `ContractFile` shape.
 *
 * Only `contract.json` goes through here. The `<version>.json` copies beside
 * it are no object files, so no Project upgrade rewrites one. `fromVersion`
 * is the Core version of the `project.json` the file belongs to, because no
 * other file carries one.
 *
 * The pure transform behind `ContractService.migrate` and the release diff's
 * reads at a git ref, which share it the way `migrateEntryFile` is shared.
 */
export function migrateContractFile(
  fromVersion: Version,
  potentiallyOutdatedContractFile: unknown
): ContractFile {
  return migrating('Contract', () => {
    const loose = migrateContractSchema.parse(potentiallyOutdatedContractFile);
    const migrated = applyMigrations(loose, contractMigrations, fromVersion);
    return contractFileSchema.parse(migrated);
  });
}

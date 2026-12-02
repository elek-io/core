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
 * it are no object files, and the Collections and Components they carry are
 * the theme's rather than the Project's, so no Project upgrade rewrites one.
 *
 * The pure transform behind `ContractService.migrate` and the release diff's
 * reads at a git ref, which share it the way `migrateEntryFile` is shared.
 */
export function migrateContractFile(
  coreVersion: string,
  potentiallyOutdatedContractFile: unknown
): ContractFile {
  return migrating('Contract', () => {
    const loose = migrateContractSchema.parse(potentiallyOutdatedContractFile);
    const migrated = applyMigrations(loose, contractMigrations, coreVersion);
    return contractFileSchema.parse(migrated);
  });
}

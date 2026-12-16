import { z } from '@hono/zod-openapi';
import { versionSchema, type Version } from './baseSchema.js';

/**
 * The least `project.json` has to satisfy for its Core version to be read, a
 * version to compare.
 *
 * The guard and the upgrade read it before any current schema applies to it,
 * because one an older Core wrote may not satisfy that schema. That is the
 * point of the upgrade. Every other key passes through untouched.
 */
export const upgradeableFileSchema = z.looseObject({
  coreVersion: versionSchema,
});
export type UpgradeableFile = z.infer<typeof upgradeableFileSchema>;

export interface Migration {
  /** The coreVersion this migration transforms FROM (exact match) */
  from: Version;
  /** The coreVersion after this migration has been applied */
  to: Version;
  /**
   * Pure function: receives loose-parsed data, returns a new transformed object.
   * Must NOT mutate the input. Must NOT set `coreVersion`, which only
   * `project.json` carries.
   */
  run: (data: Record<string, unknown>) => Record<string, unknown>;
}

import Semver from 'semver';
import * as packageJson from '../../package.json' with { type: 'json' };
import type { Version } from '../schema/baseSchema.js';
import type { CoreErrorReason } from '../schema/serviceSchema.js';
import { CoreError } from './shared.js';

/**
 * The version of the Core that is installed, which every Project and every
 * published Contract is held to.
 *
 * Read from the package rather than passed in, so the comparison below is
 * the same wherever it is made.
 */
export const installedCoreVersion: Version = packageJson.default.version;

/**
 * How the Core that wrote something compares with the installed one: the
 * same major and minor, an older or a newer one.
 */
export type CoreVersionComparison = 'same' | 'older' | 'newer';

/** The reason each direction of the skew carries, for an app to branch on */
const reasons: Record<
  Exclude<CoreVersionComparison, 'same'>,
  CoreErrorReason
> = {
  older: 'older_core_version',
  newer: 'newer_core_version',
};

/**
 * Whether the given Core version has the same, an older or a newer major and
 * minor than the installed Core, with the patch ignored.
 *
 * A patch never changes the shape of a stored file, so two Cores of one
 * minor read and write each other's Projects whichever patch is newer.
 *
 * @see ../../docs/schema-changes.md
 */
export function compareCoreVersion(version: Version): CoreVersionComparison {
  const installed = {
    major: Semver.major(installedCoreVersion),
    minor: Semver.minor(installedCoreVersion),
  };
  const found = { major: Semver.major(version), minor: Semver.minor(version) };
  if (found.major !== installed.major) {
    return found.major > installed.major ? 'newer' : 'older';
  }
  if (found.minor !== installed.minor) {
    return found.minor > installed.minor ? 'newer' : 'older';
  }
  return 'same';
}

/**
 * The `VersionSkew` for something a Core of another major and minor wrote,
 * naming both versions and the way out of each direction: an update of the
 * dependency for a newer one, an upgrade of the Project for an older one.
 *
 * `what` opens the message, such as `Project "<id>"`.
 */
export function versionSkewError(props: {
  what: string;
  version: Version;
  comparison: Exclude<CoreVersionComparison, 'same'>;
}): CoreError {
  const wayOut =
    props.comparison === 'newer'
      ? `Update the "@elek-io/core" dependency to "${props.version}" or newer.`
      : 'Upgrade the Project with "projects.upgrade()", which writes the Project in the shape this Core reads.';
  return CoreError.versionSkew(
    `${props.what} was written by @elek-io/core "${props.version}" while "${installedCoreVersion}" is installed, which reads the major and minor of its own version only. ${wayOut}`,
    undefined,
    reasons[props.comparison]
  );
}

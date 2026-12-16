import Semver from 'semver';
import { describe, expect, it } from 'vitest';
import {
  compareCoreVersion,
  installedCoreVersion,
  versionSkewError,
} from './coreVersion.js';

/**
 * The one comparison every guard, every migration and every Contract read
 * asks: does this version's major and minor match the installed Core's?
 *
 * Every version here is derived from the installed one, so the suite says
 * the same thing after every release.
 */

const major = Semver.major(installedCoreVersion);
const minor = Semver.minor(installedCoreVersion);
const patch = Semver.patch(installedCoreVersion);

// 0.0.x has no older Core to compare with, which no release reaches again
const olderMinor = minor > 0 ? `${major}.${minor - 1}.0` : `${major - 1}.0.0`;

describe('the patch is ignored', function () {
  it.each([
    ['the installed version itself', installedCoreVersion],
    ['a newer patch', `${major}.${minor}.${patch + 1}`],
    ['the first patch of the same minor', `${major}.${minor}.0`],
    ['a pre-release of the same minor', `${major}.${minor}.${patch}-beta.1`],
  ])('%s is the same', function (_label, version) {
    expect(compareCoreVersion(version)).toEqual('same');
  });
});

describe('another major or minor', function () {
  it.each([
    ['the next minor', `${major}.${minor + 1}.0`],
    ['the next major', `${major + 1}.0.0`],
    ['a far newer minor', `${major}.${minor + 9}.7`],
  ])('%s is newer', function (_label, version) {
    expect(compareCoreVersion(version)).toEqual('newer');
  });

  it.each([
    ['the previous minor', olderMinor],
    ['a far older minor', minor > 9 ? `${major}.${minor - 9}.3` : olderMinor],
  ])('%s is older', function (_label, version) {
    expect(compareCoreVersion(version)).toEqual('older');
  });
});

describe('the refusal', function () {
  it('names both versions and the dependency update for a newer Core', function () {
    const version = `${major}.${minor + 1}.0`;
    const error = versionSkewError({
      what: 'Project "a"',
      version,
      comparison: 'newer',
    });

    expect(error.type).toEqual('VersionSkew');
    expect(error.reason).toEqual('newer_core_version');
    expect(error.message).toContain(version);
    expect(error.message).toContain(installedCoreVersion);
    expect(error.message).toContain('Update the "@elek-io/core" dependency');
  });

  it('names both versions and the upgrade for an older Core', function () {
    const error = versionSkewError({
      what: 'Project "a"',
      version: olderMinor,
      comparison: 'older',
    });

    expect(error.type).toEqual('VersionSkew');
    expect(error.reason).toEqual('older_core_version');
    expect(error.message).toContain(olderMinor);
    expect(error.message).toContain(installedCoreVersion);
    expect(error.message).toContain('projects.upgrade()');
  });
});

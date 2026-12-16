import Semver from 'semver';
import { describe, expect, it } from 'vitest';
import type { Migration } from '../../schema/migrationSchema.js';
import { installedCoreVersion } from '../../util/coreVersion.js';
import { CoreError } from '../../util/shared.js';
import { applyMigrations } from './applyMigrations.js';

/**
 * Every version below is older than any Core that was ever released, or is
 * derived from the installed one, because the chain starts at the version of
 * the Project's own `project.json` and anything newer is refused.
 */

describe('applyMigrations', () => {
  it('leaves data unchanged when the migration array is empty', () => {
    const data = { name: 'test' };
    const result = applyMigrations(data, [], '0.1.0');

    expect(result).toStrictEqual({ name: 'test' });
  });

  it('writes no Core version into the data it migrates', () => {
    const migrations: Migration[] = [
      {
        from: '0.1.0',
        to: '0.2.0',
        run: (data) => ({ ...data, newField: 'added' }),
      },
    ];
    const result = applyMigrations({ name: 'test' }, migrations, '0.1.0');

    expect(result['coreVersion']).toBeUndefined();
    expect(result['newField']).toBe('added');
    expect(result['name']).toBe('test');
  });

  it('applies a multi-step chain sequentially', () => {
    const migrations: Migration[] = [
      {
        from: '0.1.0',
        to: '0.2.0',
        run: (data) => ({ ...data, step1: true }),
      },
      {
        from: '0.2.0',
        to: '0.3.0',
        run: (data) => ({ ...data, step2: true }),
      },
    ];
    const result = applyMigrations({}, migrations, '0.1.0');

    expect(result['step1']).toBe(true);
    expect(result['step2']).toBe(true);
  });

  it('runs nothing when no migration matches the version it starts from', () => {
    const migrations: Migration[] = [
      {
        from: '0.1.0',
        to: '0.2.0',
        run: (data) => ({ ...data, transformed: true }),
      },
    ];
    const result = applyMigrations({ name: 'test' }, migrations, '0.1.5');

    expect(result['name']).toBe('test');
    expect(result['transformed']).toBeUndefined();
  });

  it('does not mutate the original data (deep clone)', () => {
    const migrations: Migration[] = [
      {
        from: '0.1.0',
        to: '0.2.0',
        run: (data) => {
          const result = { ...data };
          result['nested'] = { changed: true };
          return result;
        },
      },
    ];
    const data = { nested: { original: true } };
    const result = applyMigrations(data, migrations, '0.1.0');

    expect(data.nested['original']).toBe(true);
    expect((result['nested'] as Record<string, unknown>)['changed']).toBe(true);
  });

  it('throws VersionSkew for a newer minor than the installed Core', () => {
    const newer = `${Semver.major(installedCoreVersion)}.${
      Semver.minor(installedCoreVersion) + 1
    }.0`;

    let error: unknown = null;
    try {
      applyMigrations({ name: 'test' }, [], newer);
    } catch (e) {
      error = e;
    }

    expect(error).toBeInstanceOf(CoreError);
    expect(error instanceof CoreError && error.type).toEqual('VersionSkew');
    expect(error instanceof CoreError && error.reason).toEqual(
      'newer_core_version'
    );
    expect(error instanceof CoreError && error.message).toContain(newer);
    expect(error instanceof CoreError && error.message).toContain(
      installedCoreVersion
    );
  });

  it('migrates a newer patch of the installed minor, which changes nothing', () => {
    const newerPatch = `${Semver.major(installedCoreVersion)}.${Semver.minor(
      installedCoreVersion
    )}.${Semver.patch(installedCoreVersion) + 1}`;

    expect(applyMigrations({ name: 'test' }, [], newerPatch)).toStrictEqual({
      name: 'test',
    });
  });
});

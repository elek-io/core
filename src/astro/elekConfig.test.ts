import { describe, expect, expectTypeOf, it } from 'vitest';
import {
  assertElekConfig,
  defineElekConfig,
  type ElekConfig,
} from './elekConfig.js';
import { installedCoreVersion } from '../util/coreVersion.js';
import { CoreError } from '../util/shared.js';

const projectId = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';

function expectBadRequest(fn: () => unknown, contains: string): void {
  let error: unknown = null;
  try {
    fn();
  } catch (e) {
    error = e;
  }

  expect(error).toBeInstanceOf(CoreError);
  expect(error instanceof CoreError && error.type).toEqual('BadRequest');
  expect(error instanceof CoreError && error.message).toContain(contains);
}

/** The smallest Contract a theme can state, which needs no Collection */
function contract() {
  return {
    coreVersion: installedCoreVersion,
    name: '@acme/dealer-site',
    version: '1.0.0',
    destinationType: 'website',
    author: null,
    description: null,
    languages: ['en'],
    collections: [],
    components: [],
  };
}

describe('defineElekConfig', function () {
  it('should return the very same object it validated', function () {
    const input = {
      projects: {
        website: { id: projectId, remoteUrl: 'https://example.com/repo.git' },
      },
    };

    expect(defineElekConfig(input)).toBe(input);
  });

  it('should accept a declaration without a remoteUrl', function () {
    // A purely local Project managed by the Desktop app has no remote
    // to provision from, only the loaders read it
    const config: ElekConfig = defineElekConfig({
      projects: { website: { id: projectId } },
    });

    expect(config.projects['website']?.remoteUrl).toBeUndefined();
  });

  it('should accept every channel and an exact version as ref', function () {
    const remoteUrl = 'https://example.com/repo.git';

    expect(() =>
      defineElekConfig({
        projects: {
          a: { id: projectId, remoteUrl, ref: 'release' },
          b: { id: projectId, remoteUrl, ref: 'preview' },
          c: { id: projectId, remoteUrl, ref: 'draft' },
          d: { id: projectId, remoteUrl, ref: '1.4.0' },
          e: { id: projectId, remoteUrl, ref: '1.5.0-preview.2' },
        },
      })
    ).not.toThrow();
  });

  it('should reject a ref on a Project declared without a remoteUrl', function () {
    // Only elek() reads the ref, and it provisions from the remoteUrl, so
    // such a declaration would build whatever the data directory holds
    // while asking for something else
    for (const ref of ['release', 'preview', 'draft', '1.4.0']) {
      expectBadRequest(
        () =>
          defineElekConfig({ projects: { website: { id: projectId, ref } } }),
        'projects.website.ref'
      );
    }

    // A config that skipped defineElekConfig fails the same way, and the
    // message says what to do about it
    expectBadRequest(
      () =>
        assertElekConfig({
          projects: { website: { id: projectId, ref: 'release' } },
        }),
      'add a remoteUrl'
    );
  });

  it('should reject an id that is not a UUID', function () {
    expectBadRequest(
      () => defineElekConfig({ projects: { website: { id: 'not-a-uuid' } } }),
      'projects.website.id'
    );
  });

  it('should reject a ref that is neither a channel nor a version', function () {
    for (const ref of ['latest', 'production']) {
      expectBadRequest(
        () =>
          defineElekConfig({
            projects: { website: { id: projectId, ref } },
          }),
        'projects.website.ref'
      );
    }
  });

  it('should reject an empty remoteUrl', function () {
    expectBadRequest(
      () =>
        defineElekConfig({
          projects: { website: { id: projectId, remoteUrl: '   ' } },
        }),
      'projects.website.remoteUrl'
    );
  });

  it('should reject a config without any Project', function () {
    expectBadRequest(() => defineElekConfig({ projects: {} }), 'at least one');
  });

  it('should reject an alias that does not concatenate cleanly in camelCase', function () {
    // Aliases prefix the derived collection keys, so a hyphen or an
    // uppercase first letter would produce an unreadable key
    for (const alias of ['my-site', 'My site', 'Website', '1website', '']) {
      expectBadRequest(
        () => defineElekConfig({ projects: { [alias]: { id: projectId } } }),
        'lowercase letter'
      );
    }
  });

  it('should name the offending alias in the error', function () {
    expectBadRequest(
      () => defineElekConfig({ projects: { 'my-site': { id: projectId } } }),
      'my-site'
    );
  });

  it('should reject an unknown key instead of silently stripping it', function () {
    expectBadRequest(
      () =>
        defineElekConfig({
          projects: { website: { id: projectId, remotUrl: 'typo' } },
        }),
      'remotUrl'
    );
    expectBadRequest(
      () => defineElekConfig({ projects: {}, prjects: {} }),
      'prjects'
    );
  });

  it('should accept a Destination with the site own Contract beside it', function () {
    expect(() =>
      defineElekConfig({
        projects: { website: { id: projectId, destination: 'acme.example' } },
        contract: contract(),
      })
    ).not.toThrow();
  });

  it('should reject a Destination without the Contract that fills it', function () {
    expectBadRequest(
      () =>
        defineElekConfig({
          projects: { website: { id: projectId, destination: 'acme.example' } },
        }),
      'names a Destination, so add'
    );
  });

  it('should reject a Contract no declared Project reads', function () {
    expectBadRequest(
      () =>
        defineElekConfig({
          projects: { website: { id: projectId } },
          contract: contract(),
        }),
      'nothing reads this Contract'
    );
  });

  it('should reject a Contract that names no Core version', function () {
    const { coreVersion: _, ...withoutTheVersion } = contract();

    expectBadRequest(
      () =>
        defineElekConfig({
          projects: { website: { id: projectId, destination: 'website' } },
          contract: withoutTheVersion,
        }),
      'names no Core version of its own'
    );
  });

  it('should reject a Contract that states no Destination type', function () {
    const { destinationType: _, ...withoutTheType } = contract();

    expectBadRequest(
      () =>
        defineElekConfig({
          projects: { website: { id: projectId, destination: 'website' } },
          contract: withoutTheType,
        }),
      'states no Destination type. Write "destinationType": "website" into it'
    );
  });

  it('should reject a Contract a newer Core exported', function () {
    let error: unknown = null;
    try {
      defineElekConfig({
        projects: { website: { id: projectId, destination: 'website' } },
        contract: { ...contract(), coreVersion: '999.0.0' },
      });
    } catch (caught) {
      error = caught;
    }

    expect(error).toBeInstanceOf(CoreError);
    expect(error instanceof CoreError && error.type).toEqual('VersionSkew');
    expect(error instanceof CoreError && error.reason).toEqual(
      'newer_core_version'
    );
    expect(error instanceof CoreError && error.message).toContain('999.0.0');
  });

  it('should take a Contract an older Core exported that states every key', function () {
    expect(() =>
      defineElekConfig({
        projects: { website: { id: projectId, destination: 'website' } },
        contract: { ...contract(), coreVersion: '0.1.0' },
      })
    ).not.toThrow();
  });

  it('should reject a contract that is no Contract', function () {
    expectBadRequest(
      () =>
        defineElekConfig({
          projects: { website: { id: projectId, destination: 'acme.example' } },
          contract: { name: 'Not A Contract' },
        }),
      'contract'
    );
  });

  it('should keep the alias literals in the returned type', function () {
    const config = defineElekConfig({
      projects: {
        website: { id: projectId },
        shop: { id: projectId },
      },
    });

    expectTypeOf<keyof typeof config.projects>().toEqualTypeOf<
      'website' | 'shop'
    >();
    // A config is still assignable to the widened interface every
    // entry point accepts
    expectTypeOf(config).toExtend<ElekConfig>();
  });
});

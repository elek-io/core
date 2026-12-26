import Fs from 'fs-extra';
import Path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CONTRACT_FILE_NAME } from '../schema/index.js';
import type { Contract, Destination } from '../schema/index.js';
import core, { uuid } from '../test/setup.js';
import {
  contractFileOf,
  createFakeTheme,
  writeKeptContract,
} from '../test/theme.js';
import {
  createCollection,
  createProject,
  createTmpCore,
  expectCoreError,
} from '../test/util.js';

/**
 * Moving the theme of a Project's websites to another git address, against
 * real repositories. A local bare repository is an address a Project's remote
 * takes too, so these need no git host.
 */
describe('a theme that moved to another address', function () {
  let projectId = '';
  let destroy: () => Promise<void>;
  let contract: Contract;

  beforeAll(async function () {
    const project = await createProject();
    projectId = project.id;
    destroy = project.destroy;
    await createCollection(projectId);
    contract = await core.contracts.export({
      projectId,
      name: '@acme/dealer-site',
      version: '1.0.0',
      destinationType: 'website',
    });
  });

  afterAll(async function () {
    await destroy();
  });

  /** The Project's own Contract at another version, unchanged otherwise */
  function at(version: string): Contract {
    return { ...structuredClone(contract), version };
  }

  /** The Contract at another version, with a field the Project does not have */
  function changed(version: string): Contract {
    const next = at(version);
    next.collections[0]?.fieldDefinitions.push({
      id: uuid(),
      slug: 'subtitle',
      valueType: 'string',
      fieldType: 'text',
      label: { en: 'Subtitle', de: 'Untertitel' },
      description: null,
      defaultValue: null,
      isRequired: false,
      isDisabled: false,
      isUnique: false,
      inputWidth: '12',
      min: null,
      max: null,
    });
    return next;
  }

  /** A theme that released every Contract given, at its own version */
  async function themeWith(contracts: Contract[]) {
    const theme = await createFakeTheme();
    for (const released of contracts) {
      await theme.release({
        tag: `v${released.version}`,
        files: contractFileOf(released),
      });
    }
    return theme;
  }

  /** A website of the Project on a theme, at the version given */
  async function websiteOn(
    theme: { url: string },
    options: { name?: string; version?: string } = {}
  ) {
    return core.destinations.create({
      projectId,
      name: options.name ?? `website-${uuid()}.example`,
      url: theme.url,
      ...(options.version === undefined ? {} : { version: options.version }),
    });
  }

  /** Whether the Project has nothing uncommitted left */
  async function isCommitted() {
    const status = await core.git.status(core.util.pathTo.project(projectId));
    return status.files.length === 0;
  }

  /** The commit the Project is on, so a call that writes nothing is proven */
  async function headOf() {
    return core.git.revParse(core.util.pathTo.project(projectId), 'HEAD');
  }

  /** The address the Project keeps the Contract of a website at */
  async function addressOf(website: Destination) {
    return (await core.contracts.read({ projectId, id: website.contract.id }))
      .origin.url;
  }

  it('moves every website on the theme, each keeping its Mapping and versions', async function () {
    const theme = await themeWith([at('1.0.0'), at('2.0.0')]);
    const one = await websiteOn(theme, { version: '1.0.0' });
    const other = await websiteOn(theme, { version: '1.0.0' });
    await core.destinations.keepVersion({ projectId, id: one.id });
    const before = await core.destinations.read({ projectId, id: one.id });
    const copyBefore = await core.contracts.readVersion({
      projectId,
      id: one.contract.id,
      version: '1.0.0',
    });
    // Another repository, so the same versions sit on other commits there,
    // which is what a theme that moved looks like
    const moved = await themeWith([at('1.0.0'), at('2.0.0')]);

    const kept = await core.contracts.update({
      projectId,
      id: one.contract.id,
      origin: { type: 'git', url: moved.url },
    });

    expect(kept.origin).toEqual({ type: 'git', url: moved.url });
    expect(kept.versions).toEqual(['2.0.0', '1.0.0']);
    expect(kept.name).toEqual('@acme/dealer-site');
    // Both websites follow one record, so both read the new address
    expect(await addressOf(other)).toEqual(moved.url);
    const after = await core.destinations.read({ projectId, id: one.id });
    expect(after.contract).toEqual(before.contract);
    expect(after.mapping).toEqual(before.mapping);
    expect(after.waiting).toEqual(before.waiting);
    expect(after.waiting?.version).toEqual('2.0.0');
    expect(
      (await core.destinations.read({ projectId, id: other.id })).contract
        .version
    ).toEqual('1.0.0');
    // A copy is never rewritten, so the commit it was read from stays
    expect(
      await core.contracts.readVersion({
        projectId,
        id: one.contract.id,
        version: '1.0.0',
      })
    ).toEqual(copyBefore);
    expect(await isCommitted()).toBe(true);
  });

  it('looks for newer versions at the new address, and commits the move', async function () {
    const theme = await themeWith([at('1.0.0')]);
    const website = await websiteOn(theme);
    const moved = await themeWith([at('1.0.0'), at('3.0.0')]);

    await core.contracts.update({
      projectId,
      id: website.contract.id,
      origin: { type: 'git', url: moved.url },
    });
    // Gone, so nothing can answer from the address the theme came from
    await Fs.remove(theme.url);

    expect(
      await core.destinations.newerVersions({ projectId, id: website.id })
    ).toEqual(['3.0.0']);
    // Committed, so a teammate's computer reads the new address after a pull
    const contractFilePath = core.util.pathTo.contractFile(
      projectId,
      website.contract.id
    );
    const committed: unknown = JSON.parse(
      await core.git.getFileContentAtCommit(
        core.util.pathTo.project(projectId),
        contractFilePath,
        await headOf()
      )
    );
    expect(committed).toMatchObject({
      origin: { type: 'git', url: moved.url },
    });
    expect(await isCommitted()).toBe(true);
  });

  it("leaves the address it came from in the Project's history", async function () {
    const theme = await themeWith([at('1.0.0')]);
    const website = await websiteOn(theme);
    const moved = await themeWith([at('1.0.0')]);
    const contractFilePath = core.util.pathTo.contractFile(
      projectId,
      website.contract.id
    );
    const before = await headOf();

    await core.contracts.update({
      projectId,
      id: website.contract.id,
      origin: { type: 'git', url: moved.url },
    });

    // A move takes the address out of what the Project reads, never out of
    // what it has already committed
    const atFirst: unknown = JSON.parse(
      await core.git.getFileContentAtCommit(
        core.util.pathTo.project(projectId),
        contractFilePath,
        before
      )
    );
    expect(atFirst).toMatchObject({ origin: { type: 'git', url: theme.url } });
    expect(
      await core.contracts.read({ projectId, id: website.contract.id })
    ).toMatchObject({ origin: { type: 'git', url: moved.url } });
  });

  it('answers the address it already has as it is, and writes nothing', async function () {
    const theme = await themeWith([at('1.0.0')]);
    const website = await websiteOn(theme);
    const head = await headOf();

    const kept = await core.contracts.update({
      projectId,
      id: website.contract.id,
      origin: { type: 'git', url: theme.url },
    });

    expect(kept.origin.url).toEqual(theme.url);
    expect(kept.updated).toBeNull();
    expect(await headOf()).toEqual(head);
    expect(await isCommitted()).toBe(true);
  });

  it('refuses an address it cannot read, and keeps the one it has', async function () {
    const theme = await themeWith([at('1.0.0')]);
    const website = await websiteOn(theme);
    const head = await headOf();

    await expectCoreError(
      core.contracts.update({
        projectId,
        id: website.contract.id,
        origin: {
          type: 'git',
          url: Path.join(core.util.pathTo.tmp, 'no-theme-here.git'),
        },
      }),
      'Internal',
      'Could not read the theme at that address'
    );

    expect(await addressOf(website)).toEqual(theme.url);
    expect(await headOf()).toEqual(head);
  });

  it('refuses an address carrying a credential, and never repeats it', async function () {
    const theme = await themeWith([at('1.0.0')]);
    const website = await websiteOn(theme);

    await expectCoreError(
      core.contracts.update({
        projectId,
        id: website.contract.id,
        origin: {
          type: 'git',
          url: 'https://nils:ghp_secret@github.com/acme/dealer-site.git',
        },
      }),
      'BadRequest',
      'carries a credential',
      'address_carries_credential'
    );

    await core.contracts
      .update({
        projectId,
        id: website.contract.id,
        origin: {
          type: 'git',
          url: 'https://nils:ghp_secret@github.com/acme/dealer-site.git',
        },
      })
      .catch((error: unknown) => {
        expect(String(error)).not.toContain('ghp_secret');
      });
    expect(await addressOf(website)).toEqual(theme.url);
  });

  it('refuses a relative address, which every directory reads differently', async function () {
    const theme = await themeWith([at('1.0.0')]);
    const website = await websiteOn(theme);

    await expectCoreError(
      core.contracts.update({
        projectId,
        id: website.contract.id,
        origin: { type: 'git', url: './moved-theme.git' },
      }),
      'BadRequest',
      'has to be absolute'
    );

    expect(await addressOf(website)).toEqual(theme.url);
  });

  it('refuses an address that does not tag a version the Project keeps', async function () {
    const theme = await themeWith([at('1.0.0'), at('2.0.0')]);
    const website = await websiteOn(theme, { version: '1.0.0' });
    await core.destinations.keepVersion({ projectId, id: website.id });
    const moved = await themeWith([at('1.0.0')]);
    const head = await headOf();

    await expectCoreError(
      core.contracts.update({
        projectId,
        id: website.contract.id,
        origin: { type: 'git', url: moved.url },
      }),
      'BadRequest',
      'does not tag "2.0.0"'
    );

    expect(await addressOf(website)).toEqual(theme.url);
    expect(await headOf()).toEqual(head);
  });

  it('refuses an address whose version states another author', async function () {
    // A kept copy is the Contract of one version as a whole, so a new
    // author comes in a new version rather than over an old one
    const theme = await themeWith([at('1.0.0')]);
    const website = await websiteOn(theme);
    const moved = await themeWith([
      {
        ...at('1.0.0'),
        author: {
          name: 'Agentur Pagelkau',
          email: 'hallo@pagelkau.example',
          url: null,
        },
      },
    ]);

    await expectCoreError(
      core.contracts.update({
        projectId,
        id: website.contract.id,
        origin: { type: 'git', url: moved.url },
      }),
      'BadRequest',
      'carries another Contract at "1.0.0"'
    );

    expect(await addressOf(website)).toEqual(theme.url);
  });

  it('refuses an address whose version holds a Contract that states no Destination type', async function () {
    const theme = await themeWith([at('1.0.0')]);
    const website = await websiteOn(theme);
    const moved = await createFakeTheme();
    const { destinationType: _destinationType, ...stated } = at('1.0.0');
    await moved.release({
      tag: 'v1.0.0',
      files: { [CONTRACT_FILE_NAME]: JSON.stringify(stated, null, 2) },
    });

    // A version whose file is no Contract this Core reads joins the ones the
    // address holds no Contract of, rather than naming the edit itself
    await expectCoreError(
      core.contracts.update({
        projectId,
        id: website.contract.id,
        origin: { type: 'git', url: moved.url },
      }),
      'BadRequest',
      'holds no Contract of "1.0.0"'
    );

    expect(await addressOf(website)).toEqual(theme.url);
  });

  it('refuses an address whose version carries another Contract', async function () {
    const theme = await themeWith([at('1.0.0')]);
    const website = await websiteOn(theme);
    const moved = await themeWith([changed('1.0.0')]);

    await expectCoreError(
      core.contracts.update({
        projectId,
        id: website.contract.id,
        origin: { type: 'git', url: moved.url },
      }),
      'BadRequest',
      'carries another Contract at "1.0.0"'
    );

    expect(await addressOf(website)).toEqual(theme.url);
  });

  it('refuses an address whose version carries another Contract name', async function () {
    const theme = await themeWith([at('1.0.0')]);
    const website = await websiteOn(theme);
    const renamed = at('1.0.0');
    renamed.name = '@acme/another-site';
    const moved = await themeWith([renamed]);

    await expectCoreError(
      core.contracts.update({
        projectId,
        id: website.contract.id,
        origin: { type: 'git', url: moved.url },
      }),
      'BadRequest',
      'carries another Contract at "1.0.0"'
    );

    expect(await addressOf(website)).toEqual(theme.url);
  });

  it('names every version that is missing, different or without a Contract', async function () {
    const theme = await themeWith([
      at('1.0.0'),
      at('2.0.0'),
      at('3.0.0'),
      at('4.0.0'),
    ]);
    const website = await websiteOn(theme, { version: '1.0.0' });
    for (const [version, replacing] of [
      ['2.0.0', undefined],
      ['3.0.0', '2.0.0'],
      ['4.0.0', '3.0.0'],
    ] as const) {
      await core.destinations.keepVersion({
        projectId,
        id: website.id,
        version,
        ...(replacing === undefined ? {} : { replacing }),
      });
    }
    // One problem of each kind at once: 2.0.0 carries another Contract,
    // 3.0.0 is not tagged at all and 4.0.0 is tagged without a Contract
    const moved = await createFakeTheme();
    await moved.release({ tag: 'v1.0.0', files: contractFileOf(at('1.0.0')) });
    await moved.release({
      tag: 'v2.0.0',
      files: contractFileOf(changed('2.0.0')),
    });
    await moved.release({
      tag: 'v4.0.0',
      files: { 'index.astro': '<html />' },
    });

    const refused = await core.contracts
      .update({
        projectId,
        id: website.contract.id,
        origin: { type: 'git', url: moved.url },
      })
      .then(
        () => null,
        (caught: unknown) => String(caught)
      );

    expect(refused).toContain('does not tag "3.0.0"');
    expect(refused).toContain('carries another Contract at "2.0.0"');
    expect(refused).toContain('holds no Contract of "4.0.0"');
    // The one version the new address carries as the Project keeps it
    expect(refused).not.toContain('"1.0.0"');
    expect(await addressOf(website)).toEqual(theme.url);
  });

  it('names a version whose Contract at the new address does not parse', async function () {
    const theme = await themeWith([at('1.0.0')]);
    const website = await websiteOn(theme);
    const moved = await createFakeTheme();
    await moved.release({
      tag: 'v1.0.0',
      files: { [CONTRACT_FILE_NAME]: '{ not json\n' },
    });

    await expectCoreError(
      core.contracts.update({
        projectId,
        id: website.contract.id,
        origin: { type: 'git', url: moved.url },
      }),
      'BadRequest',
      'holds no Contract of "1.0.0"'
    );

    expect(await addressOf(website)).toEqual(theme.url);
  });

  it('names a version the new address tags with another version of itself', async function () {
    const theme = await themeWith([at('1.0.0'), at('2.0.0')]);
    const website = await websiteOn(theme, { version: '1.0.0' });
    await core.destinations.keepVersion({ projectId, id: website.id });
    // The tag of 1.0.0 carries the Contract of 1.1.0, which is no Contract of
    // 1.0.0, and 2.0.0 is missing beside it
    const moved = await createFakeTheme();
    await moved.release({ tag: 'v1.0.0', files: contractFileOf(at('1.1.0')) });

    const refused = await core.contracts
      .update({
        projectId,
        id: website.contract.id,
        origin: { type: 'git', url: moved.url },
      })
      .then(
        () => null,
        (caught: unknown) => String(caught)
      );

    expect(refused).toContain('does not tag "2.0.0"');
    expect(refused).toContain('holds no Contract of "1.0.0"');
    expect(await addressOf(website)).toEqual(theme.url);
  });

  it('refuses a Contract a newer Core wrote at the new address as that skew', async function () {
    const theme = await themeWith([at('1.0.0'), at('2.0.0')]);
    const website = await websiteOn(theme, { version: '1.0.0' });
    await core.destinations.keepVersion({ projectId, id: website.id });
    // A version the Project cannot read at all is no version list, so it
    // leaves the comparison rather than joining the versions 2.0.0 misses
    const moved = await createFakeTheme();
    await moved.release({
      tag: 'v1.0.0',
      files: contractFileOf({ ...at('1.0.0'), coreVersion: '99.0.0' }),
    });

    const refused = await core.contracts
      .update({
        projectId,
        id: website.contract.id,
        origin: { type: 'git', url: moved.url },
      })
      .then(
        () => null,
        (caught: unknown) => caught
      );

    expect(refused).toMatchObject({ type: 'VersionSkew' });
    expect(String(refused)).toContain('99.0.0');
    expect(String(refused)).not.toContain('does not tag "2.0.0"');
    expect(await addressOf(website)).toEqual(theme.url);
  });

  it('refuses an address another Contract of the Project already has', async function () {
    const theme = await themeWith([at('1.0.0')]);
    const other = at('1.0.0');
    other.name = '@acme/second-site';
    const second = await themeWith([other]);
    const website = await websiteOn(theme);
    const beside = await websiteOn(second);

    await expectCoreError(
      core.contracts.update({
        projectId,
        id: website.contract.id,
        origin: { type: 'git', url: second.url },
      }),
      'Conflict',
      `already keeps Contract "${beside.contract.id}" at that address`
    );

    expect(await addressOf(website)).toEqual(theme.url);
    expect(await addressOf(beside)).toEqual(second.url);
  });

  it('names every Contract of the Project at the new address', async function () {
    const theme = await themeWith([at('1.0.0')]);
    const website = await websiteOn(theme);
    const other = at('1.0.0');
    other.name = '@acme/two-records-site';
    const second = await themeWith([other]);
    // Two records at one address, which a pull of two branches lands and
    // Core itself never writes
    const first = await writeKeptContract({
      projectId,
      url: second.url,
      contracts: [other],
    });
    const twin = await writeKeptContract({
      projectId,
      url: second.url,
      contracts: [other],
    });

    const refused = await core.contracts
      .update({
        projectId,
        id: website.contract.id,
        origin: { type: 'git', url: second.url },
      })
      .then(
        () => null,
        (caught: unknown) => caught
      );

    expect(refused).toMatchObject({ type: 'Conflict' });
    // Both of them, in whichever order the Project lists them
    expect(String(refused)).toContain('already keeps Contracts "');
    expect(String(refused)).toContain(first);
    expect(String(refused)).toContain(twin);
    expect(await addressOf(website)).toEqual(theme.url);
  });

  it('refuses a Contract the Project does not keep', async function () {
    const theme = await themeWith([at('1.0.0')]);

    await expectCoreError(
      core.contracts.update({
        projectId,
        id: uuid(),
        origin: { type: 'git', url: theme.url },
      }),
      'NotFound'
    );
  });

  it('refuses while Core is read-only, and keeps the address', async function () {
    const theme = await themeWith([at('1.0.0')]);
    const website = await websiteOn(theme);
    const { core: readOnly } = createTmpCore({ isReadOnly: true });

    await expectCoreError(
      readOnly.contracts.update({
        projectId,
        id: website.contract.id,
        origin: { type: 'git', url: theme.url },
      }),
      'PreconditionFailed',
      'read-only',
      'read_only_mode'
    );

    expect(await addressOf(website)).toEqual(theme.url);
  });

  describe('a Contract the Project keeps that cannot be read', function () {
    it('refuses the move, naming the Contract it cannot read', async function () {
      const theme = await themeWith([at('1.0.0')]);
      const website = await websiteOn(theme);
      const other = at('1.0.0');
      other.name = '@acme/unreadable-site';
      const unreadable = await websiteOn(await themeWith([other]));
      const moved = await themeWith([at('1.0.0')]);
      const projectPath = core.util.pathTo.project(projectId);
      const path = core.util.pathTo.contractFile(
        projectId,
        unreadable.contract.id
      );
      const original: unknown = await Fs.readJson(path);
      // Each commit is followed by a reset, which drops what Core cached
      const commit = async (content: unknown) => {
        await Fs.writeJson(path, content);
        await core.git.add(projectPath, [path]);
        await core.git.commit(projectPath, {
          method: 'update',
          reference: { objectType: 'contract', id: unreadable.contract.id },
        });
        await core.git.reset(projectPath, 'hard', 'HEAD');
      };
      await commit({ ...(original as object), id: 42 });

      try {
        await expectCoreError(
          core.contracts.update({
            projectId,
            id: website.contract.id,
            origin: { type: 'git', url: moved.url },
          }),
          'PreconditionFailed',
          `"${unreadable.contract.id}" (Internal)`,
          'unreadable_objects'
        );
        expect(await addressOf(website)).toEqual(theme.url);
      } finally {
        await commit(original);
      }
    });
  });
});

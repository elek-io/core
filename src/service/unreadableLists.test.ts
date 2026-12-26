import Fs from 'fs-extra';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import core, { type UnreadableObject } from '../test/setup.js';
import { contractFileOf, createFakeTheme } from '../test/theme.js';
import {
  createAsset,
  createCollection,
  createComponent,
  createEntry,
  createMediaComponent,
  createPagesCollection,
  createProject,
} from '../test/util.js';

/**
 * Every list answers what it could not read beside the page, by id and by
 * the error reading it raised, rather than leaving it out.
 */
describe('A list says what it could not read', function () {
  let project: Awaited<ReturnType<typeof createProject>>;
  let collectionId = '';
  let entryIds: string[] = [];
  let assetIds: string[] = [];
  let componentIds: string[] = [];
  let collectionIds: string[] = [];
  let destinationIds: string[] = [];
  let contractIds: string[] = [];

  /**
   * Commits a file no schema of Core reads, the way a broken edit leaves it.
   * The reset after the commit drops what Core cached of the file.
   */
  async function breakFile(projectId: string, path: string): Promise<void> {
    const projectPath = core.util.pathTo.project(projectId);
    await Fs.writeJson(path, { ...(await Fs.readJson(path)), id: 42 });
    await core.git.add(projectPath, [path]);
    await core.git.commit(projectPath, {
      method: 'update',
      reference: { objectType: 'project', id: projectId },
    });
    await core.git.reset(projectPath, 'hard', 'HEAD');
  }

  /** What a list answers for a file `breakFile()` wrote */
  function unreadableItem(id: string): UnreadableObject {
    return {
      id,
      type: 'Internal',
      message: expect.any(String) as string,
    };
  }

  beforeAll(async function () {
    project = await createProject();
    const collection = await createCollection(project.id);
    collectionId = collection.id;
    const asset = await createAsset(project.id);
    const secondAsset = await createAsset(project.id);
    assetIds = [asset.id, secondAsset.id];
    const first = await createEntry(project.id, collectionId, asset.id);
    const second = await createEntry(project.id, collectionId, asset.id);
    entryIds = [first.id, second.id];
    componentIds = [
      (await createComponent(project.id)).id,
      (await createMediaComponent(project.id)).id,
    ];
    collectionIds = [
      collectionId,
      (await createPagesCollection(project.id, componentIds[0] ?? '')).id,
    ];

    const contract = await core.contracts.export({
      projectId: project.id,
      name: '@acme/unreadable-lists',
      version: '1.0.0',
      destinationType: 'website',
    });
    const secondContract = await core.contracts.export({
      projectId: project.id,
      name: '@acme/unreadable-lists-two',
      version: '1.0.0',
      destinationType: 'website',
    });
    const theme = await createFakeTheme();
    await theme.release({ tag: 'v1.0.0', files: contractFileOf(contract) });
    const secondTheme = await createFakeTheme();
    await secondTheme.release({
      tag: 'v1.0.0',
      files: contractFileOf(secondContract),
    });
    const website = await core.destinations.create({
      projectId: project.id,
      name: 'one.example',
      url: theme.url,
    });
    const secondWebsite = await core.destinations.create({
      projectId: project.id,
      name: 'two.example',
      url: secondTheme.url,
    });
    destinationIds = [website.id, secondWebsite.id];
    contractIds = [website.contract.id, secondWebsite.contract.id];

    const pathTo = core.util.pathTo;
    await breakFile(
      project.id,
      pathTo.entryFile(project.id, collectionId, first.id)
    );
    await breakFile(project.id, pathTo.assetFile(project.id, asset.id));
    await breakFile(
      project.id,
      pathTo.componentFile(project.id, componentIds[0] ?? '')
    );
    await breakFile(
      project.id,
      pathTo.collectionFile(project.id, collectionIds[1] ?? '')
    );
    await breakFile(project.id, pathTo.destinationFile(project.id, website.id));
    await breakFile(
      project.id,
      pathTo.contractFile(project.id, website.contract.id)
    );
  });

  afterAll(async function () {
    await project.destroy();
  });

  it('answers an Entry it cannot read in unreadable, never in list', async function () {
    const [broken, readable] = entryIds;
    const page = await core.entries.list({
      projectId: project.id,
      collectionId,
      limit: 0,
    });

    expect(page.list.map(({ id }) => id)).toEqual([readable]);
    expect(page.unreadable).toEqual([unreadableItem(broken ?? '')]);
    expect(page.total).toEqual(2);
  });

  it('answers an Asset it cannot read in unreadable, never in list', async function () {
    const [broken, readable] = assetIds;
    const page = await core.assets.list({ projectId: project.id, limit: 0 });

    expect(page.list.map(({ id }) => id)).toEqual([readable]);
    expect(page.unreadable).toEqual([unreadableItem(broken ?? '')]);
  });

  it('answers a Component it cannot read in unreadable, never in list', async function () {
    const [broken, readable] = componentIds;
    const page = await core.components.list({
      projectId: project.id,
      limit: 0,
    });

    expect(page.list.map(({ id }) => id)).toContain(readable);
    expect(page.list.map(({ id }) => id)).not.toContain(broken);
    expect(page.unreadable).toEqual([unreadableItem(broken ?? '')]);
  });

  it('answers a Collection it cannot read in unreadable, never in list', async function () {
    const [readable, broken] = collectionIds;
    const page = await core.collections.list({
      projectId: project.id,
      limit: 0,
    });

    expect(page.list.map(({ id }) => id)).toContain(readable);
    expect(page.list.map(({ id }) => id)).not.toContain(broken);
    expect(page.unreadable).toEqual([unreadableItem(broken ?? '')]);
  });

  it('names only the unreadable objects of the page a folder-order list cuts', async function () {
    const references = await Fs.readdir(
      core.util.pathTo.collection(project.id, collectionId)
    );
    const inFolderOrder = references
      .filter((name) => name !== 'collection.json')
      .map((name) => name.split('.')[0]);
    const brokenAt = inFolderOrder.indexOf(entryIds[0]);

    const pageWithIt = await core.entries.list({
      projectId: project.id,
      collectionId,
      limit: 1,
      offset: brokenAt,
    });
    const pageWithout = await core.entries.list({
      projectId: project.id,
      collectionId,
      limit: 1,
      offset: 1 - brokenAt,
    });

    expect(pageWithIt.unreadable).toEqual([unreadableItem(entryIds[0] ?? '')]);
    expect(pageWithout.unreadable).toEqual([]);
  });

  it('names every Destination it cannot read, whichever page is asked for', async function () {
    const [broken, readable] = destinationIds;

    for (const offset of [0, 1]) {
      const page = await core.destinations.list({
        projectId: project.id,
        limit: 1,
        offset,
      });
      expect(page.unreadable).toEqual([unreadableItem(broken ?? '')]);
    }
    const all = await core.destinations.list({
      projectId: project.id,
      limit: 0,
    });
    expect(all.list.map(({ id }) => id)).toEqual([readable]);
    expect(all.total).toEqual(2);
  });

  it('names every Contract it cannot read, whichever page is asked for', async function () {
    const [broken, readable] = contractIds;

    for (const offset of [0, 1]) {
      const page = await core.contracts.list({
        projectId: project.id,
        limit: 1,
        offset,
      });
      expect(page.unreadable).toEqual([unreadableItem(broken ?? '')]);
    }
    const all = await core.contracts.list({ projectId: project.id, limit: 0 });
    expect(all.list.map(({ id }) => id)).toEqual([readable]);
  });

  it('answers a Project it cannot read in unreadable, never in list', async function () {
    const broken = await createProject('An unreadable Project');
    try {
      await breakFile(broken.id, core.util.pathTo.projectFile(broken.id));
      const page = await core.projects.list({ limit: 0 });

      expect(page.list.map(({ id }) => id)).toContain(project.id);
      expect(page.list.map(({ id }) => id)).not.toContain(broken.id);
      // A Project carries more than an object inside one: its name and its
      // Git repository, so an app names it and can delete it
      expect(page.unreadable).toContainEqual({
        ...unreadableItem(broken.id),
        name: 'An unreadable Project',
        remoteOriginUrl: null,
      });
    } finally {
      await broken.destroy();
    }
  });

  it('logs the ids and the error types of what it could not read, never a message', async function () {
    const warned: string[] = [];
    const warn = core.logger.warn.bind(core.logger);
    core.logger.warn = (props) => {
      warned.push(props.message);
      warn(props);
    };
    try {
      await core.entries.list({
        projectId: project.id,
        collectionId,
        limit: 0,
      });
    } finally {
      core.logger.warn = warn;
    }

    expect(warned).toEqual([
      `Could not read 1 of 2 Entry objects: "${entryIds[0]}" (Internal)`,
    ]);
  });
});

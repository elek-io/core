import Fs from 'fs-extra';
import Path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import core, { uuid, type Collection, type Project } from '../test/setup.js';
import { contractFileOf, createFakeTheme } from '../test/theme.js';
import {
  createAsset,
  createComponent,
  createProject,
  execGit,
  titleFieldDefinition,
  titleFieldSlug,
  titleValue,
} from '../test/util.js';

/**
 * An upgrade writes every file a migration changes, whichever kind of object
 * it is, and leaves every other file as it is. Core registers no migration
 * today, which is why this file supplies one per kind.
 *
 * @see ../../docs/schema-changes.md
 */
const text = vi.hoisted(() => 'Migrated by a test migration');

/** One migration per kind, each changing a text of the file it is given */
vi.mock('./migrations/assetMigrations.js', () => ({
  assetMigrations: [
    {
      from: '0.0.1',
      to: '0.0.2',
      run: (data: Record<string, unknown>) => ({ ...data, description: text }),
    },
  ],
}));
vi.mock('./migrations/componentMigrations.js', () => ({
  componentMigrations: [
    {
      from: '0.0.1',
      to: '0.0.2',
      run: (data: Record<string, unknown>) => ({
        ...data,
        description: { en: text, de: text },
      }),
    },
  ],
}));
vi.mock('./migrations/entryMigrations.js', () => ({
  entryMigrations: [
    {
      from: '0.0.1',
      to: '0.0.2',
      run: (data: Record<string, unknown>) => ({
        ...data,
        values: {
          title: {
            objectType: 'value',
            valueType: 'string',
            content: { en: text, de: text },
          },
        },
      }),
    },
  ],
}));
vi.mock('./migrations/contractMigrations.js', () => ({
  contractMigrations: [
    {
      from: '0.0.1',
      to: '0.0.2',
      run: (data: Record<string, unknown>) => ({
        ...data,
        name: '@acme/migrated-site',
      }),
    },
  ],
}));
vi.mock('./migrations/destinationMigrations.js', () => ({
  destinationMigrations: [
    {
      from: '0.0.1',
      to: '0.0.2',
      run: (data: Record<string, unknown>) => ({
        ...data,
        name: 'migrated.example',
      }),
    },
  ],
}));

/**
 * The path git names a file of the Project by, which it spells with a
 * forward slash on every platform.
 */
function inProject(projectId: string, filePath: string): string {
  return Path.relative(core.util.pathTo.project(projectId), filePath)
    .split(Path.sep)
    .join('/');
}

/** Writes `project.json` under the given Core version and commits it */
async function wroteCoreVersion(
  projectId: string,
  coreVersion: string
): Promise<void> {
  const filePath = core.util.pathTo.projectFile(projectId);
  const onDisk = (await Fs.readJSON(filePath)) as Record<string, unknown>;
  await Fs.writeJSON(filePath, { ...onDisk, coreVersion }, { spaces: 2 });
  await core.git.add(core.util.pathTo.project(projectId), [filePath]);
  await core.git.commit(core.util.pathTo.project(projectId), {
    method: 'update',
    reference: { objectType: 'project', id: projectId },
  });
}

describe('upgrading a Project whose migrations change every kind of file', function () {
  let project: Project & { destroy: () => Promise<void> };
  let collection: Collection;
  let componentId = '';
  let assetId = '';
  let entryId = '';
  let contractId = '';
  let websiteId = '';

  beforeAll(async function () {
    project = await createProject('Every kind migrated');
    const titleId = uuid();
    collection = await core.collections.create({
      projectId: project.id,
      icon: 'home',
      name: {
        singular: { en: 'Page', de: 'Page' },
        plural: { en: 'Pages', de: 'Pages' },
      },
      slug: { singular: 'page', plural: 'pages' },
      description: { en: 'A Collection', de: 'A Collection' },
      entryTitleFieldDefinitionId: titleId,
      fieldDefinitions: [titleFieldDefinition(titleId)],
    });
    const entry = await core.entries.create({
      projectId: project.id,
      collectionId: collection.id,
      values: titleValue('Before the migration'),
    });
    entryId = entry.id;
    componentId = (await createComponent(project.id)).id;
    assetId = (await createAsset(project.id)).id;
    const contract = await core.contracts.export({
      projectId: project.id,
      name: '@acme/migrated',
      version: '1.0.0',
      destinationType: 'website',
    });
    const theme = await createFakeTheme();
    await theme.release({ tag: 'v1.0.0', files: contractFileOf(contract) });
    const website = await core.destinations.create({
      projectId: project.id,
      name: 'before.example',
      url: theme.url,
    });
    websiteId = website.id;
    contractId = website.contract.id;
  });

  afterAll(async function () {
    await project.destroy();
  });

  it('writes one file of every kind, and no other', async function () {
    await wroteCoreVersion(project.id, '0.0.1');

    await core.projects.upgrade({ id: project.id });

    const written = await execGit(core.util.pathTo.project(project.id), [
      'show',
      '--name-only',
      '--format=',
      'HEAD',
    ]);
    expect(written.split('\n').filter(Boolean).toSorted()).toEqual(
      [
        'project.json',
        inProject(project.id, core.util.pathTo.assetFile(project.id, assetId)),
        inProject(
          project.id,
          core.util.pathTo.componentFile(project.id, componentId)
        ),
        inProject(
          project.id,
          core.util.pathTo.entryFile(project.id, collection.id, entryId)
        ),
        inProject(
          project.id,
          core.util.pathTo.contractFile(project.id, contractId)
        ),
        inProject(
          project.id,
          core.util.pathTo.destinationFile(project.id, websiteId)
        ),
      ].toSorted()
    );
  });

  it('answers every migrated file through its own service', async function () {
    const asset = await core.assets.read({
      projectId: project.id,
      id: assetId,
    });
    const component = await core.components.read({
      projectId: project.id,
      id: componentId,
    });
    const entry = await core.entries.read({
      projectId: project.id,
      collectionId: collection.id,
      id: entryId,
    });
    const contract = await core.contracts.read({
      projectId: project.id,
      id: contractId,
    });
    const website = await core.destinations.read({
      projectId: project.id,
      id: websiteId,
    });

    expect(asset.description).toEqual(text);
    expect(component.description).toEqual({ en: text, de: text });
    expect(entry.values[titleFieldSlug]?.content).toEqual({
      en: text,
      de: text,
    });
    expect(contract.name).toEqual('@acme/migrated-site');
    expect(website.name).toEqual('migrated.example');
  });
});

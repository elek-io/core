import { readChangesets } from '@changesets/read';
import Fs from 'fs-extra';
import Path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import * as schemas from './index.js';

/**
 * Every file Core stores, by the path it has, with the schema that reads it.
 *
 * A patch changes the shape of none of them, so an editor on another patch of
 * the same minor never drops what a teammate's Core saved. Each shape is
 * compared with the committed copy that only a release writes, and a
 * difference passes only while a minor or a major for Core waits in
 * `.changeset/`.
 *
 * @see ../../contributing/testing.md
 */
const storedFiles: Record<string, string> = {
  'project.json': 'projectFileSchema',
  'assets/<id>.json': 'assetFileSchema',
  'collections/<id>/collection.json': 'collectionFileSchema',
  'collections/<id>/<id>.json': 'entryFileSchema',
  'components/<id>/component.json': 'componentFileSchema',
  'contracts/<id>/contract.json': 'contractFileSchema',
  'contracts/<id>/<version>.json': 'contractVersionFileSchema',
  'destinations/<id>/destination.json': 'destinationFileSchema',
  'user.json': 'userFileSchema',
  'elek.contract.json': 'contractSchema',
};

/**
 * A schema named after a file that no Core stores under a name of its own,
 * each with what it reads instead
 */
const notStored: Record<string, string> = {
  baseFileSchema: 'the envelope the object files above extend',
  upgradeableFileSchema:
    'the least a `project.json` satisfies for its Core version to be read',
};

/** The names this file judges, which is every schema named after a file */
const namedAfterAFile = /FileSchema$/;

/** The package a changeset names to bump Core */
const corePackage = '@elek-io/core';

const thisFile = fileURLToPath(import.meta.url);
const schemaFolder = Path.dirname(thisFile);
const repositoryRoot = Path.resolve(schemaFolder, '../..');

/** This test as a release runs it, in the separator a script is written with */
const testFile = Path.relative(repositoryRoot, thisFile).replaceAll('\\', '/');

/** The committed copy of the shapes, which only a release writes */
const copyPath = Path.join(schemaFolder, 'storedFileShapes.json');

/** The schema this file reached by name, which the index may have renamed */
function schemaNamed(name: string): schemas.z.ZodType {
  const schema: unknown = Reflect.get(schemas, name);
  if (!(schema instanceof schemas.z.ZodType)) {
    throw new Error(`${name} is no schema of the index`);
  }
  return schema;
}

/**
 * The shape of one stored file, as JSON Schema shows it.
 *
 * Metadata is read from an empty registry, so a title, a description or an
 * example never reaches the copy, and a part JSON Schema cannot show throws
 * rather than passing as anything.
 */
function shapeOf(schema: schemas.z.ZodType) {
  const shape = schemas.z.toJSONSchema(schema, {
    metadata: schemas.z.registry(),
  });
  delete shape.$schema;
  return shape;
}

/** The shape of every file on the list above, by the path of that file */
function shapesOfStoredFiles(): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(storedFiles).map(([file, name]) => [
      file,
      shapeOf(schemaNamed(name)),
    ])
  );
}

/** The copy's format, which prettier leaves alone, see `.prettierignore` */
function serialize(shapes: Record<string, unknown>): string {
  return `${JSON.stringify(shapes, null, 2)}\n`;
}

/** What the copy holds, and nothing where no release has written one yet */
async function storedCopy(): Promise<Record<string, unknown>> {
  if (!(await Fs.pathExists(copyPath))) return {};
  const read: unknown = JSON.parse(await Fs.readFile(copyPath, 'utf8'));
  return schemas.z.record(schemas.z.string(), schemas.z.unknown()).parse(read);
}

/** Every stored file whose shape differs from the copy, by the path it has */
function changedShapes(
  copy: Record<string, unknown>,
  current: Record<string, unknown>
): string[] {
  const files = new Set([...Object.keys(copy), ...Object.keys(current)]);
  return [...files]
    .filter(
      (file) => JSON.stringify(copy[file]) !== JSON.stringify(current[file])
    )
    .toSorted();
}

/** What one changeset says about one package, which is all this file reads */
interface PendingRelease {
  name: string;
  type: string;
}

/** One changeset naming one bump of Core, in the shape a changeset is read in */
function coreBump(type: string): { releases: PendingRelease[] } {
  return { releases: [{ name: corePackage, type }] };
}

/** Whether the changesets waiting in `.changeset/` let a shape change */
function allowsAChangedShape(
  changesets: { releases: PendingRelease[] }[]
): boolean {
  return changesets.some((changeset) =>
    changeset.releases.some(
      (release) =>
        release.name === corePackage &&
        (release.type === 'minor' || release.type === 'major')
    )
  );
}

// Read from disk rather than against a ref, because every CI job checks the
// repository out one commit deep, see contributing/testing.md
const minorOrMajorIsPending = allowsAChangedShape(
  await readChangesets(repositoryRoot)
);

describe('the files Core stores', function () {
  it('names a schema the index still exports', function () {
    const gone = [
      ...Object.values(storedFiles),
      ...Object.keys(notStored),
    ].filter((name) => Reflect.get(schemas, name) === undefined);

    expect(gone).toEqual([]);
  });

  it('is judged here or named as a file no Core stores', function () {
    const unjudged = Object.keys(schemas).filter((name) => {
      return (
        namedAfterAFile.test(name) &&
        !Object.values(storedFiles).includes(name) &&
        notStored[name] === undefined
      );
    });

    expect(
      unjudged,
      'A file Core stores belongs on the list of this test with the path it has, so a patch cannot change its shape unseen. One that is stored under no name of its own is named beside it instead. See contributing/testing.md.'
    ).toEqual([]);
  });
});

describe('the shape of a stored file', function () {
  it.each([
    [
      'a transform',
      schemas.z.object({ slug: schemas.z.string().transform((s) => s.length) }),
    ],
    ['a date', schemas.z.object({ created: schemas.z.date() })],
    [
      'a custom type',
      schemas.z.object({ anything: schemas.z.custom<string>(() => true) }),
    ],
  ])('is refused rather than read without %s', function (_part, schema) {
    expect(() => shapeOf(schema)).toThrow(
      /cannot be represented in JSON Schema/
    );
  });

  it('names every file whose shape differs from the copy', function () {
    const copy = { 'project.json': { type: 'object' }, 'user.json': {} };
    const current = {
      'project.json': { type: 'object' },
      'user.json': { type: 'object' },
      'assets/<id>.json': {},
    };

    expect(changedShapes(copy, current)).toEqual([
      'assets/<id>.json',
      'user.json',
    ]);
  });

  it.skipIf(minorOrMajorIsPending)(
    'changes in no patch of Core',
    async function () {
      const copy = await storedCopy();
      const current = shapesOfStoredFiles();

      try {
        await expect(serialize(current)).toMatchFileSnapshot(copyPath);
      } catch (error) {
        const changed = changedShapes(copy, current);
        throw new Error(
          changed.length > 0
            ? `A patch of Core changes the shape of no file it stores, and ${changed.join(', ')} differs from the committed copy of the shapes. Write a minor or a major changeset for ${corePackage} where the change is meant, which is what lets the next release carry it. See contributing/testing.md.`
            : 'The committed copy holds every shape this Core reads, in another format, so this test and the copy no longer write one shape the same way. See contributing/testing.md.',
          { cause: error }
        );
      }
    }
  );
});

describe('a changeset waiting in the repository', function () {
  it.each([
    { what: 'a patch for Core', changeset: coreBump('patch'), allows: false },
    { what: 'a minor for Core', changeset: coreBump('minor'), allows: true },
    { what: 'a major for Core', changeset: coreBump('major'), allows: true },
    { what: 'nothing for Core', changeset: coreBump('none'), allows: false },
    {
      what: 'a minor for another package',
      changeset: { releases: [{ name: 'another', type: 'minor' }] },
      allows: false,
    },
    { what: 'no package at all', changeset: { releases: [] }, allows: false },
  ])('holding $what lets a shape change: $allows', function (row) {
    expect(allowsAChangedShape([row.changeset])).toBe(row.allows);
  });

  it('reads every changeset of the repository, not only the first', function () {
    const patch = coreBump('patch');

    expect(allowsAChangedShape([patch, patch])).toBe(false);
    expect(allowsAChangedShape([patch, coreBump('minor')])).toBe(true);
  });
});

describe('the release that writes the copy', function () {
  it('writes it in its own version step, so the copy holds what shipped', async function () {
    const read: unknown = await Fs.readJson(
      Path.join(repositoryRoot, 'package.json')
    );
    const manifest = schemas.z
      .object({
        scripts: schemas.z.record(schemas.z.string(), schemas.z.string()),
      })
      .parse(read);
    const script = manifest.scripts['version'] ?? '';
    const workflow = await Fs.readFile(
      Path.join(repositoryRoot, '.github/workflows/cd.yml'),
      'utf8'
    );

    expect(
      {
        versionsThePackages: script.includes('changeset version'),
        writesTheCopy: script.includes(`vitest run ${testFile} --update`),
        isWhatTheReleaseRuns: workflow.includes(
          'version-script: pnpm run version'
        ),
      },
      'Only a release writes the copy of the shapes, in the version step of its pull request, so the copy always holds the shapes of the last release. See contributing/testing.md.'
    ).toEqual({
      versionsThePackages: true,
      writesTheCopy: true,
      isWhatTheReleaseRuns: true,
    });
  });
});

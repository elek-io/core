import { readChangesets } from '@changesets/read';
import Fs from 'fs-extra';
import Path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { schemaNamed } from '../test/schemaNamed.js';
import { createPathTo } from '../util/node.js';
import * as schemas from './index.js';

/** One stored file: the schema that reads it, and the path Core builds it at */
interface StoredFile {
  schema: string;
  /** The member of `createPathTo` that builds it, where Core builds one */
  path?: string;
}

/**
 * Every file Core stores, by the path it has.
 *
 * A patch changes the shape of none of them, so an editor on another patch of
 * the same minor never drops what a teammate's Core saved. Each shape is
 * compared with the committed copy that only a release writes, and a
 * difference passes only while a minor or a major for Core waits in
 * `.changeset/`.
 *
 * @see ../../contributing/testing.md
 */
const storedFiles: Record<string, StoredFile> = {
  'project.json': { schema: 'projectFileSchema', path: 'projectFile' },
  'assets/<id>.json': { schema: 'assetFileSchema', path: 'assetFile' },
  'collections/<id>/collection.json': {
    schema: 'collectionFileSchema',
    path: 'collectionFile',
  },
  'collections/<id>/<id>.json': {
    schema: 'entryFileSchema',
    path: 'entryFile',
  },
  'components/<id>/component.json': {
    schema: 'componentFileSchema',
    path: 'componentFile',
  },
  'contracts/<id>/contract.json': {
    schema: 'contractFileSchema',
    path: 'contractFile',
  },
  'contracts/<id>/<version>.json': {
    schema: 'contractVersionFileSchema',
    path: 'contractVersionFile',
  },
  'destinations/<id>/destination.json': {
    schema: 'destinationFileSchema',
    path: 'destinationFile',
  },
  'user.json': { schema: 'userFileSchema', path: 'userFile' },
  // A theme's own repository holds it, so Core builds no path to it
  'elek.contract.json': { schema: 'contractSchema' },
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

/** The script of a release that writes the copy, which `cd.yml` runs */
const versionScript = 'version';

const thisFile = fileURLToPath(import.meta.url);
const schemaFolder = Path.dirname(thisFile);
const repositoryRoot = Path.resolve(schemaFolder, '../..');

/** This test as a release runs it, in the separator a script is written with */
const testFile = Path.relative(repositoryRoot, thisFile).replaceAll('\\', '/');

/** The committed copy of the shapes, which only a release writes */
const copyPath = Path.join(schemaFolder, 'storedFileShapes.json');
const copyFile = Path.relative(repositoryRoot, copyPath).replaceAll('\\', '/');

/**
 * Whether the release's version step is what runs this test, which is the one
 * run that writes the copy. `pnpm run version` is the script `cd.yml` hands
 * the release, and pnpm names the running script in `npm_lifecycle_event`.
 */
function writesTheCopy(script: string | undefined): boolean {
  return script === versionScript;
}

const versionStepRuns = writesTheCopy(process.env['npm_lifecycle_event']);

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

/** Why JSON Schema cannot show a schema, and nothing where it can */
function unreadableReason(schema: schemas.z.ZodType): string | undefined {
  try {
    shapeOf(schema);
    return undefined;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

/**
 * What JSON Schema cannot show in one stored file, named by the key that
 * carries it where the file is an object, and by the file alone otherwise
 */
function unreadablePartsOf(file: string, schema: schemas.z.ZodType): string[] {
  const parts: string[] = [];
  if (schema instanceof schemas.z.ZodObject) {
    for (const [key, member] of Object.entries(schema.shape)) {
      if (!(member instanceof schemas.z.ZodType)) continue;
      const reason = unreadableReason(member);
      if (reason !== undefined) parts.push(`${file}, in ${key}: ${reason}`);
    }
  }
  if (parts.length > 0) return parts;
  return [`${file}: ${unreadableReason(schema) ?? 'no part named it'}`];
}

/** Every shape the list reads, and every part of it JSON Schema cannot show */
function readShapes(): {
  shapes: Record<string, unknown>;
  unreadable: string[];
} {
  const shapes: Record<string, unknown> = {};
  const unreadable: string[] = [];
  for (const [file, stored] of Object.entries(storedFiles)) {
    const schema = schemaNamed(stored.schema);
    const reason = unreadableReason(schema);
    if (reason === undefined) {
      shapes[file] = shapeOf(schema);
      continue;
    }
    unreadable.push(...unreadablePartsOf(file, schema));
  }
  return { shapes, unreadable };
}

/** The copy's format, which prettier leaves alone, see `.prettierignore` */
function serialize(shapes: Record<string, unknown>): string {
  return `${JSON.stringify(shapes, null, 2)}\n`;
}

/** What the copy holds, and nothing at all where no copy is committed */
async function storedCopy(): Promise<
  { text: string; shapes: Record<string, unknown> } | undefined
> {
  if (!(await Fs.pathExists(copyPath))) return undefined;
  const text = await Fs.readFile(copyPath, 'utf8');
  const read: unknown = JSON.parse(text);
  const shapes = schemas.z
    .record(schemas.z.string(), schemas.z.unknown())
    .parse(read);
  return { text, shapes };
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

/** What the check says about what left the copy behind, in one sentence */
function differenceOf(changed: string[], unreadable: string[]): string {
  const said: string[] = [];
  if (changed.length === 1) {
    said.push(
      `the shape of ${changed[0]} differs from the copy in ${copyFile}`
    );
  } else if (changed.length > 1) {
    said.push(
      `the shapes of ${changed.length} files differ from the copy in ${copyFile}: ${changed.join(', ')}`
    );
  }
  if (unreadable.length > 0) {
    const parts =
      unreadable.length === 1 ? 'one part' : `${unreadable.length} parts`;
    said.push(
      `JSON Schema cannot show ${parts}, which the copy leaves out: ${unreadable.join('; ')}`
    );
  }
  if (said.length === 0) {
    said.push(
      `the copy in ${copyFile} holds every shape this Core reads, in another format, so this test and the copy no longer write one shape the same way`
    );
  }
  return said.join(', and ');
}

/** The path shape of one `createPathTo` member, without the data directory */
function pathShapeOf(
  pathTo: ReturnType<typeof createPathTo>,
  dataDir: string,
  name: string
) {
  const member: unknown = Reflect.get(pathTo, name);
  const built: unknown =
    typeof member === 'function'
      ? Reflect.apply(
          member,
          pathTo,
          Array.from({ length: member.length }).fill('<id>')
        )
      : member;
  if (typeof built !== 'string') return undefined;
  const project = pathTo.project('<id>');
  const base = built.startsWith(project) ? project : dataDir;
  return Path.relative(base, built).replaceAll('\\', '/');
}

/** Every `.json` path Core builds, by the member of `createPathTo` it is */
function pathShapes(): Record<string, string | undefined> {
  const dataDir = '<data>';
  const pathTo = createPathTo(dataDir);
  const shapes: Record<string, string | undefined> = {};
  for (const name of Object.keys(pathTo)) {
    if (!name.endsWith('File')) continue;
    shapes[name] = pathShapeOf(pathTo, dataDir, name);
  }
  return shapes;
}

/** The path of every stored file that Core builds one for, by its member */
function pathsOfTheList(): Record<string, string | undefined> {
  const paths: Record<string, string | undefined> = {};
  for (const [file, stored] of Object.entries(storedFiles)) {
    if (stored.path === undefined) continue;
    // Every parameter of a path member is an id, but the version of the
    // Contract copy, which the list names for the reader
    paths[stored.path] = file.replaceAll('<version>', '<id>');
  }
  return paths;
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
      ...Object.values(storedFiles).map((stored) => stored.schema),
      ...Object.keys(notStored),
    ].filter((name) => Reflect.get(schemas, name) === undefined);

    expect(gone).toEqual([]);
  });

  it('is judged here or named as a file no Core stores', function () {
    const judged = new Set(
      Object.values(storedFiles).map((stored) => stored.schema)
    );
    const unjudged = Object.keys(schemas).filter((name) => {
      return (
        namedAfterAFile.test(name) &&
        !judged.has(name) &&
        notStored[name] === undefined
      );
    });

    expect(
      unjudged,
      'A file Core stores belongs on the list of this test with the path it has, so a patch cannot change its shape unseen. One that is stored under no name of its own is named beside it instead. See contributing/testing.md.'
    ).toEqual([]);
  });

  it('is on the list with the path Core builds it at', function () {
    expect(
      pathShapes(),
      'Every file path `createPathTo` builds is a file Core stores, so each one belongs on the list of this test under the path it builds. See contributing/testing.md.'
    ).toEqual(pathsOfTheList());

    // The one stored file Core builds no path to, because a theme's own
    // repository holds it
    expect(schemas.CONTRACT_FILE_NAME).toBe('elek.contract.json');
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

  it('is one JSON Schema can show, for every file on the list', function () {
    expect(
      readShapes().unreadable,
      'A part JSON Schema cannot show leaves its file out of the comparison, so nothing would say a patch changed it. Keep every stored file representable. See contributing/testing.md.'
    ).toEqual([]);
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
      const { shapes, unreadable } = readShapes();

      if (versionStepRuns) {
        // The copy a release writes holds every stored file, so a part JSON
        // Schema cannot show stops the release rather than leaving its file out
        expect(unreadable, 'the release reads every stored shape').toEqual([]);
        await expect(serialize(shapes)).toMatchFileSnapshot(copyPath);
        return;
      }

      const copy = await storedCopy();
      if (copy === undefined) {
        throw new Error(
          `The copy of the shapes is missing at ${copyFile}. Only the version step of a release writes it, so take the copy back from \`main\` rather than from this working copy. See contributing/testing.md.`
        );
      }

      const changed = changedShapes(copy.shapes, shapes);
      expect(
        serialize(shapes),
        `A patch of Core changes the shape of no file it stores, and ${differenceOf(changed, unreadable)}. Write a minor or a major changeset for ${corePackage} where the change is meant, which is what lets the next release carry it. See contributing/testing.md.`
      ).toBe(copy.text);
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

describe('the copy of the shapes', function () {
  it.each([
    { script: versionScript, writes: true },
    { script: 'test', writes: false },
    { script: 'coverage', writes: false },
    { script: 'dev', writes: false },
    { script: undefined, writes: false },
  ])('is written where $script runs the test: $writes', function (row) {
    expect(
      writesTheCopy(row.script),
      'Only the version step of a release writes the copy, so no other run can refresh it past the check, `vitest --update` included. See contributing/testing.md.'
    ).toBe(row.writes);
  });

  it('is written in the version step of a release, which `cd.yml` runs', async function () {
    const read: unknown = await Fs.readJson(
      Path.join(repositoryRoot, 'package.json')
    );
    const manifest = schemas.z
      .object({
        scripts: schemas.z.record(schemas.z.string(), schemas.z.string()),
      })
      .parse(read);
    const script = manifest.scripts[versionScript] ?? '';
    const workflow = await Fs.readFile(
      Path.join(repositoryRoot, '.github/workflows/cd.yml'),
      'utf8'
    );

    expect(
      {
        versionsThePackages: script.includes('changeset version'),
        writesTheCopy: script.includes(`vitest run ${testFile} --update`),
        isWhatTheReleaseRuns: workflow.includes(
          `version-script: pnpm run ${versionScript}`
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

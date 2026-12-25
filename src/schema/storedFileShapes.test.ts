import { readChangesets } from '@changesets/read';
import Fs from 'fs-extra';
import Path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { parsedSource, productionSourceFiles } from '../test/documentation.js';
import { schemaNamed } from '../test/schemaNamed.js';
import * as pathBuilders from '../util/node.js';
import * as schemas from './index.js';

/** One stored file: the schema that reads it, and the paths Core builds it at */
interface StoredFile {
  schema: string;
  /**
   * The members of `createPathTo` that build it. More than one where Core
   * builds the file under the data directory and under a folder it is given.
   */
  paths: string[];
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
  // Under the data directory, and under the folder of a clone or a
  // provisioned copy that `projectFileIn` is given
  'project.json': {
    schema: 'projectFileSchema',
    paths: ['projectFile', 'projectFileIn'],
  },
  'assets/<id>.json': { schema: 'assetFileSchema', paths: ['assetFile'] },
  'collections/<id>/collection.json': {
    schema: 'collectionFileSchema',
    paths: ['collectionFile'],
  },
  'collections/<id>/<id>.json': {
    schema: 'entryFileSchema',
    paths: ['entryFile'],
  },
  'components/<id>/component.json': {
    schema: 'componentFileSchema',
    paths: ['componentFile'],
  },
  'contracts/<id>/contract.json': {
    schema: 'contractFileSchema',
    paths: ['contractFile'],
  },
  'contracts/<id>/<version>.json': {
    schema: 'contractVersionFileSchema',
    paths: ['contractVersionFile'],
  },
  'destinations/<id>/destination.json': {
    schema: 'destinationFileSchema',
    paths: ['destinationFile'],
  },
  'user.json': { schema: 'userFileSchema', paths: ['userFile'] },
  'elek.contract.json': {
    schema: 'contractSchema',
    paths: ['themeContractFileIn'],
  },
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

/**
 * A `.json` path `createPathTo` builds that holds no stored file, each with
 * why no shape rule covers it
 */
const notCompared: Record<string, string> = {
  copiedAssetsFileIn:
    'the record of the Assets one build copied, which a build that cannot read it refuses rather than acting on',
};

/** The names this file judges, which is every schema named after a file */
const namedAfterAFile = /FileSchema$/;

/** The one production file that may name a path to a file Core stores */
const pathBuilder = 'src/util/node.ts';

/** The calls that build a path, read on the `node:path` import of a file */
const pathCalls = new Set(['join', 'resolve']);

/** The platforms `node:path` carries the same calls under */
const pathPlatforms = new Set(['posix', 'win32']);

/** The one builder of `src/util/node.ts` this test reads by its return */
const pathFactory = 'createPathTo';

/** What the last segment of a path to a stored file ends in */
const jsonExtension = '.json';

/** A part of a template only a variable carries, which this check cannot read */
const unreadablePart = '\u0000';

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

/** Whether a path's last segment names a JSON file rather than an extension */
function namesAJsonFile(path: string): boolean {
  const name = path.split(/[/\\]/).at(-1) ?? '';
  return name.endsWith(jsonExtension) && name !== jsonExtension;
}

/** What one `createPathTo` member builds, and where this test can read it */
interface BuiltPath {
  /** The whole path, as the member built it */
  path: string;
  /**
   * What the path holds below the root it starts in, and nothing where it
   * starts in no root this test knows
   */
  shape: string | undefined;
}

/**
 * The path of one `createPathTo` member, with what it holds below the root it
 * starts in: the Project folder, the data directory or a root the member was
 * given, whichever of them is the longest it starts in
 */
function builtPathOf(
  pathTo: ReturnType<typeof pathBuilders.createPathTo>,
  dataDir: string,
  name: string
): BuiltPath | undefined {
  const member: unknown = Reflect.get(pathTo, name);
  const args: string[] =
    typeof member === 'function'
      ? Array.from<string>({ length: member.length }).fill('<id>')
      : [];
  const built: unknown =
    typeof member === 'function' ? Reflect.apply(member, pathTo, args) : member;
  if (typeof built !== 'string') return undefined;
  const base = [pathTo.project('<id>'), dataDir, ...args]
    .filter((root) => built.startsWith(root))
    .toSorted((one, other) => other.length - one.length)
    .at(0);
  if (base === undefined) return { path: built, shape: undefined };
  return {
    path: built,
    shape: Path.relative(base, built).replaceAll('\\', '/'),
  };
}

/**
 * Every path `createPathTo` builds that names a `.json` file, by the member
 * it is, and every member naming one whose root this test cannot read. Read
 * by the path it builds rather than by the member's name, so a member named
 * anything at all is judged.
 */
function pathShapes(): { shapes: Record<string, string>; unrooted: string[] } {
  const dataDir = '<data>';
  const pathTo = pathBuilders.createPathTo(dataDir);
  const shapes: Record<string, string> = {};
  const unrooted: string[] = [];
  for (const name of Object.keys(pathTo)) {
    const built = builtPathOf(pathTo, dataDir, name);
    if (built === undefined) continue;
    if (built.shape === undefined) {
      if (namesAJsonFile(built.path)) {
        unrooted.push(`${name} builds ${built.path}`);
      }
      continue;
    }
    if (!namesAJsonFile(built.shape)) continue;
    shapes[name] = built.shape;
  }
  return { shapes, unrooted };
}

/** The path of every stored file that Core builds one for, by its member */
function pathsOfTheList(): Record<string, string> {
  const paths: Record<string, string> = {};
  for (const [file, stored] of Object.entries(storedFiles)) {
    for (const member of stored.paths) {
      // Every parameter of a path member is an id, but the version of the
      // Contract copy, which the list names for the reader
      paths[member] = file.replaceAll('<version>', '<id>');
    }
  }
  return paths;
}

/** Every `const` of Core's sources holding one string, by the name it has */
function nameConstants(): Map<string, string> {
  const constants = new Map<string, string>();
  for (const file of productionSourceFiles()) {
    for (const statement of parsedSource(file).statements) {
      if (!ts.isVariableStatement(statement)) continue;
      for (const declared of statement.declarationList.declarations) {
        const value = declared.initializer;
        if (value === undefined || !ts.isStringLiteralLike(value)) continue;
        if (!ts.isIdentifier(declared.name)) continue;
        constants.set(declared.name.text, value.text);
      }
    }
  }
  return constants;
}

/**
 * What an expression spells out, with every part only a variable carries
 * marked. Core's own code writes a file name as a literal, as a template or
 * as the name constant one of those was given.
 */
function spelledOut(
  node: ts.Expression,
  constants: Map<string, string>
): string | undefined {
  if (ts.isStringLiteralLike(node)) return node.text;
  if (ts.isIdentifier(node)) return constants.get(node.text);
  if (!ts.isTemplateExpression(node)) return undefined;
  return node.templateSpans.reduce(
    (text, span) => `${text}${unreadablePart}${span.literal.text}`,
    node.head.text
  );
}

/** The file Core stores that an expression names, and nothing for any other */
function storedFileNamedBy(
  node: ts.Expression,
  constants: Map<string, string>
): string | undefined {
  const text = spelledOut(node, constants);
  if (text === undefined || !namesAJsonFile(text)) return undefined;
  const name = text.split(/[/\\]/).at(-1) ?? '';
  return name.includes(unreadablePart) ? undefined : name;
}

/**
 * How one file reaches `node:path`, which is the import style it is written
 * in. Core's own convention is the default import, and a file may hold the
 * namespace and the calls at once.
 */
interface PathImport {
  /** Every name the file holds the module or one of its platforms under */
  namespaces: Set<string>;
  /** Every name the file calls `join` or `resolve` under, with no namespace */
  calls: Set<string>;
}

/** Whether an expression is a file's `node:path`, or a platform of it */
function namesThePathImport(
  node: ts.Expression,
  pathImport: PathImport
): boolean {
  if (ts.isIdentifier(node)) return pathImport.namespaces.has(node.text);
  return (
    ts.isPropertyAccessExpression(node) &&
    pathPlatforms.has(node.name.text) &&
    ts.isIdentifier(node.expression) &&
    pathImport.namespaces.has(node.expression.text)
  );
}

/** Whether a call builds a path, on the `node:path` import the file holds */
function buildsAPath(node: ts.CallExpression, pathImport: PathImport): boolean {
  const called = node.expression;
  if (ts.isIdentifier(called)) return pathImport.calls.has(called.text);
  return (
    ts.isPropertyAccessExpression(called) &&
    pathCalls.has(called.name.text) &&
    namesThePathImport(called.expression, pathImport)
  );
}

/**
 * How a file reaches `node:path`, and nothing where it does not import it.
 * A default and a namespace import both carry the module under one name, and
 * a named import carries a call or a platform under the name it is given.
 */
function pathImportOf(source: ts.SourceFile): PathImport | undefined {
  const namespaces = new Set<string>();
  const calls = new Set<string>();
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement)) continue;
    if (!ts.isStringLiteralLike(statement.moduleSpecifier)) continue;
    if (statement.moduleSpecifier.text !== 'node:path') continue;
    const clause = statement.importClause;
    if (clause === undefined) continue;
    if (clause.name !== undefined) namespaces.add(clause.name.text);
    const bindings = clause.namedBindings;
    if (bindings === undefined) continue;
    if (ts.isNamespaceImport(bindings)) {
      namespaces.add(bindings.name.text);
      continue;
    }
    for (const element of bindings.elements) {
      const imported = (element.propertyName ?? element.name).text;
      if (pathCalls.has(imported)) calls.add(element.name.text);
      if (pathPlatforms.has(imported)) namespaces.add(element.name.text);
    }
  }
  if (namespaces.size === 0 && calls.size === 0) return undefined;
  return { namespaces, calls };
}

/** One place Core's own code builds a path, by the file it names */
interface BuiltFileName {
  /** The file the path's last segment names */
  name: string;
  /** The line of the source the name sits on */
  line: number;
}

/** Every file Core stores that the paths built below one node name */
function storedFilesNamedIn(
  node: ts.Node,
  source: ts.SourceFile,
  pathImport: PathImport,
  constants: Map<string, string>
): BuiltFileName[] {
  const found: BuiltFileName[] = [];
  const walk = (current: ts.Node): void => {
    if (ts.isCallExpression(current) && buildsAPath(current, pathImport)) {
      for (const argument of current.arguments) {
        const name = storedFileNamedBy(argument, constants);
        if (name === undefined) continue;
        const at = source.getLineAndCharacterOfPosition(
          argument.getStart(source)
        );
        found.push({ name, line: at.line + 1 });
      }
    }
    ts.forEachChild(current, walk);
  };
  walk(node);
  return found;
}

/**
 * Every place outside `src/util/node.ts` where Core's own code builds a path
 * naming a file it stores, by the file and the line it is on
 */
function storedPathsBuiltElsewhere(): string[] {
  const constants = nameConstants();
  const found: string[] = [];
  for (const file of productionSourceFiles()) {
    if (file === pathBuilder) continue;
    const source = parsedSource(file);
    const pathImport = pathImportOf(source);
    if (pathImport === undefined) continue;
    found.push(
      ...storedFilesNamedIn(source, source, pathImport, constants).map(
        (built) => `${file}:${built.line} builds a path to ${built.name}`
      )
    );
  }
  return found.toSorted();
}

/** Whether a statement carries the `export` keyword */
function isExported(statement: ts.Statement): boolean {
  if (!ts.canHaveModifiers(statement)) return false;
  return (ts.getModifiers(statement) ?? []).some(
    (modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword
  );
}

/**
 * What one statement declares, by the name it declares it under. A function
 * and a `const` holding one both build a path, so both are read.
 */
function exportedNamesOf(statement: ts.Statement): [string, ts.Node][] {
  if (ts.isFunctionDeclaration(statement)) {
    if (statement.name === undefined) return [];
    return [[statement.name.text, statement]];
  }
  if (!ts.isVariableStatement(statement)) return [];
  const declared: [string, ts.Node][] = [];
  for (const declaration of statement.declarationList.declarations) {
    if (!ts.isIdentifier(declaration.name)) continue;
    declared.push([declaration.name.text, declaration]);
  }
  return declared;
}

/**
 * Every name `src/util/node.ts` exports that builds a path to a `.json`
 * file, with the file it names. `createPathTo` itself is left out, because
 * this test reads the paths of its return.
 */
function exportedPathBuilders(): Record<string, string> {
  const source = parsedSource(pathBuilder);
  const pathImport = pathImportOf(source);
  if (pathImport === undefined) return {};
  const constants = nameConstants();
  const builders: Record<string, string> = {};
  for (const statement of source.statements) {
    if (!isExported(statement)) continue;
    for (const [name, declared] of exportedNamesOf(statement)) {
      if (name === pathFactory) continue;
      const built = storedFilesNamedIn(declared, source, pathImport, constants);
      const names = [...new Set(built.map((one) => one.name))].toSorted();
      if (names.length === 0) continue;
      builders[name] = names.join(', ');
    }
  }
  return builders;
}

/**
 * Every builder of a `.json` path that `src/util/node.ts` exports and
 * `createPathTo` does not return, so no member of `createPathTo` reads it
 */
function buildersCreatePathToDropped(): string[] {
  const returned = new Set<unknown>(
    Object.values(pathBuilders.createPathTo('<data>'))
  );
  return Object.entries(exportedPathBuilders())
    .filter(([name]) => !returned.has(Reflect.get(pathBuilders, name)))
    .map(([name, file]) => `${name} builds ${file}`);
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

  it('is on the list with the paths Core builds it at', function () {
    const { shapes, unrooted } = pathShapes();
    const compared = Object.fromEntries(
      Object.entries(shapes).filter(([name]) => notCompared[name] === undefined)
    );

    // Soft, so one run names every problem of the three rather than the first
    expect
      .soft(
        compared,
        'Every `.json` path `createPathTo` builds names a file Core stores, so each one belongs on the list of this test under the path it builds. One that holds no stored file is named beside the list instead. See contributing/testing.md.'
      )
      .toEqual(pathsOfTheList());

    expect
      .soft(
        Object.keys(notCompared).filter((name) => shapes[name] === undefined),
        'A name beside the list answers for a `.json` path `createPathTo` builds, so a renamed or dropped member is named there for nothing. See contributing/testing.md.'
      )
      .toEqual([]);

    expect
      .soft(
        unrooted,
        'A `.json` path `createPathTo` builds starts in the data directory, in the Project folder or in a root the member is given, so this test reads what it holds below that root and judges it. See contributing/testing.md.'
      )
      .toEqual([]);
  });

  it('is built by a function `createPathTo` returns', function () {
    expect(
      buildersCreatePathToDropped(),
      `A builder of a \`.json\` path in ${pathBuilder} is returned by \`createPathTo\`, so the path it builds reaches the list of this test. Return it there, then put the file it names on the list or name the path beside the list. See contributing/testing.md.`
    ).toEqual([]);
  });

  it('is built in src/util/node.ts and in no other production file', function () {
    expect(
      storedPathsBuiltElsewhere(),
      `Every path to a file Core stores is built in ${pathBuilder}, so a new stored file reaches the list of this test whatever its schema is named. Add a builder there that \`createPathTo\` returns and call that. A path to a \`.json\` file Core does not store is built there too and named beside the list, as the record of the Assets a build copied is. See contributing/testing.md.`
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

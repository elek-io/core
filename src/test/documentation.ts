import Path from 'node:path';
import { fileURLToPath } from 'node:url';
import Fs from 'fs-extra';
import ts from 'typescript';
import { z } from 'zod';
import { entryTitleFieldTypeSchema } from '../schema/fieldSchema.js';
import { TAIL_FILE_HEADER } from '../util/log.js';
import {
  releaseDiffSchema,
  semverBumpSchema,
} from '../schema/releaseSchema.js';

/**
 * The machine checkable half of the documentation rules.
 *
 * Rules live here rather than in the test so the baseline can be regenerated
 * without a test runner. The half no machine can check is in
 * contributing/documentation.md.
 */
export const repositoryRoot = Path.resolve(
  Path.dirname(fileURLToPath(import.meta.url)),
  '../..'
);

/** The doc that explains every rule, quoted in each failure message. */
export const rulesDoc = 'contributing/documentation.md';

/** Longest a single prose paragraph or list item may be, in characters. */
const maxParagraphLength = 400;

/** Most paragraphs allowed in a row without a list, table, fence or heading. */
const maxProseRun = 3;

/** Most content lines allowed between one heading and the next. */
const maxSectionLength = 45;

/** Most lines a JSDoc block may span before its reasoning belongs in a doc. */
const maxJsdocBlockLength = 12;

/** Tags a JSDoc block may use. The rest restate what the types already state. */
const allowedJsdocTags = new Set([
  'param',
  'returns',
  'throws',
  'example',
  'see',
  'default',
  'deprecated',
  'todo',
]);

/**
 * Every language a fence may name, which a block has to name one of.
 *
 * `ts` and `js` are deliberately absent, they duplicate the long form, and so
 * is the empty language: a diagram, a tree or a log names `text`. Every other
 * one is listed only where GitHub and the elek.io website both color it, except
 * `mermaid`: GitHub draws the diagram and the website shows its lines, so a
 * mermaid diagram belongs outside `docs/`.
 */
const allowedFenceLanguages = new Set([
  'typescript',
  'tsx',
  'javascript',
  'astro',
  'html',
  'bash',
  'json',
  'jsonc',
  'yaml',
  'http',
  'diff',
  'markdown',
  'mermaid',
  'text',
]);

/**
 * Words that stay capitalized mid-heading. Acronyms pass automatically, so this
 * holds only mixed-case names: the domain nouns and the products Core names.
 */
const capitalizedWords = new Set([
  'Project',
  'Collection',
  'Component',
  'Entry',
  'Entries',
  'Value',
  'Asset',
  'Release',
  'Contract',
  'Destination',
  'Mapping',
  'User',
  'Core',
  'Astro',
  'Git',
  'GitHub',
  'Actions',
  'TypeScript',
  'JavaScript',
  'OpenAPI',
  'Node',
  'Markdown',
  'Desktop',
  'Cloud',
  'Windows',
  'Linux',
  'macOS',
  'Zod',
  'Vite',
  'Vitest',
  'Prettier',
  'ESLint',
  'Sentry',
  'Strapi',
  'Directus',
  'Payload',
  'TinaCMS',
  'Contentful',
  'Sanity',
  'Starlight',
  'Vercel',
  'Netlify',
  'Cloudflare',
  'Pages',
]);

/**
 * Repositories other than Core. A source path belonging to one of these is not
 * expected to exist here, so the line has to name the repository.
 */
const externalRepositories = [
  'Desktop',
  'Cloud',
  'dugite',
  'GitHub Desktop',
  'VS Code',
  'Astro',
  'Client',
];

/** Words that read as filler or marketing. Plain alternatives are in the rules doc. */
const blockedWords = [
  'additionally',
  'crucial',
  'delve',
  'seamless',
  'seamlessly',
  'robust',
  'powerful',
  'leverage',
  'leverages',
  'leveraging',
  'utilize',
  'utilizes',
  'utilizing',
  'facilitate',
  'facilitates',
  'showcase',
  'showcases',
  'tapestry',
  'testament',
  'pivotal',
  'garner',
  'intricate',
  'enduring',
  'vibrant',
  'groundbreaking',
  'renowned',
  'enhance',
  'enhances',
  'interplay',
  'substrate',
  'nexus',
  'bedrock',
  'modality',
  'paradigm',
  'flywheel',
  'endgame',
];

/** Phrases with a shorter plain form, and metaphors with a concrete alternative. */
const blockedPhrases = [
  'in order to',
  'it is important to note',
  'it should be noted',
  'due to the fact that',
  'a wide range of',
  'a variety of',
  'when it comes to',
  'worth noting',
  'under the hood',
  'best practice',
  'api surface',
  'north star',
  'gold-plating',
];

/**
 * Terms the product no longer has, with what to write instead. A doc that
 * brings one back names a thing the product does not have.
 */
const retiredTerms = [
  {
    pattern: /\bsingle[ -]entr(?:y|ies)\b/,
    instead: '"Collection that holds one Entry"',
  },
];

/**
 * Words that date a sentence. Consumer docs ship versioned with the code, so
 * what is true is whatever that version does.
 */
const temporalWords = [
  'currently',
  'recently',
  'at the moment',
  'as of today',
  'for now',
  'at this time',
];

export interface Violation {
  file: string;
  line: number;
  message: string;
}

/**
 * One checkable rule. `files` picks what it reads, `check` returns every
 * violation found in a single file.
 */
export interface Rule {
  id: string;
  summary: string;
  files: () => string[];
  check: (file: string, content: string) => Violation[];
}

interface MarkdownLine {
  number: number;
  text: string;
  inFence: boolean;
}

interface MarkdownLink {
  target: string;
  line: number;
}

interface JsdocBlock {
  startLine: number;
  lines: string[];
}

export function readFile(file: string): string {
  return Fs.readFileSync(Path.join(repositoryRoot, file), 'utf8');
}

export function exists(file: string): boolean {
  return Fs.pathExistsSync(Path.join(repositoryRoot, file));
}

const parsedSources = new Map<string, ts.SourceFile>();

/**
 * One of Core's sources as TypeScript's own parser reads it, parsed once.
 *
 * Every check reads a file by the same repository relative path, so one cache
 * serves every walk of one source.
 */
export function parsedSource(file: string): ts.SourceFile {
  const held = parsedSources.get(file);
  if (held !== undefined) return held;
  const parsed = ts.createSourceFile(
    file,
    readFile(file),
    ts.ScriptTarget.Latest,
    true
  );
  parsedSources.set(file, parsed);
  return parsed;
}

/** Lists every file below the given directories that matches, repository relative. */
function filesIn(directories: string[], matches: (name: string) => boolean) {
  const found: string[] = [];
  for (const directory of directories) {
    const absolute = Path.join(repositoryRoot, directory);
    if (!Fs.pathExistsSync(absolute)) continue;
    for (const entry of Fs.readdirSync(absolute, {
      withFileTypes: true,
      recursive: true,
    })) {
      if (!entry.isFile() || !matches(entry.name)) continue;
      const file = Path.join(entry.parentPath, entry.name);
      found.push(Path.relative(repositoryRoot, file).replaceAll('\\', '/'));
    }
  }
  return found.toSorted();
}

function markdownFilesIn(...directories: string[]): string[] {
  return filesIn(directories, (name) => name.endsWith('.md'));
}

const documentationFiles = () => markdownFilesIn('docs');
const contributingFiles = () => markdownFilesIn('contributing');
const planFiles = () => markdownFilesIn('plans');
const sourceFiles = () => filesIn(['src'], (name) => name.endsWith('.ts'));

/**
 * The `CoreErrorType` to status code mapping, read out of its declaration.
 *
 * `docs/error-handling.md` restates this as a table a consumer branches on,
 * and a table maintained by hand drifts from the literal it copies. Parsed
 * rather than imported, because a rule reads the repository as text.
 */
function statusCodesOf(): Map<string, string> {
  const source = readFile('src/util/shared.ts');
  const block =
    /const statusCodes: Record<CoreErrorType, number> = \{([^}]*)\}/s.exec(
      source
    )?.[1];
  if (block === undefined) {
    throw new Error(
      'statusCodes is not declared as expected in src/util/shared.ts'
    );
  }
  return new Map(
    [...block.matchAll(/(\w+):\s*(\d{3})/g)].map(([, type, code]) => [
      type ?? '',
      code ?? '',
    ])
  );
}

/**
 * Every value `CoreErrorReason` holds, read out of the given source of
 * `src/schema/serviceSchema.ts`.
 *
 * Two consumer docs restate the list as a table an app maps, and a table
 * maintained by hand drifts from the enum it copies. Parsed rather than
 * imported, because a rule reads the repository as text, and the source is
 * an argument so a self-test can feed it a declaration that moved.
 */
export function errorReasonsOf(source: string): Set<string> {
  const block =
    /export const coreErrorReasonSchema = z\.enum\(\[([^\]]*)\]/s.exec(
      source
    )?.[1];
  if (block === undefined) {
    throw new Error(
      'CoreErrorReason is not declared as expected in src/schema/serviceSchema.ts'
    );
  }
  return new Set(
    [...block.matchAll(/'[a-z_]+'/g)].map((value) => value[0].slice(1, -1))
  );
}

/** A row of the documented release table, which names an array, a change type and a bump. */
const tableRowSchema = z.object({
  arrays: z.string(),
  changeType: z.string(),
  bump: z.string(),
});

/** A zod schema, read for the type it declares and the schema it may wrap. */
const wrappingSchema = z.object({
  def: z.object({ type: z.string(), innerType: z.unknown().optional() }),
});

/** An array of a release diff, read for the change types its items carry. */
const changeArraySchema = z.object({
  element: z.object({
    shape: z.object({
      changeType: z.object({ options: z.array(z.string()) }),
    }),
  }),
});

/**
 * A schema with every wrapper resolved, so `type` tells what it really is.
 *
 * `.readonly()` and the like wrap the schema they are called on, so a
 * readonly array declares `readonly` and keeps its `element` one level down
 * under `innerType`. Following `innerType` while there is one leaves the
 * schema itself, whatever it arrived wrapped in.
 */
function resolvedSchemaOf(schema: unknown): { type: string; schema: unknown } {
  const { def } = wrappingSchema.parse(schema);
  if (def.innerType === undefined) return { type: def.type, schema };
  return resolvedSchemaOf(def.innerType);
}

/**
 * Every change type a release diff can carry, by the array it arrives in.
 *
 * `docs/releases.md` restates these as a table whoever releases reads, and a
 * table maintained by hand drifts from the enums it copies. Walked from
 * `releaseDiffSchema` so an array added there cannot stay undocumented: a
 * field that is no array is skipped, `unreadable` is skipped by name, and an
 * array that cannot be read throws.
 */
function changeTypesOf(): Map<string, string[]> {
  const byArray = new Map<string, string[]>();
  for (const [array, field] of Object.entries(releaseDiffSchema.shape)) {
    // The one array of the diff that carries no change: the objects it could
    // not compare, which the prose of that section states instead
    if (array === 'unreadable') continue;
    const resolved = resolvedSchemaOf(field);
    if (resolved.type !== 'array') continue;
    const change = changeArraySchema.safeParse(resolved.schema);
    if (!change.success) {
      throw new Error(
        `releaseDiffSchema.${array} is an array whose items carry no changeType enum, so either it holds something other than changes, or its changeType sits behind a wrapper this rule does not read`
      );
    }
    byArray.set(array, change.data.element.shape.changeType.options);
  }
  return byArray;
}

/**
 * The bump `ReleaseService` gives each change type, read out of the literals
 * it pushes, under the array it is pushed into where the push names one and
 * under the change type alone besides.
 *
 * Every push writes `bump` directly after `changeType`. A push naming an
 * array of the diff answers for that array alone, so one change type can
 * carry a different bump in two of them. A push into a local array, which is
 * how a field change reaches both `fieldChanges` and `componentFieldChanges`,
 * is read under its change type instead and answers for every row naming it.
 */
function changeBumpsOf(declared: Map<string, string[]>): {
  byArray: Map<string, Set<string>>;
  byType: Map<string, Set<string>>;
} {
  const source = readFile('src/service/ReleaseService.ts').replaceAll(
    /\s+/g,
    ' '
  );
  const byArray = new Map<string, Set<string>>();
  const byType = new Map<string, Set<string>>();
  for (const [array, changeTypes] of declared) {
    for (const changeType of changeTypes) {
      const pair = `changeType: '${changeType}', bump: `;
      const classified = semverBumpSchema.options.filter((bump) =>
        source.includes(`${pair}'${bump}'`)
      );
      byType.set(changeType, new Set(classified));
      // Nothing but keys of the pushed literal between the array and the
      // pair, so a pair of the push after it is never read as this one's
      const pushed = semverBumpSchema.options.filter((bump) =>
        new RegExp(`\\b${array}\\.push\\(\\{[^})]*${pair}'${bump}'`).test(
          source
        )
      );
      if (pushed.length > 0) {
        byArray.set(`${array}.${changeType}`, new Set(pushed));
      }
    }
  }
  return { byArray, byType };
}

/** What the coverage rule reads. A test documents nobody, so it is left out. */
export const productionSourceFiles = () =>
  sourceFiles().filter(
    (file) => !file.endsWith('.test.ts') && !file.startsWith('src/test/')
  );

/** One file per service class, directly in `src/service/`. */
const serviceFiles = () =>
  productionSourceFiles().filter((file) =>
    /^src\/service\/[^/]+Service\.ts$/.test(file)
  );
const rootFiles = () =>
  ['AGENTS.md', 'README.md'].filter((file) => exists(file));

/** Everything a style rule shapes. Plans are out, a captured idea is a draft. */
const styledFiles = () => [
  ...documentationFiles(),
  ...contributingFiles(),
  ...rootFiles(),
];

/** Every markdown file, for the rules that check correctness rather than shape. */
const allMarkdownFiles = () => [...styledFiles(), ...planFiles()];

/** Splits into lines, marking the ones inside a fenced code block. */
function linesOf(content: string): MarkdownLine[] {
  let inFence = false;
  return content.split('\n').map((text, index) => {
    const isDelimiter = text.trimStart().startsWith('```');
    const line = { number: index + 1, text, inFence: inFence || isDelimiter };
    if (isDelimiter) inFence = !inFence;
    return line;
  });
}

/**
 * True where a line of a saved log tail is the one the template writes,
 * whatever value the file filled its `{from}`, `{to}` or `{count}` in.
 */
function matchesTailFileLine(template: string, text: string): boolean {
  const pattern = template
    .split(/\{(?:from|to|count)\}/)
    .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('.+');
  return new RegExp(`^${pattern}$`).test(text);
}

/** True for a paragraph of prose, false for headings, lists, tables and quotes. */
function isProse(text: string): boolean {
  const trimmed = text.trim();
  if (trimmed === '') return false;
  return !/^(#{1,6}\s|[-*+]\s|>|\||\d+\.\s|<)/.test(trimmed);
}

/** True for a list item, so the length rules cover it like a paragraph. */
function isListItem(text: string): boolean {
  return /^\s*([-*+]|\d+\.)\s/.test(text);
}

/** Removes inline code, whose contents follow the code rules, not the prose rules. */
function withoutInlineCode(text: string): string {
  return text.replaceAll(/`[^`]*`/g, '');
}

/**
 * Turns a heading into the anchor GitHub generates for it.
 *
 * GitHub strips punctuation but keeps `-` and `_`, then turns each space into a
 * hyphen, each space separately rather than each run. So `min_scale` survives,
 * and `min_scale = 1` yields two hyphens because the stripped `=` leaves two
 * spaces behind. Verified against GitHub's own markdown API rather than inferred.
 */
export function anchorOf(heading: string): string {
  return heading
    .toLowerCase()
    .replaceAll(/[^\p{L}\p{N} _-]/gu, '')
    .trim()
    .replaceAll(/\s/g, '-');
}

/** Every anchor a markdown file offers, taken from its headings. */
function anchorsOf(content: string): Set<string> {
  const anchors = new Set<string>();
  for (const line of linesOf(content)) {
    if (line.inFence) continue;
    const heading = /^#{1,6}\s+(.*)$/.exec(line.text);
    if (heading?.[1]) anchors.add(anchorOf(heading[1]));
  }
  return anchors;
}

/** Collects every markdown link target outside code fences. */
function linksOf(content: string): MarkdownLink[] {
  const links: MarkdownLink[] = [];
  for (const line of linesOf(content)) {
    if (line.inFence) continue;
    for (const match of line.text.matchAll(/\]\(([^)\s]+)\)/g)) {
      if (match[1]) links.push({ target: match[1], line: line.number });
    }
  }
  return links;
}

function isExternalLink(target: string): boolean {
  return /^(https?:|mailto:)/.test(target);
}

/** Resolves a link target against the linking file, dropping any anchor. */
function resolveTarget(file: string, target: string): string {
  const path = target.split('#')[0] ?? '';
  if (path === '') return file;
  return Path.posix.normalize(Path.posix.join(Path.dirname(file), path));
}

/**
 * The lines the punctuation rule reads. Markdown gives up its prose outside a
 * fence, a source file only its comment lines, so an en dash inside a string
 * or a character class stays the code's business rather than the writer's.
 */
function punctuatedLinesOf(
  file: string,
  content: string
): { number: number; text: string }[] {
  if (!file.endsWith('.ts'))
    return linesOf(content).filter((line) => !line.inFence);
  return content
    .split('\n')
    .map((text, index) => ({ number: index + 1, text }))
    .filter((line) => /^\s*(\/\/|\/\*|\*)/.test(line.text));
}

/** Collects every JSDoc block in a TypeScript file. */
function jsdocBlocksOf(content: string): JsdocBlock[] {
  const blocks: JsdocBlock[] = [];
  let current: JsdocBlock | null = null;
  for (const [index, text] of content.split('\n').entries()) {
    const trimmed = text.trim();
    if (current === null) {
      if (!trimmed.startsWith('/**')) continue;
      current = { startLine: index + 1, lines: [text] };
    } else {
      current.lines.push(text);
    }
    if (trimmed.includes('*/')) {
      blocks.push(current);
      current = null;
    }
  }
  return blocks;
}

/** A symbol the coverage rule requires a JSDoc block on. */
interface ExportedSymbol {
  name: string;
  line: number;
  hasBlock: boolean;
}

/** True when a node carries a block, its own or the variable statement's. */
let classMemberCache: Map<string, Set<string>> | null = null;

/**
 * Maps every class Core declares to its member names, so a comment naming
 * `Class.member` can be resolved. Built once, it parses every source file.
 */
function classMembers(): Map<string, Set<string>> {
  if (classMemberCache !== null) return classMemberCache;

  const members = new Map<string, Set<string>>();
  for (const file of sourceFiles()) {
    const source = ts.createSourceFile(
      file,
      readFile(file),
      ts.ScriptTarget.Latest,
      true
    );
    const walk = (node: ts.Node) => {
      if (ts.isClassDeclaration(node) && node.name) {
        const known = members.get(node.name.text) ?? new Set<string>();
        for (const member of node.members) {
          if (member.name) known.add(member.name.getText(source));
        }
        members.set(node.name.text, known);
      }
      ts.forEachChild(node, walk);
    };
    walk(source);
  }

  classMemberCache = members;
  return members;
}

function hasJsdoc(node: ts.Node): boolean {
  return ts.getJSDocCommentsAndTags(node).length > 0;
}

/** True when the node declares any of the given modifiers. */
function hasModifier(node: ts.Node, ...kinds: ts.SyntaxKind[]): boolean {
  if (!ts.canHaveModifiers(node)) return false;
  return (ts.getModifiers(node) ?? []).some((modifier) =>
    kinds.includes(modifier.kind)
  );
}

/** What a top-level statement declares, named for a failure message. */
function declaredNameOf(statement: ts.Statement, source: ts.SourceFile) {
  if (ts.isVariableStatement(statement)) {
    return statement.declarationList.declarations
      .map((declaration) => declaration.name.getText(source))
      .join(', ');
  }
  if (
    (ts.isClassDeclaration(statement) ||
      ts.isFunctionDeclaration(statement) ||
      ts.isInterfaceDeclaration(statement) ||
      ts.isTypeAliasDeclaration(statement)) &&
    statement.name !== undefined
  ) {
    return statement.name.text;
  }
  return ts.SyntaxKind[statement.kind];
}

/**
 * True for what may sit below a service class: declarations a compiler
 * erases or the engine hoists, so none is in its temporal dead zone while
 * the class body evaluates.
 */
function isHoisted(statement: ts.Statement): boolean {
  return (
    ts.isInterfaceDeclaration(statement) ||
    ts.isTypeAliasDeclaration(statement) ||
    ts.isFunctionDeclaration(statement)
  );
}

/** True for an initializer that makes its declaration a function, not a value. */
function isFunctionInitializer(node: ts.Expression | undefined): boolean {
  if (node === undefined) return false;
  return ts.isArrowFunction(node) || ts.isFunctionExpression(node);
}

/**
 * Every symbol in a file the coverage rule wants a block on, and whether it has
 * one. Three definitions were counted against the source before this one won:
 *
 * - Every exported symbol, 482 missing. Most are types and zod schemas whose
 *   shape is their own documentation, so the rule would manufacture the noise
 *   that contributing/documentation.md bans.
 * - Only what the four entry points re-export, 28 missing. It misses every
 *   service method, which a consumer reaches through a getter's return type.
 * - Exported functions, classes and their public members, 57 across 24 files.
 */
function exportedSymbolsOf(file: string, content: string): ExportedSymbol[] {
  const source = ts.createSourceFile(
    file,
    content,
    ts.ScriptTarget.Latest,
    true
  );
  const symbols: ExportedSymbol[] = [];

  const nameOf = (node: ts.NamedDeclaration) =>
    node.name === undefined ? 'default' : node.name.getText(source);

  const record = (node: ts.Node, name: string) => {
    symbols.push({
      name,
      line:
        source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1,
      hasBlock: hasJsdoc(node),
    });
  };

  const recordMembers = (node: ts.ClassDeclaration, className: string) => {
    for (const member of node.members) {
      // The class block covers the constructor, and an internal member
      // documents a contributor through the source it sits in
      if (ts.isConstructorDeclaration(member)) continue;
      if (
        hasModifier(
          member,
          ts.SyntaxKind.PrivateKeyword,
          ts.SyntaxKind.ProtectedKeyword
        )
      )
        continue;

      const name = `${className}.${nameOf(member)}`;
      if (ts.isMethodDeclaration(member)) {
        // An overload signature has no body, the implementation carries it
        if (member.body) record(member, name);
        continue;
      }
      if (ts.isGetAccessor(member) || ts.isSetAccessor(member)) {
        record(member, name);
        continue;
      }
      if (!ts.isPropertyDeclaration(member)) continue;
      const initializer = member.initializer;
      if (isFunctionInitializer(initializer)) {
        record(member, name);
        continue;
      }
      // A property holding an object literal only groups methods, like
      // `public branches = {` in GitService, so the methods inside carry it
      if (
        initializer === undefined ||
        !ts.isObjectLiteralExpression(initializer)
      )
        continue;
      for (const property of initializer.properties) {
        const isMethod =
          ts.isMethodDeclaration(property) ||
          (ts.isPropertyAssignment(property) &&
            isFunctionInitializer(property.initializer));
        if (isMethod) record(property, `${name}.${nameOf(property)}`);
      }
    }
  };

  for (const statement of source.statements) {
    // A re-export carries no declaration, the file it points at does
    if (!hasModifier(statement, ts.SyntaxKind.ExportKeyword)) continue;
    if (ts.isFunctionDeclaration(statement)) {
      if (statement.body) record(statement, nameOf(statement));
      continue;
    }
    if (ts.isClassDeclaration(statement)) {
      const className = nameOf(statement);
      record(statement, className);
      recordMembers(statement, className);
      continue;
    }
    if (!ts.isVariableStatement(statement)) continue;
    for (const declaration of statement.declarationList.declarations) {
      if (!isFunctionInitializer(declaration.initializer)) continue;
      record(declaration, declaration.name.getText(source));
    }
  }

  return symbols;
}

/**
 * The name a key declares, whichever way it is written: an identifier, a
 * quoted string, a number, or a computed name whose expression is a literal
 * string. `getText()` would answer the quotes with it, which no rule reading
 * a key can compare.
 *
 * A computed name built from anything else, such as a variable, answers
 * undefined, because no rule can read it without running the file.
 */
function keyNameOf(name: ts.PropertyName): string | undefined {
  if (ts.isComputedPropertyName(name)) {
    return ts.isStringLiteralLike(name.expression)
      ? name.expression.text
      : undefined;
  }
  if (ts.isPrivateIdentifier(name)) {
    return undefined;
  }
  return name.text;
}

export const rules: Rule[] = [
  {
    id: 'structure/indexed',
    summary: 'every doc is listed in its folder index',
    files: () =>
      ['docs/index.md', 'contributing/index.md', 'plans/index.md'].filter(
        exists
      ),
    check: (file, content) => {
      const directory = Path.dirname(file);
      const linked = new Set(
        linksOf(content).map((link) => resolveTarget(file, link.target))
      );
      return markdownFilesIn(directory)
        .filter((candidate) => candidate !== file && !linked.has(candidate))
        .map((candidate) => ({
          file,
          line: 1,
          message: `${candidate} is not listed in this index`,
        }));
    },
  },
  {
    id: 'structure/single-h1',
    summary: 'one H1, on the first line',
    files: () => [...documentationFiles(), ...contributingFiles()],
    check: (file, content) => {
      const headings = linesOf(content).filter(
        (line) => !line.inFence && line.text.startsWith('# ')
      );
      if (headings.length === 1 && headings[0]?.number === 1) return [];
      return [
        {
          file,
          line: headings[0]?.number ?? 1,
          message: `expected exactly one H1 on line 1, found ${headings.length}`,
        },
      ];
    },
  },
  {
    id: 'structure/lead-paragraph',
    summary: 'a lead paragraph follows the H1',
    files: () => [...documentationFiles(), ...contributingFiles()],
    check: (file, content) => {
      const lines = content.split('\n');
      if (lines[1]?.trim() === '' && isProse(lines[2] ?? '')) return [];
      return [
        {
          file,
          line: 3,
          message:
            'the H1 needs a blank line and then a lead paragraph saying what this doc covers',
        },
      ];
    },
  },
  {
    id: 'structure/see-also',
    summary: 'a See also section closes the doc',
    files: () =>
      [...documentationFiles(), ...contributingFiles()].filter(
        (file) => Path.basename(file) !== 'index.md'
      ),
    check: (file, content) => {
      const sections = linesOf(content).filter(
        (line) => !line.inFence && line.text.startsWith('## ')
      );
      const last = sections.at(-1);
      if (last?.text.trim() === '## See also') return [];
      return [
        {
          file,
          line: last?.number ?? 1,
          message: `the last section has to be "## See also", found ${last?.text.trim() ?? 'no section at all'}`,
        },
      ];
    },
  },
  {
    id: 'links/resolve',
    summary: 'every relative link resolves, anchors included',
    files: allMarkdownFiles,
    check: (file, content) => {
      const violations: Violation[] = [];
      for (const link of linksOf(content)) {
        if (isExternalLink(link.target)) continue;
        const target = resolveTarget(file, link.target);
        if (!exists(target)) {
          violations.push({
            file,
            line: link.line,
            message: `link target ${target} does not exist`,
          });
          continue;
        }
        const anchor = link.target.split('#')[1];
        if (anchor === undefined || !target.endsWith('.md')) continue;
        if (!anchorsOf(readFile(target)).has(anchor)) {
          violations.push({
            file,
            line: link.line,
            message: `${target} has no heading anchored at #${anchor}`,
          });
        }
      }
      return violations;
    },
  },
  {
    id: 'links/docs-self-contained',
    summary: 'docs never link outside docs, they ship without the repository',
    files: documentationFiles,
    check: (file, content) =>
      linksOf(content)
        .filter(
          (link) => !isExternalLink(link.target) && !link.target.startsWith('#')
        )
        .filter((link) => !resolveTarget(file, link.target).startsWith('docs/'))
        .map((link) => ({
          file,
          line: link.line,
          message: `${link.target} leaves docs/, which ships without the repository. Use an absolute https://github.com/elek-io/core/blob/main/ URL`,
        })),
  },
  {
    id: 'links/no-plans',
    summary: 'docs and contributing never link into plans',
    files: () => [...documentationFiles(), ...contributingFiles()],
    check: (file, content) =>
      linksOf(content)
        .filter((link) => link.target.includes('plans/'))
        .map((link) => ({
          file,
          line: link.line,
          message: `${link.target} points into plans/, which is deleted once the work ships`,
        })),
  },
  {
    id: 'links/source-paths',
    summary: 'a cited source path exists, or the line names its repository',
    files: () => [...contributingFiles(), ...planFiles(), ...rootFiles()],
    check: (file, content) => {
      const violations: Violation[] = [];
      for (const line of linesOf(content)) {
        if (line.inFence) continue;
        const paths = line.text.matchAll(/\bsrc\/[A-Za-z0-9/._-]+\.tsx?\b/g);
        for (const [path] of paths) {
          if (exists(path)) continue;
          if (externalRepositories.some((name) => line.text.includes(name)))
            continue;
          violations.push({
            file,
            line: line.number,
            message: `${path} is not in Core, and the line does not name the repository it belongs to`,
          });
        }
      }
      return violations;
    },
  },
  {
    id: 'links/jsdoc-see',
    summary: 'every @see path in the source resolves',
    files: sourceFiles,
    check: (file, content) => {
      const violations: Violation[] = [];
      for (const [index, text] of content.split('\n').entries()) {
        const target = /@see\s+\{?@?link\s*([^}\s]+)\}?|@see\s+([^\s{}]+)/
          .exec(text)
          ?.slice(1)
          .find(Boolean);
        if (target === undefined) continue;
        if (isExternalLink(target) || !/\.(md|ts)$/.test(target)) continue;
        const relative = resolveTarget(file, target);
        if (exists(relative) || exists(target)) continue;
        violations.push({
          file,
          line: index + 1,
          message: `@see ${target} resolves to neither ${relative} nor ${target}`,
        });
      }
      return violations;
    },
  },
  {
    id: 'prose/punctuation',
    summary: 'no em dashes, en dashes as dashes, or curly quotes',
    files: () => [...allMarkdownFiles(), ...sourceFiles()],
    check: (file, content) =>
      punctuatedLinesOf(file, content)
        .filter((line) => /[—–‘’“”]/.test(line.text))
        .map((line) => ({
          file,
          line: line.number,
          message: `contains ${[...new Set(line.text.match(/[—–‘’“”]/g))].join(' ')}, use a period, a comma or a straight quote`,
        })),
  },
  {
    id: 'prose/sentence-case-headings',
    summary: 'headings are sentence case',
    files: styledFiles,
    check: (file, content) => {
      const violations: Violation[] = [];
      for (const line of linesOf(content)) {
        if (line.inFence) continue;
        const heading = /^#{1,6}\s+(.*)$/.exec(line.text);
        if (!heading?.[1]) continue;
        const words = withoutInlineCode(heading[1]).split(/\s+/).slice(1);
        for (const part of words.flatMap((word) => word.split('-'))) {
          const bare = part.replaceAll(/[^\p{L}\p{N}.]/gu, '');
          if (bare === '' || !/^\p{Lu}/u.test(bare)) continue;
          if (/^[\p{Lu}\p{N}]+$/u.test(bare) || bare.includes('.')) continue;
          if (capitalizedWords.has(bare)) continue;
          if (capitalizedWords.has(bare.replace(/s$/, ''))) continue;
          violations.push({
            file,
            line: line.number,
            message: `heading is not sentence case, "${bare}" is capitalized mid-heading`,
          });
        }
      }
      return violations;
    },
  },
  {
    id: 'prose/fence-language',
    summary: 'code fences use the agreed language tags',
    files: styledFiles,
    check: (file, content) => {
      const violations: Violation[] = [];
      const allowed = [...allowedFenceLanguages].join(', ');
      let inFence = false;
      for (const [index, text] of content.split('\n').entries()) {
        const trimmed = text.trimStart();
        if (!trimmed.startsWith('```')) continue;
        const language = trimmed.slice(3).trim();
        if (!inFence && !allowedFenceLanguages.has(language)) {
          violations.push({
            file,
            line: index + 1,
            message:
              language === ''
                ? `fence names no language, use one of ${allowed}`
                : `fence language "${language}" is not allowed, use one of ${allowed}`,
          });
        }
        inFence = !inFence;
      }
      return violations;
    },
  },
  {
    id: 'prose/vocabulary',
    summary: 'no filler words, marketing words or abstract metaphors',
    files: styledFiles,
    check: (file, content) => {
      const violations: Violation[] = [];
      for (const line of linesOf(content)) {
        if (line.inFence) continue;
        const text = withoutInlineCode(line.text).toLowerCase();
        for (const word of blockedWords) {
          if (!new RegExp(`\\b${word}\\b`).test(text)) continue;
          violations.push({
            file,
            line: line.number,
            message: `"${word}" is on the blocked word list, use a plain word`,
          });
        }
        for (const phrase of blockedPhrases) {
          if (!text.includes(phrase)) continue;
          violations.push({
            file,
            line: line.number,
            message: `"${phrase}" is on the blocked phrase list, say it plainly`,
          });
        }
      }
      return violations;
    },
  },
  {
    id: 'prose/retired-terms',
    summary: 'no term the product no longer has',
    files: styledFiles,
    check: (file, content) => {
      const violations: Violation[] = [];
      for (const line of linesOf(content)) {
        if (line.inFence) continue;
        const text = withoutInlineCode(line.text).toLowerCase();
        for (const { pattern, instead } of retiredTerms) {
          const found = pattern.exec(text);
          if (found === null) continue;
          violations.push({
            file,
            line: line.number,
            message: `"${found[0]}" is a term the product no longer has, write ${instead}`,
          });
        }
      }
      return violations;
    },
  },
  {
    id: 'prose/inline-header-list',
    summary: 'no bold label ending in a colon that restates the line',
    files: styledFiles,
    check: (file, content) =>
      linesOf(content)
        .filter(
          (line) =>
            !line.inFence && /^\s*(?:[-*+]\s+)?\*\*[^*]+:\*\*/.test(line.text)
        )
        .map((line) => ({
          file,
          line: line.number,
          message:
            'a bold label ending in a colon restates the line, end the label with a period or write prose',
        })),
  },
  {
    id: 'prose/no-temporal-words',
    summary: 'consumer docs carry no words that date them',
    files: documentationFiles,
    check: (file, content) => {
      const violations: Violation[] = [];
      for (const line of linesOf(content)) {
        if (line.inFence) continue;
        const text = withoutInlineCode(line.text).toLowerCase();
        for (const word of temporalWords) {
          if (!text.includes(word)) continue;
          violations.push({
            file,
            line: line.number,
            message: `"${word}" dates the sentence, docs ship versioned with the code`,
          });
        }
      }
      return violations;
    },
  },
  {
    id: 'brevity/paragraph-length',
    summary: `a paragraph or list item stays under ${maxParagraphLength} characters`,
    files: styledFiles,
    check: (file, content) =>
      linesOf(content)
        .filter((line) => !line.inFence)
        .filter((line) => isProse(line.text) || isListItem(line.text))
        .filter((line) => line.text.length > maxParagraphLength)
        .map((line) => ({
          file,
          line: line.number,
          message: `${line.text.length} characters, split it or turn it into a list`,
        })),
  },
  {
    id: 'brevity/prose-run',
    summary: `no more than ${maxProseRun} paragraphs in a row`,
    files: styledFiles,
    check: (file, content) => {
      const violations: Violation[] = [];
      let run = 0;
      for (const line of linesOf(content)) {
        if (line.inFence) {
          run = 0;
          continue;
        }
        if (line.text.trim() === '') continue;
        if (!isProse(line.text)) {
          run = 0;
          continue;
        }
        run += 1;
        if (run !== maxProseRun + 1) continue;
        violations.push({
          file,
          line: line.number,
          message: `${run} paragraphs in a row, break them up with a list, table, example or diagram`,
        });
      }
      return violations;
    },
  },
  {
    id: 'brevity/section-length',
    summary: `a section stays under ${maxSectionLength} content lines`,
    files: styledFiles,
    check: (file, content) => {
      const violations: Violation[] = [];
      let heading = { text: 'the lead', line: 1 };
      let count = 0;
      const report = () => {
        if (count <= maxSectionLength) return;
        violations.push({
          file,
          line: heading.line,
          message: `${count} content lines under "${heading.text.trim()}", give it subheadings or split the doc`,
        });
      };
      for (const line of linesOf(content)) {
        if (!line.inFence && /^#{1,6}\s/.test(line.text)) {
          report();
          heading = { text: line.text, line: line.number };
          count = 0;
          continue;
        }
        const trimmed = line.text.trimStart();
        if (line.inFence || trimmed === '' || trimmed.startsWith('|')) continue;
        count += 1;
      }
      report();
      return violations;
    },
  },
  {
    id: 'brevity/jsdoc-block-length',
    summary: `a JSDoc block stays under ${maxJsdocBlockLength} lines`,
    files: sourceFiles,
    check: (file, content) =>
      jsdocBlocksOf(content)
        .filter((block) => block.lines.length > maxJsdocBlockLength)
        .map((block) => ({
          file,
          line: block.startLine,
          message: `${block.lines.length} lines, move the reasoning into a contributing/ doc and leave an @see`,
        })),
  },
  {
    id: 'jsdoc/allowed-tags',
    summary: 'JSDoc uses only the agreed tags',
    files: sourceFiles,
    check: (file, content) => {
      const violations: Violation[] = [];
      for (const block of jsdocBlocksOf(content)) {
        for (const [offset, text] of block.lines.entries()) {
          const tag = /^\s*(?:\/\*)?\*?\s*@([a-zA-Z]+)/.exec(text);
          if (!tag?.[1] || allowedJsdocTags.has(tag[1])) continue;
          violations.push({
            file,
            line: block.startLine + offset,
            message: `@${tag[1]} is not allowed, use one of ${[...allowedJsdocTags].join(', ')}`,
          });
        }
      }
      return violations;
    },
  },
  {
    id: 'jsdoc/todo-issue',
    summary: 'every @todo carries its issue URL',
    files: sourceFiles,
    check: (file, content) =>
      content
        .split('\n')
        .map((text, index) => ({ text, number: index + 1 }))
        .filter((line) => /^\s*(\/\/|\/\*|\*)/.test(line.text))
        .filter(
          (line) =>
            /@todo\b/.test(line.text) &&
            !line.text.includes('https://github.com/elek-io/core/issues/')
        )
        .map((line) => ({
          file,
          line: line.number,
          message:
            '@todo needs its issue URL on the same line, otherwise delete it',
        })),
  },
  {
    id: 'links/error-table',
    summary:
      'the documented error types and status codes are the ones Core has',
    files: () => ['docs/error-handling.md'].filter((file) => exists(file)),
    check: (file, content) => {
      const declared = statusCodesOf();
      const documented = new Map<string, string>();
      const violations: Violation[] = [];
      for (const line of linesOf(content)) {
        // | `NotFound` | 404 | Entity doesn't exist |
        const row = /^\|\s*`(\w+)`\s*\|\s*(\d{3})\s*\|/.exec(line.text);
        if (!row?.[1] || !row[2]) continue;
        documented.set(row[1], row[2]);
        const expected = declared.get(row[1]);
        if (expected === undefined) {
          violations.push({
            file,
            line: line.number,
            message: `${row[1]} is not a CoreErrorType, drop the row`,
          });
        } else if (expected !== row[2]) {
          violations.push({
            file,
            line: line.number,
            message: `${row[1]} carries ${expected}, not ${row[2]}`,
          });
        }
      }
      for (const type of declared.keys()) {
        if (!documented.has(type)) {
          violations.push({
            file,
            line: 1,
            message: `${type} is a CoreErrorType with no row in the table`,
          });
        }
      }
      // The sentence above the table counts the rows, so it drifts with them
      const counted = /extending `Error` with (\d+) typed variants/.exec(
        content
      );
      if (counted?.[1] && Number(counted[1]) !== declared.size) {
        violations.push({
          file,
          line: 1,
          message: `the table has ${declared.size} types, the sentence says ${counted[1]}`,
        });
      }
      return violations;
    },
  },
  {
    id: 'links/reason-table',
    summary: 'the documented refusal reasons are the ones Core has',
    files: () =>
      ['docs/error-handling.md', 'docs/git-and-sync.md'].filter((file) =>
        exists(file)
      ),
    check: (file, content) => {
      const declared = errorReasonsOf(readFile('src/schema/serviceSchema.ts'));
      const documented = new Set<string>();
      const violations: Violation[] = [];
      for (const line of linesOf(content)) {
        if (!line.text.trimStart().startsWith('|')) continue;
        // | `uncommitted_changes` | the working tree holds changes ... |,
        // whichever column the reason sits in
        const reasons = line.text.match(/(?<=`)[a-z]+_[a-z_]+(?=`)/g) ?? [];
        for (const reason of reasons) {
          documented.add(reason);
          if (declared.has(reason)) continue;
          violations.push({
            file,
            line: line.number,
            message: `${reason} is not a CoreErrorReason, drop the row`,
          });
        }
      }
      for (const reason of declared) {
        if (documented.has(reason)) continue;
        violations.push({
          file,
          line: 1,
          message: `${reason} is a CoreErrorReason with no row in the table`,
        });
      }
      return violations;
    },
  },
  {
    id: 'links/entry-title-field-types',
    summary:
      'the documented field types that can title an Entry are the ones Core accepts',
    files: () => ['docs/fields.md'].filter((file) => exists(file)),
    check: (file, content) => {
      const sentence = 'Only a one-line field type can title an Entry:';
      const line = linesOf(content).find((candidate) =>
        candidate.text.includes(sentence)
      );
      if (line === undefined) {
        return [
          {
            file,
            line: 1,
            message: `the sentence listing the field types that can title an Entry is gone ("${sentence}")`,
          },
        ];
      }

      const declared = new Set<string>(entryTitleFieldTypeSchema.options);
      // The list ends at the sentence's own period, so what follows it in
      // the paragraph is prose rather than another field type
      const rest = line.text.slice(
        line.text.indexOf(sentence) + sentence.length
      );
      const listed = rest.slice(0, rest.indexOf('.'));
      const documented = new Set(
        [...listed.matchAll(/`(\w+)`/g)].map(([, name]) => name ?? '')
      );
      const violations: Violation[] = [];

      for (const fieldType of documented) {
        if (declared.has(fieldType)) continue;
        violations.push({
          file,
          line: line.number,
          message: `${fieldType} cannot title an Entry, drop it from the sentence`,
        });
      }
      for (const fieldType of declared) {
        if (documented.has(fieldType)) continue;
        violations.push({
          file,
          line: line.number,
          message: `${fieldType} can title an Entry and the sentence leaves it out`,
        });
      }
      return violations;
    },
  },
  {
    id: 'links/release-table',
    summary: 'the documented release changes are the ones Core classifies',
    files: () => ['docs/releases.md'].filter((file) => exists(file)),
    check: (file, content) => {
      const section = 'Every change a diff can carry';
      if (!content.includes(`### ${section}`)) {
        return [
          {
            file,
            line: 1,
            message: `the "${section}" section is gone, and with it the table of every change type`,
          },
        ];
      }

      const declared = changeTypesOf();
      const bumps = changeBumpsOf(declared);
      const documented = new Set<string>();
      const violations: Violation[] = [];
      let inSection = false;

      for (const line of linesOf(content)) {
        if (!line.inFence && /^#{1,6}\s/.test(line.text)) {
          inSection = line.text.includes(section);
          continue;
        }
        if (!inSection || line.inFence) continue;
        // | `fieldChanges` and `componentFieldChanges` | `added` | minor | .. |
        const row = tableRowSchema.safeParse(
          /^\|(?<arrays>[^|]*)\|\s*`(?<changeType>\w+)`\s*\|\s*(?<bump>\w+)\s*\|/.exec(
            line.text
          )?.groups
        );
        if (!row.success) continue;
        const { changeType, bump } = row.data;
        const arrays = [...row.data.arrays.matchAll(/`\w+`/g)].map(([name]) =>
          name.slice(1, -1)
        );
        if (arrays.length === 0) continue;

        // The bumps the arrays of this row are pushed with, or the ones
        // every push of the change type carries where no push names one of
        // them. A change type no array declares has no bump to look for,
        // and the per-array check below reports it where the truth about it
        // is
        const pushedPerArray = arrays
          .map((array) => bumps.byArray.get(`${array}.${changeType}`))
          .filter((set): set is Set<string> => set !== undefined);
        const classified =
          pushedPerArray.length === 0
            ? bumps.byType.get(changeType)
            : new Set(pushedPerArray.flatMap((set) => [...set]));
        if (classified !== undefined) {
          if (classified.size === 0) {
            violations.push({
              file,
              line: line.number,
              message: `ReleaseService pairs no bump with ${changeType}, so either nothing classifies it and the row goes, or its push does not write bump directly after changeType`,
            });
          } else if (classified.size > 1) {
            violations.push({
              file,
              line: line.number,
              message: `ReleaseService classifies ${changeType} as ${[...classified].join(' and ')}, so one row cannot answer for it`,
            });
          } else if (!classified.has(bump)) {
            violations.push({
              file,
              line: line.number,
              message: `${changeType} is classified as ${[...classified][0]}, not ${bump}`,
            });
          }
        }

        for (const array of arrays) {
          const types = declared.get(array);
          if (types === undefined) {
            violations.push({
              file,
              line: line.number,
              message: `${array} is not an array of a release diff, drop it from the row`,
            });
            continue;
          }
          if (!types.includes(changeType)) {
            violations.push({
              file,
              line: line.number,
              message: `${array} never carries ${changeType}, drop it from the row`,
            });
            continue;
          }
          documented.add(`${array}.${changeType}`);
        }
      }

      for (const [array, types] of declared) {
        for (const type of types) {
          if (documented.has(`${array}.${type}`)) continue;
          violations.push({
            file,
            line: 1,
            message: `${array} carries ${type} with no row in the table`,
          });
        }
      }
      return violations;
    },
  },
  {
    id: 'links/log-tail-header',
    summary: 'the documented header of a saved log tail is the one Core writes',
    files: () => ['docs/usage.md'].filter((file) => exists(file)),
    check: (file, content) => {
      // Every line the block shows, which is all of them but the drop a
      // tail that hit the ceiling writes in place of `droppedNone`
      const written = [
        TAIL_FILE_HEADER.title,
        TAIL_FILE_HEADER.window,
        TAIL_FILE_HEADER.droppedNone,
        TAIL_FILE_HEADER.unreadableLines,
        TAIL_FILE_HEADER.unreadableFiles,
      ];
      const lines = linesOf(content);
      const opening = lines.findIndex(
        (line) => line.inFence && line.text === TAIL_FILE_HEADER.title
      );
      if (opening === -1) {
        return [
          {
            file,
            line: 1,
            message: `no block shows the saved log tail Core writes, whose first line is "${TAIL_FILE_HEADER.title}"`,
          },
        ];
      }

      // The comment lines of that block, which end where its records start
      const header: MarkdownLine[] = [];
      for (const line of lines.slice(opening)) {
        if (!line.inFence || !line.text.startsWith('#')) break;
        header.push(line);
      }
      const violations: Violation[] = [];

      for (const template of written) {
        if (header.some((line) => matchesTailFileLine(template, line.text))) {
          continue;
        }
        violations.push({
          file,
          line: header[0]?.number ?? 1,
          message: `the block no longer shows the line Core writes ("${template}")`,
        });
      }
      for (const line of header) {
        if (
          written.some((template) => matchesTailFileLine(template, line.text))
        ) {
          continue;
        }
        violations.push({
          file,
          line: line.number,
          message: `Core writes no header line like this one ("${line.text}")`,
        });
      }
      return violations;
    },
  },
  {
    id: 'layout/service-file',
    summary:
      'a service file opens with its class, exports nothing else and keeps only hoisted declarations below it',
    files: serviceFiles,
    check: (file, content) => {
      const source = ts.createSourceFile(
        file,
        content,
        ts.ScriptTarget.Latest,
        true
      );
      const statements = source.statements.filter(
        (statement) => !ts.isImportDeclaration(statement)
      );
      const classIndex = statements.findIndex(
        (statement) =>
          ts.isClassDeclaration(statement) &&
          hasModifier(statement, ts.SyntaxKind.ExportKeyword)
      );
      const violations: Violation[] = [];
      for (const [index, statement] of statements.entries()) {
        if (index === classIndex) continue;
        const line =
          source.getLineAndCharacterOfPosition(statement.getStart(source))
            .line + 1;
        const name = declaredNameOf(statement, source);
        if (classIndex === -1 || index < classIndex) {
          violations.push({
            file,
            line,
            message: `${name} sits above the class, a service file opens with its class`,
          });
        } else if (hasModifier(statement, ts.SyntaxKind.ExportKeyword)) {
          violations.push({
            file,
            line,
            message: `${name} is exported beside the class, move it to src/util/ or src/schema/`,
          });
        } else if (!isHoisted(statement)) {
          violations.push({
            file,
            line,
            message: `${name} below the class is not hoisted, move it to src/util/ or make it a private static readonly member`,
          });
        }
      }
      return violations;
    },
  },
  {
    id: 'layout/service-schemas',
    summary: 'a service file builds no zod schema, schemas live in src/schema/',
    files: serviceFiles,
    check: (file, content) => {
      const source = ts.createSourceFile(
        file,
        content,
        ts.ScriptTarget.Latest,
        true
      );
      const violations: Violation[] = [];
      // `z.ZodError` in an instanceof check reads a class rather than calling
      // a builder, so only a call on `z` counts
      const visit = (node: ts.Node) => {
        if (
          ts.isCallExpression(node) &&
          ts.isPropertyAccessExpression(node.expression) &&
          ts.isIdentifier(node.expression.expression) &&
          node.expression.expression.text === 'z'
        ) {
          violations.push({
            file,
            line:
              source.getLineAndCharacterOfPosition(node.getStart(source)).line +
              1,
            message: `z.${node.expression.name.text}() builds a schema inside a service, define it in src/schema/ and import it`,
          });
        }
        ts.forEachChild(node, visit);
      };
      visit(source);
      return violations;
    },
  },
  {
    id: 'layout/schema-defaults',
    summary:
      'no schema calls `.default()`, but the CLI options in src/schema/cliSchema.ts',
    files: () =>
      productionSourceFiles().filter(
        (file) => file !== 'src/schema/cliSchema.ts'
      ),
    check: (file, content) => {
      const source = ts.createSourceFile(
        file,
        content,
        ts.ScriptTarget.Latest,
        true
      );
      const violations: Violation[] = [];
      const visit = (node: ts.Node) => {
        if (
          ts.isCallExpression(node) &&
          ts.isPropertyAccessExpression(node.expression) &&
          node.expression.name.text === 'default'
        ) {
          violations.push({
            file,
            line:
              source.getLineAndCharacterOfPosition(node.getStart(source)).line +
              1,
            message:
              '.default() fills a value nobody wrote, require the key or make it .optional() and write the value in the service',
          });
        }
        ts.forEachChild(node, visit);
      };
      visit(source);
      return violations;
    },
  },
  {
    id: 'naming/type-keys',
    summary:
      'no key is named `kind` or ends in `Kind`, see contributing/naming.md',
    files: sourceFiles,
    check: (file, content) => {
      const source = ts.createSourceFile(
        file,
        content,
        ts.ScriptTarget.Latest,
        true
      );
      const violations: Violation[] = [];
      // A declaration only. Reading `node.kind` off a TypeScript AST names
      // no key of Core's own, and TypeScript keeps its names
      const visit = (node: ts.Node) => {
        const declares =
          ts.isPropertyAssignment(node) ||
          ts.isShorthandPropertyAssignment(node) ||
          ts.isPropertySignature(node) ||
          ts.isPropertyDeclaration(node);
        const name = declares ? keyNameOf(node.name) : undefined;
        if (name !== undefined && /^kind$|Kind$/.test(name)) {
          violations.push({
            file,
            line:
              source.getLineAndCharacterOfPosition(node.getStart(source)).line +
              1,
            message: `the key ${name} names which member of a closed set its object is, which reads type or <noun>Type, see contributing/naming.md`,
          });
        }
        ts.forEachChild(node, visit);
      };
      visit(source);
      return violations;
    },
  },
  {
    id: 'jsdoc/documented-export',
    summary: 'every exported function, class and public member carries a block',
    files: productionSourceFiles,
    check: (file, content) =>
      exportedSymbolsOf(file, content)
        .filter((symbol) => !symbol.hasBlock)
        .map((symbol) => ({
          file,
          line: symbol.line,
          message: `${symbol.name} carries no JSDoc block, say what its signature cannot`,
        })),
  },
  {
    id: 'jsdoc/symbol-reference',
    summary: 'a comment naming `Class.member` names one that exists',
    files: sourceFiles,
    check: (file, content) => {
      const members = classMembers();
      const violations: Violation[] = [];
      for (const [index, text] of content.split('\n').entries()) {
        // Only Core's own classes are resolvable, so a reference to anything
        // else is skipped rather than guessed at. A nested `A.b.c` is missed,
        // the reference has to close right after the member.
        if (!/^\s*(\/\/|\/\*|\*)/.test(text)) continue;
        const references = text.matchAll(
          /`([A-Z][A-Za-z0-9_]*)\.([A-Za-z_][A-Za-z0-9_]*)(?:\(\))?`/g
        );
        for (const [, className, member] of references) {
          if (className === undefined || member === undefined) continue;
          const known = members.get(className);
          if (known === undefined || known.has(member)) continue;
          violations.push({
            file,
            line: index + 1,
            message: `${className} has no member "${member}", the reference is stale or names the wrong class`,
          });
        }
      }
      return violations;
    },
  },
];

export interface MermaidBlock {
  file: string;
  line: number;
  code: string;
}

/**
 * Collects every mermaid diagram in the repository's markdown, so the test can
 * hand each to mermaid's own parser. Parsing is async, which is why this rule
 * lives in the test rather than in the list above.
 */
export function mermaidBlocks(): MermaidBlock[] {
  const blocks: MermaidBlock[] = [];
  for (const file of allMarkdownFiles()) {
    const lines = readFile(file).split('\n');
    let start: number | null = null;
    for (const [index, text] of lines.entries()) {
      const trimmed = text.trimStart();
      if (start === null) {
        if (trimmed === '```mermaid') start = index + 1;
        continue;
      }
      if (!trimmed.startsWith('```')) continue;
      blocks.push({
        file,
        line: start,
        code: lines.slice(start, index).join('\n'),
      });
      start = null;
    }
  }
  return blocks;
}

/** Runs one rule over every file it applies to. */
export function violationsOf(rule: Rule): Violation[] {
  return rule.files().flatMap((file) => rule.check(file, readFile(file)));
}

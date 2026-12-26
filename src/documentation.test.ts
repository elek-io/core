// @vitest-environment jsdom
import Path from 'node:path';
import Fs from 'fs-extra';
import mermaid from 'mermaid';
import { describe, expect, it } from 'vitest';
import z from 'zod';
import {
  anchorOf,
  errorReasonsOf,
  exists,
  mermaidBlocks,
  readFile,
  repositoryRoot,
  rules,
  rulesDoc,
  violationsOf,
  type Violation,
} from './test/documentation.js';
import { TAIL_FILE_HEADER } from './util/log.js';

/**
 * Guards the documentation rules that a machine can check.
 *
 * Every rule lives in src/test/documentation.ts. Files written before a rule
 * existed are exempted in documentation-baseline.json, which may only shrink,
 * see contributing/documentation.md.
 */
const baselinePath = Path.join(
  repositoryRoot,
  'src/documentation-baseline.json'
);

const baselineSchema = z.record(z.string(), z.array(z.string()));

function readBaseline(): Record<string, string[]> {
  if (!Fs.pathExistsSync(baselinePath)) return {};
  return baselineSchema.parse(
    JSON.parse(Fs.readFileSync(baselinePath, 'utf8'))
  );
}

function format(violations: Violation[]): string {
  return violations
    .map(
      (violation) =>
        `  ${violation.file}:${violation.line} ${violation.message}`
    )
    .join('\n');
}

const baseline = readBaseline();

// Diagrams are a recommended form, so a broken one has to fail rather than ship.
mermaid.initialize({ logLevel: 'fatal' });

describe('documentation', () => {
  for (const rule of rules) {
    it(`${rule.id}: ${rule.summary}`, () => {
      const exempt = new Set(baseline[rule.id] ?? []);
      const violations = violationsOf(rule).filter(
        (violation) => !exempt.has(violation.file)
      );

      expect(
        violations,
        `${violations.length} violation(s) of ${rule.id}:\n${format(violations)}\n\nSee ${rulesDoc}.`
      ).toStrictEqual([]);
    });
  }

  it('naming/type-keys: reads a key however it is written', () => {
    const rule = rules.find(({ id }) => id === 'naming/type-keys');
    const source = [
      'const plain = { kind: 1 };',
      "const single = { 'kind': 2 };",
      'const double = { "kind": 3 };',
      "const computed = { ['kind']: 4 };",
      "interface Signed { 'targetKind': string }",
      'const fine = { destinationType: 5, type: 6 };',
      // A computed name built from anything but a literal cannot be read
      // without running the file, so no rule judges it
      'const variable = { [key]: 7 };',
      // TypeScript keeps its own names, and reading one declares no key
      'const read = node.kind;',
    ].join('\n');

    const violations = rule?.check('fixture.ts', source) ?? [];

    expect(violations.map(({ line }) => line)).toEqual([1, 2, 3, 4, 5]);
  });

  it('diagrams/mermaid: every diagram parses', async () => {
    const broken: string[] = [];
    for (const block of mermaidBlocks()) {
      try {
        await mermaid.parse(block.code);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        broken.push(`  ${block.file}:${block.line} ${message.split('\n')[0]}`);
      }
    }

    expect(
      broken,
      `${broken.length} diagram(s) do not parse:\n${broken.join('\n')}\n\nSee ${rulesDoc}.`
    ).toStrictEqual([]);
  });

  it('anchors match the ones GitHub generates', () => {
    // Ground truth from GitHub's own markdown API, not inferred. It keeps `-`
    // and `_`, so an underscore survives and a `--` flag after a space yields
    // three hyphens.
    const cases = [
      [
        'Decided: `min_scale = 1`, and the runtime choice survives it',
        'decided-min_scale--1-and-the-runtime-choice-survives-it',
      ],
      [
        'The fix is `--no-optional`, and the setting that reads like the fix does nothing',
        'the-fix-is---no-optional-and-the-setting-that-reads-like-the-fix-does-nothing',
      ],
    ] as const;

    for (const [heading, expected] of cases) {
      expect(anchorOf(heading), `anchor for "${heading}"`).toEqual(expected);
    }
  });

  describe('prose/retired-terms', () => {
    const doc = 'docs/concepts.md';
    const page = readFile(doc);
    const sentence = 'Whether it holds one Entry rather than a list.';

    /** What the rule reports for a page, which is the real one with one defect. */
    const messagesOf = (content: string) =>
      rules
        .filter((rule) => rule.id === 'prose/retired-terms')
        .flatMap((rule) => rule.check(doc, content))
        .map((violation) => violation.message);

    it('reports a term the product no longer has', () => {
      const messages = messagesOf(
        page.replace(sentence, 'Whether it is a Single Entry Collection.')
      );

      expect(messages).toStrictEqual([
        '"single entry" is a term the product no longer has, write "Collection that holds one Entry"',
      ]);
    });
  });

  describe('links/reason-table', () => {
    const doc = 'docs/error-handling.md';
    const table = readFile(doc);
    const conflictRow =
      "| `textual_conflict` | a rebase stopped on a conflict between the local changes and the remote's |";

    /** What the rule reports for a doc, which is the real one with one defect. */
    const messagesOf = (content: string) =>
      rules
        .filter((rule) => rule.id === 'links/reason-table')
        .flatMap((rule) => rule.check(doc, content))
        .map((violation) => violation.message);

    it('reports a reason the type does not hold', () => {
      const messages = messagesOf(
        table.replace('`textual_conflict`', '`textual_conflicts`')
      );

      expect(messages).toContain(
        'textual_conflicts is not a CoreErrorReason, drop the row'
      );
    });

    it('reports a reason whose row is gone', () => {
      const messages = messagesOf(table.replace(conflictRow, ''));

      expect(messages).toStrictEqual([
        'textual_conflict is a CoreErrorReason with no row in the table',
      ]);
    });

    it('reports a reason the doc only names in prose', () => {
      const messages = messagesOf(
        table.replace(
          conflictRow,
          'A rebase that stopped on a conflict names `textual_conflict`.'
        )
      );

      expect(messages).toStrictEqual([
        'textual_conflict is a CoreErrorReason with no row in the table',
      ]);
    });

    it('takes the reason from whichever column it sits in', () => {
      const messages = messagesOf(
        table.replace(
          conflictRow,
          '| a rebase stopped on a conflict | `textual_conflict` |'
        )
      );

      expect(messages).toStrictEqual([]);
    });

    it('reports the declaration being renamed away', () => {
      expect(() =>
        errorReasonsOf(
          "export const coreErrorCauseSchema = z.enum([\n  'textual_conflict',\n]);"
        )
      ).toThrow('CoreErrorReason is not declared as expected');
    });
  });

  describe('links/entry-title-field-types', () => {
    const doc = 'docs/fields.md';
    const page = readFile(doc);
    const opening = 'Only a one-line field type can title an Entry:';
    const listed = '`telephone`, `slug`, `select`.';

    /** What the rule reports for a page, which is the real one with one defect. */
    const messagesOf = (content: string) =>
      rules
        .filter((rule) => rule.id === 'links/entry-title-field-types')
        .flatMap((rule) => rule.check(doc, content))
        .map((violation) => violation.message);

    it('reports a field type that cannot title an Entry', () => {
      const messages = messagesOf(
        page.replace(listed, '`telephone`, `slug`, `select`, `textarea`.')
      );

      expect(messages).toStrictEqual([
        'textarea cannot title an Entry, drop it from the sentence',
      ]);
    });

    it('reports a field type the sentence leaves out', () => {
      const messages = messagesOf(page.replace(listed, '`telephone`, `slug`.'));

      expect(messages).toStrictEqual([
        'select can title an Entry and the sentence leaves it out',
      ]);
    });

    it('reports the sentence being reworded away', () => {
      const messages = messagesOf(
        page.replace(opening, 'One of these field types can title an Entry:')
      );

      expect(messages).toStrictEqual([
        `the sentence listing the field types that can title an Entry is gone ("${opening}")`,
      ]);
    });

    it('reads no field type out of the prose after the list', () => {
      const messages = messagesOf(
        page.replace(
          'No other field type can, `textarea` included.',
          'No other field type can, `textarea` and `markdown` included.'
        )
      );

      expect(messages).toStrictEqual([]);
    });
  });

  describe('links/log-tail-header', () => {
    const doc = 'docs/usage.md';
    const page = readFile(doc);
    const dropped = '# Core dropped no record of that window.';
    const covers =
      '# Covers 2026-08-20T14:02:11.000Z to 2026-08-21T14:02:11.000Z.';

    /** What the rule reports for a page, which is the real one with one defect. */
    const messagesOf = (content: string) =>
      rules
        .filter((rule) => rule.id === 'links/log-tail-header')
        .flatMap((rule) => rule.check(doc, content))
        .map((violation) => violation.message);

    it('reports a header line the docs reworded', () => {
      const messages = messagesOf(page.replace(dropped, '# Nothing was cut.'));

      expect(messages).toStrictEqual([
        `the block no longer shows the line Core writes ("${TAIL_FILE_HEADER.droppedNone}")`,
        'Core writes no header line like this one ("# Nothing was cut.")',
      ]);
    });

    it('reports a header line Core writes none like', () => {
      const messages = messagesOf(
        page.replace(dropped, `${dropped}\n# Core read it all.`)
      );

      expect(messages).toStrictEqual([
        'Core writes no header line like this one ("# Core read it all.")',
      ]);
    });

    it('reads whatever values the example fills in', () => {
      const messages = messagesOf(
        page
          .replace(covers, '# Covers one moment to another.')
          .replace(
            '# Core could not read 0 lines of the log files it read for that window.',
            '# Core could not read 12 lines of the log files it read for that window.'
          )
      );

      expect(messages).toStrictEqual([]);
    });

    it('reports the block being taken out', () => {
      const messages = messagesOf(
        page.replace(`${TAIL_FILE_HEADER.title}\n`, '')
      );

      expect(messages).toStrictEqual([
        `no block shows the saved log tail Core writes, whose first line is "${TAIL_FILE_HEADER.title}"`,
      ]);
    });
  });

  describe('links/release-table', () => {
    const table = readFile('docs/releases.md');
    const entryRow = '| `entryChanges` | `modified` | patch |';

    /** What the rule reports for a table, which is the real one with one defect. */
    const messagesOf = (content: string) =>
      rules
        .filter((rule) => rule.id === 'links/release-table')
        .flatMap((rule) => rule.check('docs/releases.md', content))
        .map((violation) => violation.message);

    it('reports a bump the classifier does not give', () => {
      const messages = messagesOf(
        table.replace(entryRow, '| `entryChanges` | `modified` | minor |')
      );

      expect(messages).toContain('modified is classified as patch, not minor');
    });

    it('reports a change type no row documents', () => {
      const messages = messagesOf(
        table.replaceAll(/^.*`ofComponentsChanged`.*$/gm, '')
      );

      expect(messages).toContain(
        'fieldChanges carries ofComponentsChanged with no row in the table'
      );
      expect(messages).toContain(
        'componentFieldChanges carries ofComponentsChanged with no row in the table'
      );
    });

    it('reports an array a release diff does not hold', () => {
      const messages = messagesOf(
        table.replace(entryRow, '| `entryChange` | `modified` | patch |')
      );

      expect(messages).toContain(
        'entryChange is not an array of a release diff, drop it from the row'
      );
    });

    it('reports an array that never carries the change type', () => {
      const messages = messagesOf(
        table.replace(entryRow, '| `assetChanges` | `modified` | patch |')
      );

      expect(messages).toContain(
        'assetChanges never carries modified, drop it from the row'
      );
    });

    it('reports the section being renamed away', () => {
      const messages = messagesOf(
        table.replace(
          '### Every change a diff can carry',
          '### Every change a release diff can carry'
        )
      );

      expect(messages).toStrictEqual([
        'the "Every change a diff can carry" section is gone, and with it the table of every change type',
      ]);
    });
  });

  describe('prose/fence-language', () => {
    const rule = rules.find(
      (candidate) => candidate.id === 'prose/fence-language'
    );

    /** The set the message offers, as a reader of the failure reads it. */
    const allowed =
      'typescript, tsx, javascript, astro, html, bash, json, jsonc, yaml, http, diff, markdown, mermaid, text';

    /** What the rule reports for a doc somebody just wrote a block into. */
    const messagesOf = (content: string) =>
      (rule?.check('docs/usage.md', content) ?? []).map(
        (violation) => violation.message
      );

    it('reads the docs, the README and the contributing docs', () => {
      const files = rule?.files() ?? [];

      expect(files).toContain('docs/usage.md');
      expect(files).toContain('README.md');
      expect(files).toContain('contributing/documentation.md');
    });

    it('reports a block that names no language', () => {
      const messages = messagesOf('```\njust text\n```\n');

      expect(messages).toStrictEqual([
        `fence names no language, use one of ${allowed}`,
      ]);
    });

    it('reports one indented inside a list item', () => {
      const messages = messagesOf('- a step:\n\n  ```\n  just text\n  ```\n');

      expect(messages).toStrictEqual([
        `fence names no language, use one of ${allowed}`,
      ]);
    });

    it('reports a language neither GitHub nor the site colors', () => {
      const messages = messagesOf('```nosuchlang\na line of it\n```\n');

      expect(messages).toStrictEqual([
        `fence language "nosuchlang" is not allowed, use one of ${allowed}`,
      ]);
    });

    it('takes the languages a block that names a file needs', () => {
      const messages = messagesOf(
        [
          '```yaml',
          '# .github/workflows/deploy.yml',
          'name: Deploy website',
          '```',
          '',
          '```jsonc',
          '// package.json',
          '{ "name": "site" }',
          '```',
          '',
          '```http',
          'GET /content/v1/projects',
          '```',
          '',
          '```html',
          '<p>Pay the rent</p>',
          '```',
          '',
        ].join('\n')
      );

      expect(messages).toStrictEqual([]);
    });
  });

  it('baseline holds no stale entries', () => {
    const stale: string[] = [];
    for (const [id, files] of Object.entries(baseline)) {
      const rule = rules.find((candidate) => candidate.id === id);
      if (!rule) {
        stale.push(`  ${id} is not a rule any more, drop it`);
        continue;
      }
      const offending = new Set(
        violationsOf(rule).map((violation) => violation.file)
      );
      for (const file of files) {
        if (offending.has(file)) continue;
        const reason = exists(file) ? 'passes now' : 'no longer exists';
        stale.push(`  ${id}: ${file} ${reason}, drop it`);
      }
    }

    expect(
      stale,
      `The baseline may only shrink:\n${stale.join('\n')}\n\nSee ${rulesDoc}.`
    ).toStrictEqual([]);
  });
});

import { describe, expect, it } from 'vitest';
import { ZodError } from 'zod';
import core from '../test/setup.js';
import { CoreError } from '../util/shared.js';

/**
 * A create or an update has to read the Project before it can build its full
 * schema, so it pre-parses the ids it is scoped by first. That pre-parse
 * holds the ids alone, so a refusal from it named the id and stopped, leaving
 * every other problem of the props unsaid. The whole props schema refuses
 * instead, which names them together.
 *
 * @see ../../contributing/error-handling-internals.md
 */
const callsScopedByIds: [
  name: string,
  call: (props: never) => Promise<unknown>,
  seed: Record<string, unknown>,
][] = [
  ['collections.create', core.collections.create.bind(core.collections), {}],
  ['collections.update', core.collections.update.bind(core.collections), {}],
  ['components.create', core.components.create.bind(core.components), {}],
  ['components.update', core.components.update.bind(core.components), {}],
  ['entries.create', core.entries.create.bind(core.entries), {}],
  ['entries.update', core.entries.update.bind(core.entries), {}],
  // The seed is only what the schema needs to pick a member of its union,
  // never valid props, as `strictProps.test.ts` seeds one
  [
    'destinations.create',
    core.destinations.create.bind(core.destinations),
    { destinationType: 'website' },
  ],
  ['destinations.update', core.destinations.update.bind(core.destinations), {}],
  ['destinations.delete', core.destinations.delete.bind(core.destinations), {}],
  [
    'destinations.keepVersion',
    core.destinations.keepVersion.bind(core.destinations),
    {},
  ],
  [
    'destinations.switchVersion',
    core.destinations.switchVersion.bind(core.destinations),
    {},
  ],
  [
    'destinations.createCollection',
    core.destinations.createCollection.bind(core.destinations),
    {},
  ],
  [
    'destinations.createFieldDefinition',
    core.destinations.createFieldDefinition.bind(core.destinations),
    {},
  ],
];

/** Every problem the refusal names, as `path (code)`, with its keys */
function refusalOf(error: unknown) {
  expect(error).toBeInstanceOf(CoreError);
  expect(error instanceof CoreError && error.type).toEqual('BadRequest');
  const cause = error instanceof CoreError ? error.cause : null;
  expect(cause).toBeInstanceOf(ZodError);
  const issues = cause instanceof ZodError ? cause.issues : [];

  return {
    problems: issues.map(
      (issue) => `${issue.path.join('.') || '<root>'} (${issue.code})`
    ),
    keys: issues.flatMap((issue) =>
      issue.code === 'unrecognized_keys' ? issue.keys : []
    ),
  };
}

describe('a call that pre-parses the ids it is scoped by', function () {
  it.each(callsScopedByIds)(
    '%s names a projectId that is no id beside a key it does not know',
    async function (name, call, seed) {
      // The props TypeScript refuses at a real call site, which is why the
      // table above erases each call's props type
      const props: unknown = {
        ...seed,
        projectId: 'not-a-uuid',
        misspelledKey: true,
      };

      const refusal = refusalOf(
        await call(props as never).then(
          () => null,
          (caught: unknown) => caught
        )
      );

      expect(refusal.problems, name).toContain('projectId (invalid_format)');
      expect(refusal.problems, name).toContain('<root> (unrecognized_keys)');
      expect(refusal.keys, name).toContain('misspelledKey');
    }
  );
});

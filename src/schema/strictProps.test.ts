import { describe, expect, it } from 'vitest';
import * as schemas from './index.js';

/**
 * The props of a public call are a closed set wherever a schema holds them:
 * a key the call does not name is refused rather than dropped, so a
 * misspelled one fails instead of making Core do something else than the
 * caller asked.
 *
 * Every schema below is parsed with one key nobody declared, and has to
 * answer Zod's `unrecognized_keys` naming it. The seed beside a name is
 * only what the schema needs to pick a member of a union, never valid
 * props: an unknown key is reported beside whatever else is wrong.
 */
const propsOfACall: Record<string, Record<string, unknown>> = {
  assetHistorySchema: {},
  countAssetsSchema: {},
  createAssetSchema: {},
  deleteAssetSchema: {},
  listAssetsSchema: {},
  readAssetSchema: {},
  saveAssetSchema: {},
  updateAssetSchema: {},

  collectionHistorySchema: {},
  countCollectionsSchema: {},
  createCollectionSchema: {},
  deleteCollectionSchema: {},
  listCollectionsSchema: {},
  readBySlugCollectionSchema: {},
  readCollectionSchema: {},
  resolveCollectionIdSchema: {},
  updateCollectionSchema: {},

  componentHistorySchema: {},
  countComponentsSchema: {},
  createComponentSchema: {},
  deleteComponentSchema: {},
  listComponentsSchema: {},
  readBySlugComponentSchema: {},
  readComponentSchema: {},
  resolveComponentIdSchema: {},
  updateComponentSchema: {},

  countEntriesSchema: {},
  createEntrySchema: {},
  deleteEntrySchema: {},
  entryHistorySchema: {},
  listEntriesSchema: {},
  readEntrySchema: {},
  updateEntrySchema: {},

  cloneProjectSchema: {},
  createProjectSchema: {},
  currentBranchProjectSchema: {},
  deleteProjectSchema: {},
  getChangesProjectSchema: {},
  getRemoteOriginUrlProjectSchema: {},
  listBranchesProjectSchema: {},
  listProjectsSchema: {},
  projectHistorySchema: {},
  provisionProjectSchema: {},
  readProjectSchema: {},
  setRemoteOriginUrlProjectSchema: {},
  switchBranchProjectSchema: {},
  synchronizeProjectSchema: {},
  updateProjectSchema: {},
  upgradeProjectSchema: {},

  contractFromProjectSchema: {},
  countContractsSchema: {},
  listContractsSchema: {},
  projectFromContractSchema: {},
  readContractSchema: {},
  readContractVersionSchema: {},
  readThemeContractSchema: {},
  themeVersionsSchema: {},
  updateContractSchema: { origin: { type: 'git' } },

  checkAllDestinationSchema: {},
  checkDestinationSchema: {},
  checkMappingSchema: {},
  countDestinationsSchema: {},
  createContractFieldSchema: {},
  createdCollectionsSchema: {},
  createDestinationSchema: { destinationType: 'website' },
  createFromContractSchema: {},
  deleteDestinationSchema: {},
  destinationHistorySchema: {},
  destinationValuesSchema: {},
  keepDestinationVersionSchema: {},
  listDestinationsSchema: {},
  newerDestinationVersionsSchema: {},
  readDestinationSchema: {},
  switchDestinationVersionSchema: {},
  updateDestinationSchema: {},

  createPreviewReleaseSchema: {},
  createReleaseSchema: {},
  listReleasesSchema: {},
  prepareReleaseSchema: {},
  releaseChangesSchema: {},

  countGitTagsSchema: {},
  createGitTagSchema: {},
  deleteGitTagSchema: {},
  listGitTagsSchema: {},
  readGitTagSchema: {},

  createReportSchema: { type: 'bug' },
  signInSchema: {},
  signUpSchema: {},

  logSchema: {},

  setUserSchema: { userType: 'local' },

  apiClientSchema: {},
  paginationSchema: {},
};

/**
 * A schema whose name reads like a call's props and is not one, each with
 * what it parses instead. A file and a response are not a call: a file an
 * older Core wrote carries keys this one does not know, and a response is
 * read rather than sent. Neither is a shape no call takes at all.
 */
const notPropsOfACall: Record<string, string> = {
  createBugReportSchema: 'a member of createReportSchema, strict itself',
  createFeedbackReportSchema: 'a member of createReportSchema, strict itself',
  createReportBaseSchema: 'the shape both members and the request body share',
  migrateAssetSchema: 'an Asset file an older Core wrote',
  migrateCollectionSchema: 'a Collection file an older Core wrote',
  migrateComponentSchema: 'a Component file an older Core wrote',
  migrateContractSchema: 'a Contract file an older Core wrote',
  migrateDestinationSchema: 'a Destination file an older Core wrote',
  migrateEntrySchema: 'an Entry file an older Core wrote',
  migrateProjectSchema: 'a Project file an older Core wrote',
  searchProjectSchema:
    'the props of a full-text search, which no call has behind it yet',
  signInResponseSchema: 'what elek.io Cloud answers a sign in with',
  signUpOutcomeSchema: 'one value of what Core answers a sign up with',
  signUpResponseSchema: 'what elek.io Cloud answers a sign up with',
  signUpResultSchema: 'what Core answers a sign up with',
};

/** The names this file judges, which is every schema named after a call */
const namedAfterACall =
  /^(check|count|create|delete|keep|list|migrate|prepare|provision|read|resolve|save|search|set|sign|switch|synchronize|update|upgrade)[A-Z][A-Za-z]*Schema$/;

/** The schema this file reached by name, which the index may have renamed */
function schemaNamed(name: string): schemas.z.ZodType {
  const schema: unknown = Reflect.get(schemas, name);
  if (!(schema instanceof schemas.z.ZodType)) {
    throw new Error(`${name} is no schema of the index`);
  }
  return schema;
}

/**
 * Every shape a props schema holds, which is one per member where it is a
 * union of them and one where it is an object
 */
function shapesOf(schema: unknown): Record<string, unknown>[] {
  if (schema instanceof schemas.z.ZodObject) {
    return [schema.shape];
  }
  if (schema instanceof schemas.z.ZodUnion) {
    return schema.options.flatMap((option) => shapesOf(option));
  }
  if (schema instanceof schemas.z.ZodOptional) {
    return shapesOf(schema.unwrap());
  }
  return [];
}

/** What the schema refused `data` for, or a failure when it took it */
function issuesOf(schema: schemas.z.ZodType, data: unknown) {
  const parsed = schema.safeParse(data);
  if (parsed.success) {
    throw new Error('the schema took a key nobody declared');
  }
  return parsed.error.issues;
}

describe('a props schema of a public call', function () {
  it.each(Object.entries(propsOfACall))(
    '%s refuses a key it does not know, and names it',
    function (name, seed) {
      const issues = issuesOf(schemaNamed(name), {
        ...seed,
        misspelledKey: true,
      });

      expect(issues, name).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            code: 'unrecognized_keys',
            keys: ['misspelledKey'],
          }),
        ])
      );
    }
  );

  it('names every unknown key of one call in one refusal', function () {
    const issues = issuesOf(schemas.readEntrySchema, {
      id: crypto.randomUUID(),
      projectId: crypto.randomUUID(),
      collectionId: crypto.randomUUID(),
      misspelledKey: true,
      anotherOne: 1,
    });

    expect(issues).toEqual([
      expect.objectContaining({
        code: 'unrecognized_keys',
        keys: ['misspelledKey', 'anotherOne'],
      }),
    ]);
  });

  it('names an unknown key beside everything else that is wrong', function () {
    const issues = issuesOf(schemas.readEntrySchema, {
      id: 'not-a-uuid',
      projectId: crypto.randomUUID(),
      collectionId: crypto.randomUUID(),
      misspelledKey: true,
    });

    expect(issues.map((issue) => issue.code).toSorted()).toEqual([
      'invalid_format',
      'unrecognized_keys',
    ]);
  });

  it('names an unknown key inside a nested object only props use', function () {
    const issues = issuesOf(schemas.switchBranchProjectSchema, {
      id: crypto.randomUUID(),
      branch: 'draft',
      options: { creat: true },
    });

    expect(issues).toEqual([
      expect.objectContaining({
        code: 'unrecognized_keys',
        keys: ['creat'],
        path: ['options'],
      }),
    ]);
  });

  it.each(Object.keys(propsOfACall))(
    '%s names none of the keys only a file holds',
    function (name) {
      // What the docs and the changeset tell a caller: a whole object it
      // read carries these, and no call takes them
      const shapes = shapesOf(schemaNamed(name));

      expect(shapes.length, `${name} has a shape to read`).toBeGreaterThan(0);
      for (const shape of shapes) {
        expect(Object.keys(shape)).not.toContain('objectType');
        expect(Object.keys(shape)).not.toContain('coreVersion');
        expect(Object.keys(shape)).not.toContain('created');
        expect(Object.keys(shape)).not.toContain('updated');
      }
    }
  );

  it('judges a name that is exported, so a renamed schema says so', function () {
    const gone = [
      ...Object.keys(propsOfACall),
      ...Object.keys(notPropsOfACall),
    ].filter((name) => Reflect.get(schemas, name) === undefined);

    expect(gone).toEqual([]);
  });

  it('is judged here or named as something other than a call', function () {
    const unjudged = Object.keys(schemas).filter((name) => {
      return (
        namedAfterACall.test(name) &&
        propsOfACall[name] === undefined &&
        notPropsOfACall[name] === undefined
      );
    });

    expect(unjudged).toEqual([]);
  });
});

describe('a schema that reads a file rather than a call', function () {
  it.each([
    ['projectSchema'],
    ['assetSchema'],
    ['collectionSchema'],
    ['componentSchema'],
    ['entrySchema'],
  ])('%s carries the three keys no call takes', function (name) {
    const [shape] = shapesOf(schemaNamed(name));

    expect(Object.keys(shape ?? {})).toEqual(
      expect.arrayContaining(['objectType', 'created', 'updated'])
    );
  });

  it('carries the Core version in project.json alone', function () {
    for (const name of [
      'projectSchema',
      'assetSchema',
      'collectionSchema',
      'componentSchema',
      'entrySchema',
      'contractFileSchema',
      'destinationFileSchema',
    ]) {
      const [shape] = shapesOf(schemaNamed(name));
      const carries = Object.keys(shape ?? {}).includes('coreVersion');

      expect(carries, `${name} carries coreVersion`).toBe(
        name === 'projectSchema'
      );
    }
  });

  it('takes a key an older Core wrote, so a Project stays upgradable', function () {
    const parsed = schemas.migrateEntrySchema.safeParse({
      id: crypto.randomUUID(),
      whateverThatCoreWrote: true,
    });

    expect(parsed.success).toBe(true);
  });

  it('drops a key `user.json` does not name rather than refusing it', function () {
    const parsed = schemas.userFileSchema.safeParse({
      userType: 'local',
      id: null,
      name: 'John Doe',
      email: 'john.doe@test.com',
      language: 'en',
      localApi: { isEnabled: false, port: 31310 },
      whateverAnotherCoreWrote: true,
    });

    expect(parsed.success).toBe(true);
    expect(parsed.data).not.toHaveProperty('whateverAnotherCoreWrote');
  });
});

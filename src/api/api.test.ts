import { testClient } from 'hono/testing';
import { scalarBundleRoute } from './lib/reference.js';
import { createTestApi } from './lib/util.js';
import router from './routes/index.js';
import type {
  Asset,
  Collection,
  Component,
  Entry,
  Project,
} from '../index.node.js';
import Fs from 'fs-extra';
import Os from 'node:os';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  createProject,
  createAsset,
  createCollection,
  createComponent,
  createEntry,
} from '../test/util.js';
import core from '../test/setup.js';
import { freePort } from '../test/worker.js';

const externalAddress = externalIpv4();

/** The parts of the served OpenAPI document the tests below assert on */
interface OpenApiDocument {
  openapi: string;
  info: { title: string; version: string };
  paths: Record<string, unknown>;
  components?: { schemas?: Record<string, unknown> };
  servers?: {
    url: string;
    variables?: Record<string, { default: unknown }>;
  }[];
}

const app = createTestApi(
  router,
  core.logger,
  core.projects,
  core.collections,
  core.components,
  core.entries,
  core.assets
);
const client = testClient(app);

describe('API', function () {
  /**
   * Obtained rather than derived, so another run's API cannot hold it, and
   * taken immediately before the start rather than in the fixture setup, so
   * nothing can take it while the fixtures are being created
   */
  let apiPort: number;
  let project: Project & { destroy: () => Promise<void> };
  let asset: Asset;
  let collection: Collection;
  let component: Component;
  let entry: Entry;

  beforeAll(async function () {
    project = await createProject();
    asset = await createAsset(project.id);
    collection = await createCollection(project.id);
    component = await createComponent(project.id);
    entry = await createEntry(project.id, collection.id, asset.id);
  });

  afterAll(async function () {
    await project.destroy();
  });

  it('should be able to start the API and verify it is running', async function () {
    const isRunningBefore = core.api.isRunning();
    apiPort = await freePort();
    await core.api.start(apiPort);

    const isRunningAfter = core.api.isRunning();

    expect(isRunningBefore).toEqual(false);
    expect(isRunningAfter).toEqual(true);
  });

  it('answers on loopback', async function () {
    const response = await fetch(
      `http://127.0.0.1:${apiPort}/content/v1/projects/count`
    );

    expect(response.status).toEqual(200);
  });

  it.skipIf(externalAddress === null)(
    'does not answer on any other address of this machine',
    async function () {
      // Without a hostname node listens on every interface, so a read API
      // over every local Project is on the network while the log line and
      // docs/local-api.md both say localhost
      await expect(
        fetch(
          `http://${externalAddress}:${apiPort}/content/v1/projects/count`,
          {
            signal: AbortSignal.timeout(5000),
          }
        )
      ).rejects.toThrow();
    }
  );

  it('serves the OpenAPI document', async function () {
    // Only a real server reaches `.doc()`, the in-process client below is
    // typed off the routes and never requests this path
    const response = await fetch(`http://127.0.0.1:${apiPort}/openapi.json`);

    expect(response.status).toEqual(200);
    expect(response.headers.get('content-type')).toContain('application/json');

    const document = (await response.json()) as OpenApiDocument;

    expect(document.openapi).toEqual('3.0.0');
    expect(document.info.title).toEqual('elek.io local API');
    expect(document.info.version).toBeDefined();
    expect(Object.keys(document.paths).length).toBeGreaterThan(0);
  });

  it('documents every route the reference UI lists', async function () {
    const response = await fetch(`http://127.0.0.1:${apiPort}/openapi.json`);
    const document = (await response.json()) as OpenApiDocument;

    // The paths docs/local-api.md promises, in the OpenAPI `{param}` form
    const documented = [
      '/content/v1/projects',
      '/content/v1/projects/count',
      '/content/v1/projects/{projectId}',
      '/content/v1/projects/{projectId}/collections',
      '/content/v1/projects/{projectId}/collections/count',
      '/content/v1/projects/{projectId}/collections/{collectionIdOrSlug}',
      '/content/v1/projects/{projectId}/components',
      '/content/v1/projects/{projectId}/components/count',
      '/content/v1/projects/{projectId}/components/{componentIdOrSlug}',
      '/content/v1/projects/{projectId}/collections/{collectionIdOrSlug}/entries',
      '/content/v1/projects/{projectId}/collections/{collectionIdOrSlug}/entries/count',
      '/content/v1/projects/{projectId}/collections/{collectionIdOrSlug}/entries/{entryId}',
      '/content/v1/projects/{projectId}/assets',
      '/content/v1/projects/{projectId}/assets/count',
      '/content/v1/projects/{projectId}/assets/{assetId}',
    ];

    expect(Object.keys(document.paths).toSorted()).toEqual(
      documented.toSorted()
    );
  });

  it('names the option limiting a Collection to one Entry as holdsOneEntry', async function () {
    const response = await fetch(`http://127.0.0.1:${apiPort}/openapi.json`);
    const document = await response.text();

    expect(document).toContain('holdsOneEntry');
    expect(document).not.toContain('isSingleEntry');
  });

  it('resolves every $ref in the OpenAPI document', async function () {
    // A recursive schema without a component name makes the generator
    // inline itself until the stack runs out, so the whole document fails
    const response = await fetch(`http://127.0.0.1:${apiPort}/openapi.json`);
    const document = (await response.json()) as OpenApiDocument;
    const components = Object.keys(document.components?.schemas ?? {});

    expect(components).toContain('MdAstBlockNode');
    expect(components).toContain('MdAstPhrasingNode');

    const dangling = refsIn(document).filter(
      (ref) => components.includes(ref) === false
    );
    expect(dangling).toEqual([]);
  });

  it('serves the reference UI pointing at the OpenAPI document', async function () {
    const response = await fetch(`http://127.0.0.1:${apiPort}/`);

    expect(response.status).toEqual(200);
    expect(response.headers.get('content-type')).toContain('text/html');

    const html = await response.text();
    expect(html).toContain('/openapi.json');
  });

  it('serves a reference page that names no host of its own', async function () {
    // Every address on the page is root absolute, so a browser asks the host
    // it came from and no other. Scalar's default page pulls its bundle from
    // jsDelivr instead
    const response = await fetch(`http://127.0.0.1:${apiPort}/`);
    const html = await response.text();

    expect(html.match(/https?:\/\/[^\s"'<>]+/g)).toEqual(null);
    expect(html).toContain(`src="${scalarBundleRoute}"`);
  });

  it('switches off what the reference would load from or send to Scalar', async function () {
    const response = await fetch(`http://127.0.0.1:${apiPort}/`);
    const configuration = referenceConfiguration(await response.text());

    // Scalar's Developer Tools bar carries its own account features
    expect(configuration['showDeveloperTools']).toEqual('never');
    // Ask AI reads Scalar's registry and uploads the document with a message
    expect(configuration['agent']).toEqual({ disabled: true });
    // Scalar's proxy would carry a request whose address is not the local one
    expect(configuration['proxyUrl']).toEqual('');
    // The Open API Client button opens client.scalar.com with the address of
    // the reader's API in its query string
    expect(configuration['hideClientButton']).toEqual(true);
    // The Open in menu hands an operation to a third-party AI app
    expect(configuration['hideOpenInAiLinks']).toEqual(true);
  });

  it('serves the bundle the reference page runs on', async function () {
    const response = await fetch(
      `http://127.0.0.1:${apiPort}${scalarBundleRoute}`
    );

    expect(response.status).toEqual(200);
    expect(response.headers.get('content-type')).toContain('javascript');

    // The build the page's second script calls registers this global
    expect(await response.text()).toContain('window.Scalar');
  });

  it('gives every server variable a default a request can be built from', async function () {
    // OpenAPI asks for a string. Given a number, the reference leaves the
    // placeholder in the server URL and a test request throws on it rather
    // than reaching the API
    const response = await fetch(`http://127.0.0.1:${apiPort}/openapi.json`);
    const document = (await response.json()) as OpenApiDocument;
    const servers = document.servers ?? [];

    expect(servers.length).toBeGreaterThan(0);
    for (const server of servers) {
      let url = server.url;
      for (const [name, variable] of Object.entries(server.variables ?? {})) {
        expect(typeof variable.default).toEqual('string');
        url = url.replaceAll(`{${name}}`, String(variable.default));
      }
      expect(url).not.toMatch(/[{}]/);
      expect(() => new URL(url)).not.toThrow();
    }
  });

  // Projects

  it('should be able to list all Projects via API', async function () {
    const res = await client.content.v1.projects.$get({ query: {} });

    expect(res.status).toEqual(200);
    const projects = await res.json();
    expect(projects.list.length).toEqual(1);
    expect(projects.total).toEqual(1);
    expect(projects.list.find((p) => p.id === project.id)?.id).toEqual(
      project.id
    );
  });

  it('names a Project it cannot open with its name and its remote', async function () {
    const newer = await createProject('saved by a newer elek.io');
    const filePath = core.util.pathTo.projectFile(newer.id);
    await Fs.writeJson(filePath, {
      ...(await Fs.readJson(filePath)),
      coreVersion: '999.0.0',
    });

    try {
      const res = await client.content.v1.projects.$get({
        query: { limit: '0' },
      });

      expect(res.status).toEqual(200);
      const projects = await res.json();
      const item = projects.unreadable.find(
        (candidate) => candidate.id === newer.id
      );
      expect(item?.type).toEqual('VersionSkew');
      expect(item?.reason).toEqual('newer_core_version');
      // Read off the typed response, so the route's own schema has to carry
      // what the Projects list answers
      expect(item?.name).toEqual('saved by a newer elek.io');
      expect(item?.remoteOriginUrl).toBeNull();
    } finally {
      await Fs.remove(core.util.pathTo.project(newer.id));
    }
  });

  it('should be able to read a Project via API', async function () {
    const res = await client.content.v1.projects[':projectId'].$get({
      param: { projectId: project.id },
      query: {},
    });

    expect(res.status).toEqual(200);
    const readProject = await res.json();
    expect(core.projects.isProject(readProject)).toEqual(true);
    expect(readProject.id).toEqual(project.id);
  });

  it('should be able to count all Projects via API', async function () {
    const res = await client.content.v1.projects.count.$get({ query: {} });

    expect(res.status).toEqual(200);
    const count = await res.json();
    expect(count).toEqual(1);
  });

  // Collections

  it('should be able to list all Collections via API', async function () {
    const res = await client.content.v1.projects[':projectId'].collections.$get(
      {
        param: { projectId: project.id },
        query: {},
      }
    );

    expect(res.status).toEqual(200);
    const collections = await res.json();
    expect(collections.list.length).toEqual(1);
    expect(collections.total).toEqual(1);
    expect(collections.list.find((p) => p.id === collection.id)?.id).toEqual(
      collection.id
    );
  });

  it('should be able to read a Collection via API', async function () {
    const res = await client.content.v1.projects[':projectId'].collections[
      ':collectionIdOrSlug'
    ].$get({
      param: { projectId: project.id, collectionIdOrSlug: collection.id },
      query: {},
    });

    expect(res.status).toEqual(200);
    const readCollection = await res.json();
    expect(core.collections.isCollection(readCollection)).toEqual(true);
    expect(readCollection.id).toEqual(collection.id);
  });

  it('should be able to read a Collection by slug via API', async function () {
    const res = await client.content.v1.projects[':projectId'].collections[
      ':collectionIdOrSlug'
    ].$get({
      param: {
        projectId: project.id,
        collectionIdOrSlug: collection.slug.plural,
      },
      query: {},
    });

    expect(res.status).toEqual(200);
    const readCollection = await res.json();
    expect(core.collections.isCollection(readCollection)).toEqual(true);
    expect(readCollection.id).toEqual(collection.id);
  });

  it('should be able to count all Collections via API', async function () {
    const res = await client.content.v1.projects[
      ':projectId'
    ].collections.count.$get({
      param: { projectId: project.id },
      query: {},
    });

    expect(res.status).toEqual(200);
    const count = await res.json();
    expect(count).toEqual(1);
  });

  // Components

  it('should be able to list all Components via API', async function () {
    const res = await client.content.v1.projects[':projectId'].components.$get({
      param: { projectId: project.id },
      query: {},
    });

    expect(res.status).toEqual(200);
    const components = await res.json();
    expect(components.list.length).toEqual(1);
    expect(components.total).toEqual(1);
    expect(components.list.find((p) => p.id === component.id)?.id).toEqual(
      component.id
    );
  });

  it('should be able to read a Component via API', async function () {
    const res = await client.content.v1.projects[':projectId'].components[
      ':componentIdOrSlug'
    ].$get({
      param: { projectId: project.id, componentIdOrSlug: component.id },
      query: {},
    });

    expect(res.status).toEqual(200);
    const readComponent = await res.json();
    expect(core.components.isComponent(readComponent)).toEqual(true);
    expect(readComponent.id).toEqual(component.id);
  });

  it('should be able to read a Component by slug via API', async function () {
    const res = await client.content.v1.projects[':projectId'].components[
      ':componentIdOrSlug'
    ].$get({
      param: {
        projectId: project.id,
        componentIdOrSlug: component.slug,
      },
      query: {},
    });

    expect(res.status).toEqual(200);
    const readComponent = await res.json();
    expect(core.components.isComponent(readComponent)).toEqual(true);
    expect(readComponent.id).toEqual(component.id);
  });

  it('should be able to count all Components via API', async function () {
    const res = await client.content.v1.projects[
      ':projectId'
    ].components.count.$get({
      param: { projectId: project.id },
      query: {},
    });

    expect(res.status).toEqual(200);
    const count = await res.json();
    expect(count).toEqual(1);
  });

  // // Entries

  it('should be able to list all Entries via API', async function () {
    const res = await client.content.v1.projects[':projectId'].collections[
      ':collectionIdOrSlug'
    ].entries.$get({
      param: { projectId: project.id, collectionIdOrSlug: collection.id },
      query: {},
    });

    expect(res.status).toEqual(200);
    const entries = await res.json();
    expect(entries.list.length).toEqual(1);
    expect(entries.total).toEqual(1);
    expect(entries.list.find((p) => p.id === entry.id)?.id).toEqual(entry.id);
  });

  it('answers an Entry it cannot read beside the page, rather than failing', async function () {
    const other = await createProject();
    try {
      const otherCollection = await createCollection(other.id);
      const otherAsset = await createAsset(other.id);
      const broken = await createEntry(
        other.id,
        otherCollection.id,
        otherAsset.id
      );
      const projectPath = core.util.pathTo.project(other.id);
      const path = core.util.pathTo.entryFile(
        other.id,
        otherCollection.id,
        broken.id
      );
      await Fs.writeJson(path, { ...(await Fs.readJson(path)), id: 42 });
      await core.git.add(projectPath, [path]);
      await core.git.commit(projectPath, {
        method: 'update',
        reference: { objectType: 'entry', id: broken.id },
      });
      // Drops what the API's Core cached of the file
      await core.git.reset(projectPath, 'hard', 'HEAD');

      const res = await client.content.v1.projects[':projectId'].collections[
        ':collectionIdOrSlug'
      ].entries.$get({
        param: { projectId: other.id, collectionIdOrSlug: otherCollection.id },
        query: {},
      });

      expect(res.status).toEqual(200);
      const entries = await res.json();
      expect(entries.list).toEqual([]);
      expect(entries.unreadable).toEqual([
        {
          id: broken.id,
          type: 'Internal',
          message: expect.any(String) as string,
        },
      ]);
    } finally {
      await other.destroy();
    }
  });

  it('should be able to list all Entries by collection slug via API', async function () {
    const res = await client.content.v1.projects[':projectId'].collections[
      ':collectionIdOrSlug'
    ].entries.$get({
      param: {
        projectId: project.id,
        collectionIdOrSlug: collection.slug.plural,
      },
      query: {},
    });

    expect(res.status).toEqual(200);
    const entries = await res.json();
    expect(entries.list.length).toEqual(1);
    expect(entries.list.find((p) => p.id === entry.id)?.id).toEqual(entry.id);
  });

  it('should be able to read an Entry via API', async function () {
    const res = await client.content.v1.projects[':projectId'].collections[
      ':collectionIdOrSlug'
    ].entries[':entryId'].$get({
      param: {
        projectId: project.id,
        collectionIdOrSlug: collection.id,
        entryId: entry.id,
      },
      query: {},
    });

    expect(res.status).toEqual(200);
    const readEntry = await res.json();
    expect(core.entries.isEntry(readEntry)).toEqual(true);
    expect(readEntry.id).toEqual(entry.id);
  });

  it('should be able to count all Entries via API', async function () {
    const res = await client.content.v1.projects[':projectId'].collections[
      ':collectionIdOrSlug'
    ].entries.count.$get({
      param: { projectId: project.id, collectionIdOrSlug: collection.id },
      query: {},
    });

    expect(res.status).toEqual(200);
    const count = await res.json();
    expect(count).toEqual(1);
  });

  // // Assets

  it('should be able to list all Assets via API', async function () {
    const res = await client.content.v1.projects[':projectId'].assets.$get({
      param: { projectId: project.id },
      query: {},
    });

    expect(res.status).toEqual(200);
    const assets = await res.json();
    expect(assets.list.length).toEqual(1);
    expect(assets.total).toEqual(1);
    expect(assets.list.find((p) => p.id === asset.id)?.id).toEqual(asset.id);
  });

  it('should be able to read an Asset via API', async function () {
    const res = await client.content.v1.projects[':projectId'].assets[
      ':assetId'
    ].$get({
      param: { projectId: project.id, assetId: asset.id },
      query: {},
    });

    expect(res.status).toEqual(200);
    const readAsset = await res.json();
    expect(core.assets.isAsset(readAsset)).toEqual(true);
    expect(readAsset.id).toEqual(asset.id);
  });

  it('should be able to count all Assets via API', async function () {
    const res = await client.content.v1.projects[
      ':projectId'
    ].assets.count.$get({
      param: { projectId: project.id },
      query: {},
    });

    expect(res.status).toEqual(200);
    const count = await res.json();
    expect(count).toEqual(1);
  });

  it('writes the ids a request addressed into its response record', async function () {
    const base = `/content/v1/projects/${project.id}`;
    const byId = `${base}/collections/${collection.id}`;
    const requests: [string, Record<string, string>][] = [
      [base, { 'elek.project.id': project.id }],
      [
        byId,
        {
          'elek.project.id': project.id,
          'elek.collection.id': collection.id,
          'elek.request.lookup': 'id',
        },
      ],
      [
        `${base}/collections/${collection.slug.plural}`,
        {
          'elek.project.id': project.id,
          'elek.collection.id': collection.id,
          'elek.request.lookup': 'slug',
        },
      ],
      [
        `${byId}/entries/${entry.id}`,
        {
          'elek.project.id': project.id,
          'elek.collection.id': collection.id,
          'elek.entry.id': entry.id,
          'elek.request.lookup': 'id',
        },
      ],
      [
        `${base}/assets/${asset.id}`,
        { 'elek.project.id': project.id, 'elek.asset.id': asset.id },
      ],
    ];
    const info = vi.spyOn(core.logger, 'info');

    try {
      for (const [path, ids] of requests) {
        info.mockClear();
        const res = await app.request(path);

        expect(res.status).toEqual(200);
        const record = info.mock.calls
          .map(([props]) => props)
          .find((props) => props.message.startsWith('Response for API'));
        expect(record?.meta).toMatchObject(ids);
      }
    } finally {
      info.mockRestore();
    }
  });

  // Error handling

  it('should return 422 for invalid request parameters', async function () {
    const res = await app.request('/content/v1/projects/not-a-uuid');

    expect(res.status).toEqual(422);
    const body = (await res.json()) as {
      success: boolean;
      error: { name: string; issues: unknown[] };
    };
    expect(body.success).toEqual(false);
    expect(body.error.name).toEqual('ZodError');
    expect(body.error.issues).toBeDefined();
  });

  it('should return 422 naming a query parameter it does not know', async function () {
    const res = await app.request('/content/v1/projects?limitt=1');

    expect(res.status).toEqual(422);
    const body = (await res.json()) as {
      success: boolean;
      error: { name: string; issues: { code: string; keys?: string[] }[] };
    };
    expect(body.success).toEqual(false);
    expect(body.error.name).toEqual('ZodError');
    expect(body.error.issues).toEqual([
      expect.objectContaining({
        code: 'unrecognized_keys',
        keys: ['limitt'],
      }),
    ]);
  });

  it('refuses an unknown query parameter on a route scoped by a path', async function () {
    const res = await app.request(
      `/content/v1/projects/${project.id}/collections/${collection.id}/entries?ofset=1`
    );

    expect(res.status).toEqual(422);
    const body = (await res.json()) as {
      error: { issues: { code: string; keys?: string[] }[] };
    };
    expect(body.error.issues).toEqual([
      expect.objectContaining({
        code: 'unrecognized_keys',
        keys: ['ofset'],
      }),
    ]);
  });

  it('refuses an unknown query parameter on every route it documents', async function () {
    // Walks the document rather than a list of paths, so a route added
    // later is held to the same refusal. A route that declares no `query`
    // at all drops the parameter and answers 200 instead
    const response = await fetch(`http://127.0.0.1:${apiPort}/openapi.json`);
    const document = (await response.json()) as OpenApiDocument;
    const ids: Record<string, string> = {
      projectId: project.id,
      assetId: asset.id,
      collectionIdOrSlug: collection.id,
      componentIdOrSlug: component.id,
      entryId: entry.id,
    };

    const withoutFixture: string[] = [];
    const took: string[] = [];
    for (const documented of Object.keys(document.paths)) {
      let path = documented;
      for (const [name, id] of Object.entries(ids)) {
        path = path.replaceAll(`{${name}}`, id);
      }
      const leftOver = path.match(/\{[A-Za-z]+\}/g);
      if (leftOver) {
        withoutFixture.push(`${documented} ${leftOver.join(', ')}`);
        continue;
      }

      const res = await app.request(`${path}?limitt=1`);
      const body = (await res.json()) as {
        error?: { issues?: { code?: string; keys?: string[] }[] };
      };
      const named = (body.error?.issues ?? []).some(
        (issue) =>
          issue.code === 'unrecognized_keys' &&
          issue.keys?.includes('limitt') === true
      );
      if (res.status !== 422 || !named) {
        took.push(`${res.status} ${documented}`);
      }
    }

    expect(Object.keys(document.paths).length).toBeGreaterThan(0);
    expect(withoutFixture).toEqual([]);
    expect(took).toEqual([]);
  });

  it('should return 404 for unknown routes', async function () {
    const res = await app.request('/this-does-not-exist');

    expect(res.status).toEqual(404);
    const body = (await res.json()) as { message: string };
    expect(body.message).toEqual('Not Found - /this-does-not-exist');
  });

  it('should return 404 in the CoreError envelope for an entity that does not exist', async function () {
    const res = await app.request(
      `/content/v1/projects/${crypto.randomUUID()}`
    );

    expect(res.status).toEqual(404);
    const body = (await res.json()) as {
      error: { type: string; message: string; statusCode: number };
    };
    expect(body.error).toBeDefined();
    expect(body.error.type).toBe('NotFound');
    expect(body.error.statusCode).toBe(404);
    expect(body.error.message).toBeDefined();
  });

  it('should be able to stop the API and verify it is not running anymore', async function () {
    const isRunningBefore = core.api.isRunning();
    await core.api.stop();

    const isRunningAfter = core.api.isRunning();

    expect(isRunningBefore).toEqual(true);
    expect(isRunningAfter).toEqual(false);
  });
});

/**
 * The configuration object the reference page hands the Scalar bundle, read
 * out of the inline script that calls it.
 */
function referenceConfiguration(html: string): Record<string, unknown> {
  const call = "Scalar.createApiReference('#app',";
  // The UMD build Core serves is what registers that global. The default
  // page loads the ESM build and imports from it instead
  expect(html).toContain(call);

  const open = html.indexOf('{', html.indexOf(call));
  const close = html.lastIndexOf('}');
  return JSON.parse(html.slice(open, close + 1)) as Record<string, unknown>;
}

/**
 * Names of every `#/components/schemas/<name>` a document references, so a
 * schema the generator failed to emit shows up as a dangling reference.
 */
function refsIn(document: OpenApiDocument): string[] {
  const refs = new Set<string>();

  const walk = (node: unknown): void => {
    if (Array.isArray(node)) {
      node.forEach(walk);
      return;
    }
    if (typeof node !== 'object' || node === null) {
      return;
    }
    for (const [key, value] of Object.entries(node)) {
      if (key === '$ref' && typeof value === 'string') {
        refs.add(value.replace('#/components/schemas/', ''));
      } else {
        walk(value);
      }
    }
  };

  walk(document);
  return [...refs];
}

/**
 * An IPv4 address of this machine that is not loopback, or null when it
 * has none, which is what a sandboxed runner looks like.
 */
function externalIpv4(): string | null {
  for (const addresses of Object.values(Os.networkInterfaces())) {
    for (const address of addresses ?? []) {
      if (address.family === 'IPv4' && address.internal === false) {
        return address.address;
      }
    }
  }
  return null;
}

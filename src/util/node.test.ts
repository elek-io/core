import Fs from 'fs-extra';
import Os from 'node:os';
import Path from 'node:path';
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import {
  copiedAssetsFileIn,
  createPathTo,
  isNotEmpty,
  files,
  folders,
  projectFileIn,
  themeContractFileIn,
  cloudGitUrlOf,
  resolveCloudGitUrl,
  resolveCloudToken,
  resolveCloudUrl,
  resolveContentRef,
  resolveDataDir,
  resolveLogLevel,
  resolveReadOnly,
  resolveRemoteAccessToken,
} from './node.js';
import { CoreError, uuid } from './shared.js';

describe('isNotEmpty', () => {
  it('returns false for null', () => {
    expect(isNotEmpty(null)).toBe(false);
  });

  it('returns false for undefined', () => {
    expect(isNotEmpty(undefined)).toBe(false);
  });

  it('returns false for empty string', () => {
    expect(isNotEmpty('')).toBe(false);
  });

  it('returns false for whitespace-only string', () => {
    expect(isNotEmpty('   ')).toBe(false);
    expect(isNotEmpty('\t')).toBe(false);
    expect(isNotEmpty('\n')).toBe(false);
  });

  it('returns true for non-empty string', () => {
    expect(isNotEmpty('hello')).toBe(true);
  });

  it('returns true for numbers including zero', () => {
    expect(isNotEmpty(0)).toBe(true);
    expect(isNotEmpty(42)).toBe(true);
  });

  it('returns true for objects and arrays', () => {
    expect(isNotEmpty({})).toBe(true);
    expect(isNotEmpty([])).toBe(true);
  });
});

describe('files', () => {
  const testDir = Path.join(Os.tmpdir(), `elek-io-test-files-${uuid()}`);

  beforeAll(async () => {
    await Fs.ensureDir(testDir);
    await Fs.writeFile(Path.join(testDir, 'document.json'), '{}');
    await Fs.writeFile(Path.join(testDir, 'image.png'), '');
    await Fs.writeFile(Path.join(testDir, 'readme.txt'), '');
    await Fs.ensureDir(Path.join(testDir, 'subfolder'));
  });

  afterAll(async () => {
    await Fs.remove(testDir);
  });

  it('returns all files without extension filter', async () => {
    const result = await files(testDir);

    expect(result).toHaveLength(3);
    const names = result.map((d) => d.name).toSorted();
    expect(names).toEqual(['document.json', 'image.png', 'readme.txt']);
  });

  it('returns only files matching the given extension', async () => {
    const result = await files(testDir, '.json');

    expect(result).toHaveLength(1);
    expect(result[0]?.name).toBe('document.json');
  });

  it('returns no files when extension does not match', async () => {
    const result = await files(testDir, '.csv');

    expect(result).toHaveLength(0);
  });

  it('does not return directories', async () => {
    const result = await files(testDir);
    const names = result.map((d) => d.name);

    expect(names).not.toContain('subfolder');
  });
});

describe('folders', () => {
  const testDir = Path.join(Os.tmpdir(), `elek-io-test-folders-${uuid()}`);

  beforeAll(async () => {
    await Fs.ensureDir(testDir);
    await Fs.writeFile(Path.join(testDir, 'file.txt'), '');
    await Fs.ensureDir(Path.join(testDir, 'subdir1'));
    await Fs.ensureDir(Path.join(testDir, 'subdir2'));
  });

  afterAll(async () => {
    await Fs.remove(testDir);
  });

  it('returns only directories', async () => {
    const result = await folders(testDir);
    const names = result.map((d) => d.name).toSorted();

    expect(names).toEqual(['subdir1', 'subdir2']);
  });

  it('does not return files', async () => {
    const result = await folders(testDir);
    const names = result.map((d) => d.name);

    expect(names).not.toContain('file.txt');
  });
});

describe('resolveDataDir', () => {
  const defaultDataDir = Path.join(Os.homedir(), 'elek.io');

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('returns the default data directory when nothing is configured', () => {
    vi.stubEnv('ELEK_IO_DATA_DIR', undefined);

    expect(resolveDataDir()).toBe(defaultDataDir);
  });

  it('returns the ELEK_IO_DATA_DIR environment variable when set', () => {
    const envDataDir = Path.join(
      Os.tmpdir(),
      `elek-io-core-env-test-${uuid()}`
    );
    vi.stubEnv('ELEK_IO_DATA_DIR', envDataDir);

    expect(resolveDataDir()).toBe(envDataDir);
  });

  it('prefers the given data directory over the environment variable', () => {
    const envDataDir = Path.join(
      Os.tmpdir(),
      `elek-io-core-env-test-${uuid()}`
    );
    const optionDataDir = Path.join(
      Os.tmpdir(),
      `elek-io-core-option-test-${uuid()}`
    );
    vi.stubEnv('ELEK_IO_DATA_DIR', envDataDir);

    expect(resolveDataDir(optionDataDir)).toBe(optionDataDir);
  });

  it('treats an empty or whitespace-only environment variable as unset', () => {
    vi.stubEnv('ELEK_IO_DATA_DIR', '');
    expect(resolveDataDir()).toBe(defaultDataDir);

    vi.stubEnv('ELEK_IO_DATA_DIR', '   ');
    expect(resolveDataDir()).toBe(defaultDataDir);
  });

  it('treats an empty or whitespace-only argument as unset', () => {
    vi.stubEnv('ELEK_IO_DATA_DIR', undefined);
    expect(resolveDataDir('')).toBe(defaultDataDir);
    expect(resolveDataDir('   ')).toBe(defaultDataDir);

    const envDataDir = Path.join(
      Os.tmpdir(),
      `elek-io-core-env-test-${uuid()}`
    );
    vi.stubEnv('ELEK_IO_DATA_DIR', envDataDir);
    expect(resolveDataDir('')).toBe(envDataDir);
  });

  it('resolves relative paths against the current working directory', () => {
    vi.stubEnv('ELEK_IO_DATA_DIR', undefined);

    expect(resolveDataDir('./some/data-dir')).toBe(
      Path.resolve('some/data-dir')
    );
  });

  it('normalizes trailing separators', () => {
    vi.stubEnv('ELEK_IO_DATA_DIR', undefined);
    const dataDir = Path.join(
      Os.tmpdir(),
      `elek-io-core-trailing-test-${uuid()}`
    );

    expect(resolveDataDir(dataDir + Path.sep)).toBe(dataDir);
  });
});

describe('resolveReadOnly', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('leaves read-only mode off when nothing is configured', () => {
    vi.stubEnv('ELEK_IO_READ_ONLY', undefined);

    expect(resolveReadOnly()).toBe(false);
  });

  it('turns read-only mode on for true and leaves it off for false', () => {
    vi.stubEnv('ELEK_IO_READ_ONLY', 'true');
    expect(resolveReadOnly()).toBe(true);

    vi.stubEnv('ELEK_IO_READ_ONLY', 'false');
    expect(resolveReadOnly()).toBe(false);
  });

  it('prefers the given value over the environment variable', () => {
    vi.stubEnv('ELEK_IO_READ_ONLY', 'true');
    expect(resolveReadOnly(false)).toBe(false);

    vi.stubEnv('ELEK_IO_READ_ONLY', 'false');
    expect(resolveReadOnly(true)).toBe(true);
  });

  it('treats an empty or whitespace-only environment variable as unset', () => {
    vi.stubEnv('ELEK_IO_READ_ONLY', '');
    expect(resolveReadOnly()).toBe(false);

    vi.stubEnv('ELEK_IO_READ_ONLY', '   ');
    expect(resolveReadOnly()).toBe(false);
  });

  it('throws a CoreError naming both values for one it does not know', () => {
    vi.stubEnv('ELEK_IO_READ_ONLY', 'yes');

    expect(() => resolveReadOnly()).toThrow(CoreError);
    expect(() => resolveReadOnly()).toThrow(
      'ELEK_IO_READ_ONLY must be "true" or "false", got "yes"'
    );
  });

  it('refuses the spellings zod would otherwise read as a boolean', () => {
    // zod's own stringbool takes all of these, which is what made a typo
    // leave Core writable
    for (const value of ['TRUE', 'True', 'FALSE', '1', '0', 'yes', 'no']) {
      vi.stubEnv('ELEK_IO_READ_ONLY', value);

      expect(() => resolveReadOnly()).toThrow(
        `ELEK_IO_READ_ONLY must be "true" or "false", got "${value}"`
      );
    }
  });

  it('reads the value with its surrounding whitespace removed', () => {
    vi.stubEnv('ELEK_IO_READ_ONLY', '  true  ');

    expect(resolveReadOnly()).toBe(true);
  });
});

describe('resolveLogLevel', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('returns the default level when nothing is configured', () => {
    vi.stubEnv('ELEK_IO_LOG_LEVEL', undefined);

    expect(resolveLogLevel()).toBe('info');
  });

  it('returns the ELEK_IO_LOG_LEVEL environment variable when set', () => {
    vi.stubEnv('ELEK_IO_LOG_LEVEL', 'error');

    expect(resolveLogLevel()).toBe('error');
  });

  it('prefers the given level over the environment variable', () => {
    vi.stubEnv('ELEK_IO_LOG_LEVEL', 'error');

    expect(resolveLogLevel('debug')).toBe('debug');
  });

  it('treats an empty or whitespace-only environment variable as unset', () => {
    vi.stubEnv('ELEK_IO_LOG_LEVEL', '');
    expect(resolveLogLevel()).toBe('info');

    vi.stubEnv('ELEK_IO_LOG_LEVEL', '   ');
    expect(resolveLogLevel()).toBe('info');
  });

  it('throws a CoreError naming the levels for a value it does not know', () => {
    vi.stubEnv('ELEK_IO_LOG_LEVEL', 'verbose');

    expect(() => resolveLogLevel()).toThrow(CoreError);
    expect(() => resolveLogLevel()).toThrow(
      'ELEK_IO_LOG_LEVEL must be "error", "warn", "info" or "debug", got "verbose"'
    );
  });
});

describe('resolveCloudUrl', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('returns the elek.io Cloud API when nothing is configured', () => {
    vi.stubEnv('ELEK_IO_CLOUD_URL', undefined);

    expect(resolveCloudUrl()).toBe('https://api.elek.io');
  });

  it('returns the ELEK_IO_CLOUD_URL environment variable when set', () => {
    // What a test suite and Desktop's E2E run point at a Cloud of their own
    vi.stubEnv('ELEK_IO_CLOUD_URL', 'http://127.0.0.1:31311');

    expect(resolveCloudUrl()).toBe('http://127.0.0.1:31311');
  });

  it('prefers the given URL over the environment variable', () => {
    vi.stubEnv('ELEK_IO_CLOUD_URL', 'http://127.0.0.1:31311');

    expect(resolveCloudUrl('https://staging.elek.io')).toBe(
      'https://staging.elek.io'
    );
  });

  it('treats an empty or whitespace-only value as unset', () => {
    vi.stubEnv('ELEK_IO_CLOUD_URL', '   ');
    expect(resolveCloudUrl('')).toBe('https://api.elek.io');

    vi.stubEnv('ELEK_IO_CLOUD_URL', 'http://127.0.0.1:31311');
    expect(resolveCloudUrl('  ')).toBe('http://127.0.0.1:31311');
  });

  it('drops a trailing slash, since a path is appended to this', () => {
    vi.stubEnv('ELEK_IO_CLOUD_URL', undefined);

    expect(resolveCloudUrl('http://127.0.0.1:31311/')).toBe(
      'http://127.0.0.1:31311'
    );
    expect(resolveCloudUrl('http://127.0.0.1:31311/base/')).toBe(
      'http://127.0.0.1:31311/base'
    );
  });

  it('throws on something that is not a URL, rather than falling back', () => {
    // Falling back would send a report to production because of a typo
    vi.stubEnv('ELEK_IO_CLOUD_URL', 'api.elek.io');
    expect(() => resolveCloudUrl()).toThrowError(/ELEK_IO_CLOUD_URL/);

    vi.stubEnv('ELEK_IO_CLOUD_URL', undefined);
    expect(() => resolveCloudUrl('not a url')).toThrowError(/not a url/);
  });

  it('throws on a URL that is not http or https, since a report is sent with fetch', () => {
    vi.stubEnv('ELEK_IO_CLOUD_URL', 'mailto:reports@elek.io');
    expect(() => resolveCloudUrl()).toThrowError(/http or https/);

    vi.stubEnv('ELEK_IO_CLOUD_URL', undefined);
    expect(() => resolveCloudUrl('file:///etc/hosts')).toThrowError(
      /http or https/
    );
  });

  it('repeats a refused address without its credentials', () => {
    // A staging Cloud behind HTTP basic auth carries a password in its
    // address, and no message Core writes repeats one
    vi.stubEnv('ELEK_IO_CLOUD_URL', 'ftp://nils:ghp_notreal@127.0.0.1:31311');
    expect(() => resolveCloudUrl()).toThrowError(
      'ELEK_IO_CLOUD_URL must be an http or https URL, got "ftp://[redacted]@127.0.0.1:31311"'
    );

    vi.stubEnv('ELEK_IO_CLOUD_URL', undefined);
    expect(() =>
      resolveCloudUrl('ftp://nils:ghp_notreal@127.0.0.1:31311')
    ).toThrowError('got "ftp://[redacted]@127.0.0.1:31311"');
  });
});

describe('resolveCloudToken', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('holds no token when nothing is configured', () => {
    vi.stubEnv('ELEK_IO_CLOUD_TOKEN', undefined);

    expect(resolveCloudToken()).toBeNull();
  });

  it('returns the ELEK_IO_CLOUD_TOKEN environment variable when set', () => {
    // What a command line tool or a script hands Core a session through
    vi.stubEnv('ELEK_IO_CLOUD_TOKEN', 'session-from-the-environment');

    expect(resolveCloudToken()).toBe('session-from-the-environment');
  });

  it('prefers the given token over the environment variable', () => {
    vi.stubEnv('ELEK_IO_CLOUD_TOKEN', 'session-from-the-environment');

    expect(resolveCloudToken('session-from-the-option')).toBe(
      'session-from-the-option'
    );
  });

  it('treats an empty or whitespace-only value as unset', () => {
    vi.stubEnv('ELEK_IO_CLOUD_TOKEN', '   ');

    expect(resolveCloudToken()).toBeNull();
  });

  it('throws on a token no header can carry, without repeating it', () => {
    // A credential is not repeated into a message, which reaches a log file
    vi.stubEnv('ELEK_IO_CLOUD_TOKEN', 'zqx canary 41be7c');

    expect(() => resolveCloudToken()).toThrowError(/ELEK_IO_CLOUD_TOKEN/);
    expect(() => resolveCloudToken()).not.toThrowError(/zqx/);
  });
});

describe('resolveContentRef', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('provisions the release channel when nothing is configured', () => {
    vi.stubEnv('ELEK_IO_CHANNEL', undefined);

    expect(resolveContentRef()).toBe('release');
  });

  it('returns the given ref when the environment variable is unset', () => {
    vi.stubEnv('ELEK_IO_CHANNEL', undefined);

    expect(resolveContentRef('draft')).toBe('draft');
    // A ref may also be an exact version, which is what pins a build
    expect(resolveContentRef('1.2.3')).toBe('1.2.3');
  });

  it('lets the environment variable win over the given ref', () => {
    // The opposite precedence of every other ELEK_IO_ variable, on
    // purpose: it switches a whole deployment to another channel
    // without touching the configuration of a single Project
    vi.stubEnv('ELEK_IO_CHANNEL', 'preview');

    expect(resolveContentRef('release')).toBe('preview');
    expect(resolveContentRef('1.2.3')).toBe('preview');
    // Also over a configured 'draft', which is why the refusals name
    // the variable before the configured ref
    expect(resolveContentRef('draft')).toBe('preview');
  });

  it('treats an empty or whitespace-only environment variable as unset', () => {
    vi.stubEnv('ELEK_IO_CHANNEL', '');
    expect(resolveContentRef('draft')).toBe('draft');

    vi.stubEnv('ELEK_IO_CHANNEL', '   ');
    expect(resolveContentRef('draft')).toBe('draft');
  });

  it('rejects an exact version, since it would pin every Project alike', () => {
    vi.stubEnv('ELEK_IO_CHANNEL', '1.2.3');

    expect(() => resolveContentRef()).toThrow(CoreError);
    expect(() => resolveContentRef()).toThrow(
      'ELEK_IO_CHANNEL must be "release", "preview" or "draft", got "1.2.3"'
    );
  });

  it('rejects production, which is not a channel', () => {
    vi.stubEnv('ELEK_IO_CHANNEL', 'production');

    expect(() => resolveContentRef()).toThrow(CoreError);
    expect(() => resolveContentRef()).toThrow(
      'ELEK_IO_CHANNEL must be "release", "preview" or "draft", got "production"'
    );
  });
});

describe('createPathTo', () => {
  const root = Path.join(Os.tmpdir(), `elek-io-core-path-test-${uuid()}`);
  const pathTo = createPathTo(root);

  it('roots every static path under the given data directory', () => {
    expect(pathTo.tmp).toBe(Path.join(root, 'tmp'));
    expect(pathTo.userFile).toBe(Path.join(root, 'user.json'));
    expect(pathTo.logs).toBe(Path.join(root, 'logs'));
    expect(pathTo.projects).toBe(Path.join(root, 'projects'));
  });

  it('roots every path builder under the given data directory', () => {
    const project = Path.join(root, 'projects', 'p1');

    expect(pathTo.project('p1')).toBe(project);
    expect(pathTo.projectFile('p1')).toBe(Path.join(project, 'project.json'));
    expect(pathTo.lfs('p1')).toBe(Path.join(project, 'lfs'));
    expect(pathTo.components('p1')).toBe(Path.join(project, 'components'));
    expect(pathTo.component('p1', 'c1')).toBe(
      Path.join(project, 'components', 'c1')
    );
    expect(pathTo.componentFile('p1', 'c1')).toBe(
      Path.join(project, 'components', 'c1', 'component.json')
    );
    expect(pathTo.collections('p1')).toBe(Path.join(project, 'collections'));
    expect(pathTo.collection('p1', 'c1')).toBe(
      Path.join(project, 'collections', 'c1')
    );
    expect(pathTo.collectionFile('p1', 'c1')).toBe(
      Path.join(project, 'collections', 'c1', 'collection.json')
    );
    expect(pathTo.entries('p1', 'c1')).toBe(
      Path.join(project, 'collections', 'c1')
    );
    expect(pathTo.entryFile('p1', 'c1', 'e1')).toBe(
      Path.join(project, 'collections', 'c1', 'e1.json')
    );
    expect(pathTo.assets('p1')).toBe(Path.join(project, 'assets'));
    expect(pathTo.assetFile('p1', 'a1')).toBe(
      Path.join(project, 'assets', 'a1.json')
    );
    expect(pathTo.asset('p1', 'a1', 'png')).toBe(
      Path.join(project, 'lfs', 'a1.png')
    );
    expect(pathTo.tmpAsset('a1', 'abc123', 'png')).toBe(
      Path.join(root, 'tmp', 'a1.abc123.png')
    );
  });

  it('builds the paths outside the data directory in the root it is given', () => {
    const outside = Path.join(Os.tmpdir(), `elek-io-core-outside-${uuid()}`);

    expect(projectFileIn(outside)).toBe(Path.join(outside, 'project.json'));
    expect(themeContractFileIn(outside)).toBe(
      Path.join(outside, 'elek.contract.json')
    );
    expect(copiedAssetsFileIn(outside, 'shop')).toBe(
      Path.join(outside, 'src', 'elek', 'shop', 'copied-assets.json')
    );
  });

  it('returns those three builders under their own name', () => {
    expect(pathTo.projectFileIn).toBe(projectFileIn);
    expect(pathTo.themeContractFileIn).toBe(themeContractFileIn);
    expect(pathTo.copiedAssetsFileIn).toBe(copiedAssetsFileIn);

    // The data directory's own `project.json` is the same file, built from
    // the Project folder this data directory holds
    expect(pathTo.projectFile('p1')).toBe(projectFileIn(pathTo.project('p1')));
  });

  it('yields disjoint paths for two different data directories', () => {
    const otherRoot = Path.join(
      Os.tmpdir(),
      `elek-io-core-other-path-test-${uuid()}`
    );
    const otherPathTo = createPathTo(otherRoot);

    expect(otherPathTo.projects).not.toBe(pathTo.projects);
    expect(otherPathTo.project('p1')).not.toBe(pathTo.project('p1'));
    expect(otherPathTo.tmpAsset('a1', 'abc123', 'png')).not.toBe(
      pathTo.tmpAsset('a1', 'abc123', 'png')
    );
  });
});

describe('cloudGitUrlOf', () => {
  it('replaces the api label with a wildcard below git', () => {
    expect(cloudGitUrlOf('https://api.elek.io')).toBe('https://*.git.elek.io');
    expect(cloudGitUrlOf('https://api.dev.elek.io')).toBe(
      'https://*.git.dev.elek.io'
    );
  });

  it('reads only the zone, never the scheme, port or path', () => {
    expect(cloudGitUrlOf('http://API.Dev.elek.io:8443/base')).toBe(
      'https://*.git.dev.elek.io'
    );
  });

  it('answers null for a host without an api label to replace', () => {
    expect(cloudGitUrlOf('http://127.0.0.1:31311')).toBeNull();
    expect(cloudGitUrlOf('http://localhost:3000')).toBeNull();
    expect(cloudGitUrlOf('https://apix.elek.io')).toBeNull();
    expect(cloudGitUrlOf('https://cloud.elek.io')).toBeNull();
    expect(cloudGitUrlOf('http://[::1]:3000')).toBeNull();
  });
});

describe('resolveCloudGitUrl', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('derives the pattern from the Cloud URL when nothing is configured', () => {
    vi.stubEnv('ELEK_IO_CLOUD_GIT_URL', undefined);

    expect(resolveCloudGitUrl(undefined, 'https://api.elek.io')).toBe(
      'https://*.git.elek.io'
    );
    expect(resolveCloudGitUrl(undefined, 'http://127.0.0.1:1')).toBeNull();
  });

  it('answers null for a Cloud URL that is empty or whitespace-only', () => {
    // What the constructor passes for a Cloud URL it refused, which leaves
    // no zone to derive a pattern from
    vi.stubEnv('ELEK_IO_CLOUD_GIT_URL', undefined);

    expect(resolveCloudGitUrl(undefined, '')).toBeNull();
    expect(resolveCloudGitUrl(undefined, '  ')).toBeNull();
  });

  it('reads a set pattern even when the Cloud URL is empty', () => {
    vi.stubEnv('ELEK_IO_CLOUD_GIT_URL', 'git.elek.io');

    expect(() => resolveCloudGitUrl(undefined, '')).toThrowError(
      'ELEK_IO_CLOUD_GIT_URL must be an http or https URL, got "git.elek.io"'
    );
    expect(resolveCloudGitUrl('http://localhost:3300', '')).toBe(
      'http://localhost:3300'
    );
  });

  it('takes ELEK_IO_CLOUD_GIT_URL as written over the derived pattern', () => {
    // What a local elek.io Cloud needs, whose API has no api label
    vi.stubEnv('ELEK_IO_CLOUD_GIT_URL', 'http://localhost:3300');

    expect(resolveCloudGitUrl(undefined, 'http://localhost:3000')).toBe(
      'http://localhost:3300'
    );
  });

  it('prefers the given pattern over the environment variable', () => {
    vi.stubEnv('ELEK_IO_CLOUD_GIT_URL', 'http://localhost:3300');

    expect(
      resolveCloudGitUrl('http://*.git.example.test/', 'https://api.elek.io')
    ).toBe('http://*.git.example.test');
  });

  it('treats an empty or whitespace-only value as unset', () => {
    vi.stubEnv('ELEK_IO_CLOUD_GIT_URL', '  ');

    expect(resolveCloudGitUrl(' ', 'https://api.elek.io')).toBe(
      'https://*.git.elek.io'
    );
  });

  it('throws on something that is not an http or https URL', () => {
    vi.stubEnv('ELEK_IO_CLOUD_GIT_URL', 'git.elek.io');
    expect(() =>
      resolveCloudGitUrl(undefined, 'https://api.elek.io')
    ).toThrowError(expect.objectContaining({ type: 'BadRequest' }));

    vi.stubEnv('ELEK_IO_CLOUD_GIT_URL', 'ssh://*.git.elek.io');
    expect(() =>
      resolveCloudGitUrl(undefined, 'https://api.elek.io')
    ).toThrowError(/ELEK_IO_CLOUD_GIT_URL/);
  });

  it('repeats a refused pattern without its credentials', () => {
    vi.stubEnv('ELEK_IO_CLOUD_GIT_URL', 'ftp://nils:ghp_notreal@git.elek.io');
    expect(() =>
      resolveCloudGitUrl(undefined, 'https://api.elek.io')
    ).toThrowError(
      'ELEK_IO_CLOUD_GIT_URL must be an http or https URL, got "ftp://[redacted]@git.elek.io"'
    );
  });
});

describe('resolveRemoteAccessToken', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('answers null without a token', () => {
    vi.stubEnv('ELEK_IO_REMOTE_ACCESS_TOKEN', '  ');

    expect(resolveRemoteAccessToken()).toBeNull();
  });

  it('pairs the token with x-access-token unless a user is set', () => {
    vi.stubEnv('ELEK_IO_REMOTE_ACCESS_TOKEN', ' secret ');
    vi.stubEnv('ELEK_IO_REMOTE_ACCESS_TOKEN_USER', undefined);
    expect(resolveRemoteAccessToken()).toEqual({
      token: 'secret',
      user: 'x-access-token',
    });

    vi.stubEnv('ELEK_IO_REMOTE_ACCESS_TOKEN_USER', 'oauth2');
    expect(resolveRemoteAccessToken()).toEqual({
      token: 'secret',
      user: 'oauth2',
    });
  });
});

import { z } from '@hono/zod-openapi';
import Fs from 'fs-extra';
import Os from 'node:os';
import Path from 'node:path';
import { logLevelSchema, type LogLevel } from '../schema/baseSchema.js';
import { cloudTokenSchema } from '../schema/cloudSchema.js';
import { CONTRACT_FILE_NAME } from '../schema/contractSchema.js';
import { elekIoCoreOptionsSchema } from '../schema/coreSchema.js';
import {
  contentChannelSchema,
  projectFolderSchema,
} from '../schema/projectSchema.js';
import { redactUrlCredentials } from './git.js';
import { CoreError } from './shared.js';

/**
 * Resolves the data directory Core reads and writes data in
 *
 * Precedence: the given directory wins over the ELEK_IO_DATA_DIR
 * environment variable, which wins over the default `~/elek.io`.
 * An empty or whitespace-only value counts as unset, for the
 * argument and the environment variable alike.
 * Relative paths are resolved against the current working directory.
 */
export function resolveDataDir(dataDir?: string): string {
  const fromArg = dataDir?.trim();
  const fromEnv = process.env['ELEK_IO_DATA_DIR']?.trim();
  return Path.resolve(fromArg || fromEnv || Path.join(Os.homedir(), 'elek.io'));
}

/**
 * The two values ELEK_IO_READ_ONLY takes, read case sensitively.
 *
 * zod's own default reads `TRUE`, `1` and `yes` as true as well, which
 * would leave Core writing for a value meant to stop it.
 */
const readOnlyEnvSchema = z.stringbool({
  case: 'sensitive',
  truthy: ['true'],
  falsy: ['false'],
});

/**
 * Resolves whether Core runs in read-only mode
 *
 * Precedence: the given value wins over the ELEK_IO_READ_ONLY
 * environment variable, which defaults to false. The environment
 * variable takes `true` and `false`, an empty or whitespace-only value
 * counts as unset. Anything else throws rather than counting as false,
 * so a typo cannot leave Core writing where it was meant to only read.
 */
export function resolveReadOnly(isReadOnly?: boolean): boolean {
  if (isReadOnly !== undefined) {
    return isReadOnly;
  }
  const fromEnv = process.env['ELEK_IO_READ_ONLY']?.trim();
  if (!fromEnv) {
    return false;
  }
  const parsed = readOnlyEnvSchema.safeParse(fromEnv);
  if (!parsed.success) {
    throw CoreError.badRequest(
      `ELEK_IO_READ_ONLY must be "true" or "false", got "${fromEnv}"`
    );
  }
  return parsed.data;
}

/**
 * Resolves the lowest level Core logs
 *
 * Precedence: the given level wins over the ELEK_IO_LOG_LEVEL
 * environment variable, which wins over the default `info`. An empty
 * or whitespace-only value counts as unset. A level Core does not
 * know throws rather than falling back, so a typo turns into a
 * message instead of silently leaving the logs as they were.
 */
export function resolveLogLevel(level?: LogLevel): LogLevel {
  if (level !== undefined) {
    return level;
  }
  const fromEnv = process.env['ELEK_IO_LOG_LEVEL']?.trim();
  if (!fromEnv) {
    return 'info';
  }
  const parsed = logLevelSchema.safeParse(fromEnv);
  if (!parsed.success) {
    throw CoreError.badRequest(
      `ELEK_IO_LOG_LEVEL must be "error", "warn", "info" or "debug", got "${fromEnv}"`
    );
  }
  return parsed.data;
}

/**
 * Resolves the content ref to provision
 *
 * Precedence: the ELEK_IO_CHANNEL environment variable wins over the
 * given ref, which wins over the default `release`. The
 * environment variable applies to every Project of a deployment, so
 * it only accepts channels, never exact versions. Versions are
 * per-Project decisions and belong into configuration. An empty or
 * whitespace-only value counts as unset.
 */
export function resolveContentRef(ref?: string): string {
  const fromEnv = process.env['ELEK_IO_CHANNEL']?.trim();
  if (fromEnv) {
    const channel = contentChannelSchema.safeParse(fromEnv);
    if (!channel.success) {
      throw CoreError.badRequest(
        `ELEK_IO_CHANNEL must be "release", "preview" or "draft", got "${fromEnv}". Pin exact versions per Project through the ref option instead.`
      );
    }
    return channel.data;
  }
  return ref?.trim() || contentChannelSchema.enum.release;
}

/**
 * Resolves the base URL of the elek.io Cloud API
 *
 * Precedence: the given URL wins over the ELEK_IO_CLOUD_URL environment
 * variable, which wins over the default `https://api.elek.io`. An empty
 * or whitespace-only value counts as unset. A trailing slash is dropped,
 * since a path is appended to this.
 *
 * Something that is not a URL throws rather than falling back, because
 * falling back would send a report to production on the strength of a
 * typo in a staging setup.
 */
export function resolveCloudUrl(url?: string): string {
  const fromArg = url?.trim();
  const fromEnv = process.env['ELEK_IO_CLOUD_URL']?.trim();
  const candidate = fromArg || fromEnv || 'https://api.elek.io';
  // The same rule the option is validated by, rather than a second one
  const parsed =
    elekIoCoreOptionsSchema.shape.cloud.shape.url.safeParse(candidate);
  if (!parsed.success) {
    throw CoreError.badRequest(
      `ELEK_IO_CLOUD_URL must be an http or https URL, got "${redactUrlCredentials(candidate)}"`
    );
  }
  return parsed.data.replace(/\/+$/, '');
}

/**
 * Resolves the URL pattern of elek.io Cloud's git hosts, or null when Core
 * installs no credential helper for them
 *
 * Precedence: the given pattern wins over the ELEK_IO_CLOUD_GIT_URL
 * environment variable, which wins over the pattern derived from the
 * resolved Cloud URL. An empty or whitespace-only value counts as unset. A
 * trailing slash is dropped, and git takes the rest as written. An empty or
 * whitespace-only Cloud URL leaves no zone to derive a pattern from, so the
 * pattern is null unless a value is set.
 */
export function resolveCloudGitUrl(
  gitUrl: string | undefined,
  cloudUrl: string
): string | null {
  const candidate =
    gitUrl?.trim() || process.env['ELEK_IO_CLOUD_GIT_URL']?.trim();
  if (!candidate) {
    return cloudUrl.trim() ? cloudGitUrlOf(cloudUrl) : null;
  }
  // The same rule the option is validated by, rather than a second one
  const parsed =
    elekIoCoreOptionsSchema.shape.cloud.shape.gitUrl.safeParse(candidate);
  if (!parsed.success || parsed.data === null) {
    throw CoreError.badRequest(
      `ELEK_IO_CLOUD_GIT_URL must be an http or https URL, got "${redactUrlCredentials(candidate)}"`
    );
  }
  return parsed.data.replace(/\/+$/, '');
}

/**
 * The URL pattern of elek.io Cloud's git hosts that the API's own URL
 * implies, or null when its host carries no `api.` label to replace.
 *
 * Only the zone is read: `https://api.<zone>` gives `https://*.git.<zone>`.
 * The API's scheme, port and path say nothing about the git hosts, so the
 * pattern is always https on the default port.
 *
 * @see ../../contributing/git-credentials.md
 */
export function cloudGitUrlOf(cloudUrl: string): string | null {
  const host = new URL(cloudUrl).hostname;
  const zone = host.startsWith('api.') ? host.slice('api.'.length) : '';
  if (zone === '' || zone.startsWith('.')) {
    return null;
  }
  return `https://*.git.${zone}`;
}

/**
 * Resolves the token git presents to every host but elek.io Cloud's, and
 * the username beside it, or null without a token
 *
 * Read from ELEK_IO_REMOTE_ACCESS_TOKEN and ELEK_IO_REMOTE_ACCESS_TOKEN_USER,
 * whose default is `x-access-token`. An empty or whitespace-only value
 * counts as unset.
 */
export function resolveRemoteAccessToken(): {
  token: string;
  user: string;
} | null {
  const token = process.env['ELEK_IO_REMOTE_ACCESS_TOKEN']?.trim();
  if (!token) {
    return null;
  }
  return {
    token,
    user:
      process.env['ELEK_IO_REMOTE_ACCESS_TOKEN_USER']?.trim() ||
      'x-access-token',
  };
}

/**
 * Resolves the bearer token Core starts with, or null for none
 *
 * Precedence: the given token wins over the ELEK_IO_CLOUD_TOKEN
 * environment variable. An empty or whitespace-only value counts as
 * unset. A value no HTTP header can carry throws, and the message never
 * repeats it, because it is a credential.
 */
export function resolveCloudToken(token?: string): string | null {
  if (token !== undefined) {
    return token;
  }
  const fromEnv = process.env['ELEK_IO_CLOUD_TOKEN']?.trim();
  if (!fromEnv) {
    return null;
  }
  const parsed = cloudTokenSchema.safeParse(fromEnv);
  if (!parsed.success) {
    throw CoreError.badRequest(
      'ELEK_IO_CLOUD_TOKEN must be printable ASCII with no whitespace'
    );
  }
  return parsed.data;
}

/**
 * Name of the marker file whose presence identifies a provisioned copy
 * of a Project. A dotfile, so the Project's gitignore covers it.
 */
export const PROVISIONED_MARKER = '.elek-provisioned';

/**
 * The `project.json` of the Project a folder holds.
 *
 * Takes the folder, because a clone being read and a provisioned copy being
 * verified both sit outside the data directory, while the Project the data
 * directory holds is the `projectFile` member below.
 */
export function projectFileIn(projectFolder: string): string {
  return Path.join(projectFolder, 'project.json');
}

/**
 * The `elek.contract.json` a theme's repository holds, in the folder given.
 *
 * A person names that folder on the CLI, and a read at a theme's tag checks
 * the file out into a scratch folder, so neither sits under the data
 * directory either.
 */
export function themeContractFileIn(folder: string): string {
  return Path.join(folder, CONTRACT_FILE_NAME);
}

/**
 * Where a build records what it wrote, resolved from the Astro project root
 * and never from `imageDir` or `publicDir`, so moving either neither moves
 * nor hides the record. One Assets loader per alias writes it.
 */
export function copiedAssetsFileIn(astroRoot: string, alias: string): string {
  return Path.join(astroRoot, 'src', 'elek', alias, 'copied-assets.json');
}

/**
 * Builds the often used paths, rooted at the given data directory. The three
 * `*In` members take a root of their own instead, and every returned function
 * only assembles a string, none of them touch disk.
 *
 * Two layout facts a caller would otherwise get wrong: `entries()` is the
 * Collection folder itself, because Entries are files inside it, and an Asset
 * has two paths, `assetFile()` for the metadata under `assets/` and `asset()`
 * for the binary under `lfs/`.
 *
 * @see ../../docs/storage-layout.md
 */
export function createPathTo(dataDir: string) {
  const pathTo = {
    tmp: Path.join(dataDir, 'tmp'),
    userFile: Path.join(dataDir, 'user.json'),
    logs: Path.join(dataDir, 'logs'),

    projects: Path.join(dataDir, 'projects'),
    project: (projectId: string): string => {
      return Path.join(pathTo.projects, projectId);
    },
    projectFile: (projectId: string): string => {
      return projectFileIn(pathTo.project(projectId));
    },
    projectProvisionedMarker: (projectId: string): string => {
      return Path.join(pathTo.project(projectId), PROVISIONED_MARKER);
    },

    lfs: (projectId: string): string => {
      return Path.join(pathTo.project(projectId), projectFolderSchema.enum.lfs);
    },

    components: (projectId: string): string => {
      return Path.join(
        pathTo.project(projectId),
        projectFolderSchema.enum.components
      );
    },
    component: (projectId: string, id: string) => {
      return Path.join(pathTo.components(projectId), id);
    },
    componentFile: (projectId: string, id: string) => {
      return Path.join(pathTo.component(projectId, id), 'component.json');
    },

    collections: (projectId: string): string => {
      return Path.join(
        pathTo.project(projectId),
        projectFolderSchema.enum.collections
      );
    },
    collection: (projectId: string, id: string) => {
      return Path.join(pathTo.collections(projectId), id);
    },
    collectionFile: (projectId: string, id: string) => {
      return Path.join(pathTo.collection(projectId, id), 'collection.json');
    },

    contracts: (projectId: string): string => {
      return Path.join(
        pathTo.project(projectId),
        projectFolderSchema.enum.contracts
      );
    },
    contract: (projectId: string, id: string) => {
      return Path.join(pathTo.contracts(projectId), id);
    },
    contractFile: (projectId: string, id: string) => {
      return Path.join(pathTo.contract(projectId, id), 'contract.json');
    },
    contractVersionFile: (projectId: string, id: string, version: string) => {
      return Path.join(pathTo.contract(projectId, id), `${version}.json`);
    },

    destinations: (projectId: string): string => {
      return Path.join(
        pathTo.project(projectId),
        projectFolderSchema.enum.destinations
      );
    },
    destination: (projectId: string, id: string) => {
      return Path.join(pathTo.destinations(projectId), id);
    },
    destinationFile: (projectId: string, id: string) => {
      return Path.join(pathTo.destination(projectId, id), 'destination.json');
    },

    entries: (projectId: string, collectionId: string): string => {
      return Path.join(pathTo.collection(projectId, collectionId));
    },
    entryFile: (projectId: string, collectionId: string, id: string) => {
      return Path.join(pathTo.entries(projectId, collectionId), `${id}.json`);
    },

    assets: (projectId: string): string => {
      return Path.join(
        pathTo.project(projectId),
        projectFolderSchema.enum.assets
      );
    },
    assetFile: (projectId: string, id: string): string => {
      return Path.join(pathTo.assets(projectId), `${id}.json`);
    },
    asset: (projectId: string, id: string, extension: string): string => {
      return Path.join(pathTo.lfs(projectId), `${id}.${extension}`);
    },
    tmpAsset: (id: string, commitHash: string, extension: string) => {
      return Path.join(pathTo.tmp, `${id}.${commitHash}.${extension}`);
    },

    // The three builders that take a root of their own, returned here too so
    // a caller holding a `PathTo` reaches every path Core builds
    projectFileIn,
    themeContractFileIn,
    copiedAssetsFileIn,
  };
  return pathTo;
}
export type PathTo = ReturnType<typeof createPathTo>;

/**
 * Narrows out null, undefined and strings holding nothing but whitespace, so a
 * `filter()` keeps only values worth passing on. Whitespace counts as empty
 * here, the same rule the ELEK_IO_ resolvers above read a value by.
 */
export function isNotEmpty<T>(value: T | null | undefined): value is T {
  if (value === null || value === undefined) {
    return false;
  }
  if (typeof value === 'string') {
    if (value.trim() === '') {
      return false;
    }
  }
  return true;
}

/**
 * Whether a caught error is Node's "no such file or directory".
 *
 * `fs` reports a missing path with an `ENOENT` code rather than a type, so
 * this is the one place that knows the shape. Callers turn it into the
 * `NotFound` that `docs/error-handling.md` promises.
 */
export function isFileNotFound(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    error.code === 'ENOENT'
  );
}

/**
 * Returns all folders of given path to a directory
 */
export async function folders(path: string): Promise<Fs.Dirent[]> {
  const dirents = await Fs.readdir(path, { withFileTypes: true });
  return dirents.filter((dirent) => {
    return dirent.isDirectory();
  });
}

/**
 * Returns all files of given path to a directory,
 * which can be filtered by extension
 */
export async function files(
  path: string,
  extension?: string
): Promise<Fs.Dirent[]> {
  const dirents = await Fs.readdir(path, { withFileTypes: true });
  return dirents.filter((dirent) => {
    if (extension && dirent.isFile() === true) {
      if (dirent.name.endsWith(extension)) {
        return true;
      }
      return false;
    }
    return dirent.isFile();
  });
}

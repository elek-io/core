import { z } from '@hono/zod-openapi';
import Fs from 'fs-extra';
import Path from 'node:path';
import { CoreError } from '../util/shared.js';

/**
 * A folder below the Astro project root, written the way `toRelativePosix`
 * writes one. No absolute path, no `..` segment and no backslash, so a
 * recorded folder cannot name one outside the project.
 */
const recordedFolderSchema = z
  .string()
  .refine((folder) => !folder.includes('\\'), {
    message: 'A folder is written with forward slashes',
  })
  .refine((folder) => !/^(\/|[a-zA-Z]:)/.test(folder), {
    message: 'A folder is relative to the Astro project root',
  })
  .refine((folder) => !folder.split('/').includes('..'), {
    message: 'A folder holds no ".." segment',
  });

/** A plain file name, so a recorded name cannot leave its folder either */
const recordedNameSchema = z
  .string()
  .min(1)
  .refine((name) => !name.includes('/') && !name.includes('\\'), {
    message: 'A file name holds no path separator',
  })
  .refine((name) => name !== '.' && name !== '..', {
    message: 'A file name names a file rather than a folder',
  });

const copiedFolderSchema = z.strictObject({
  folder: recordedFolderSchema,
  names: z.array(recordedNameSchema),
});

/**
 * What one build of one Project wrote into the site, per kind of Asset: the
 * folder it wrote into and the names it wrote there. A kind whose folder
 * cannot be expressed below the root is absent, which records nothing and
 * removes nothing.
 */
const copiedAssetsSchema = z.strictObject({
  images: copiedFolderSchema.optional(),
  files: copiedFolderSchema.optional(),
});
export type CopiedAssets = z.infer<typeof copiedAssetsSchema>;

/** The two kinds, in the order the record holds them */
const kinds = ['images', 'files'] as const;

/**
 * Where a build records what it wrote, resolved from the Astro project root
 * and never from `imageDir` or `publicDir`, so moving either neither moves
 * nor hides the record. One Assets loader per alias writes it.
 */
export function copiedAssetsPath(root: string, alias: string): string {
  return Path.join(root, 'src', 'elek', alias, 'copied-assets.json');
}

/**
 * What the last build of this Project recorded, and nothing for a build that
 * recorded nothing yet, which is the ordinary case on a fresh checkout.
 *
 * Throws `PreconditionFailed` for a record that is there and cannot be read,
 * holds no JSON or names a path outside a folder a build writes into, naming
 * the file and the two folders to delete, because guessing which files an
 * earlier build wrote would remove a file of the site's own.
 */
export async function readCopiedAssets(props: {
  path: string;
  alias: string;
  imageDir: string;
  publicDir: string;
}): Promise<CopiedAssets> {
  let held: unknown;
  try {
    held = await Fs.readJson(props.path);
  } catch (error) {
    if (isMissing(error)) {
      return {};
    }
    throw refuseRecord(props, error);
  }
  const parsed = copiedAssetsSchema.safeParse(held);
  if (parsed.success === false) {
    throw refuseRecord(props, parsed.error);
  }
  return parsed.data;
}

/**
 * Records what this build wrote, and only where that differs from what it
 * read, so a sync that copies and removes nothing writes nothing and `astro
 * dev` triggers no sync of its own.
 */
export async function writeCopiedAssets(props: {
  path: string;
  recorded: CopiedAssets;
  wrote: CopiedAssets;
}): Promise<boolean> {
  if (canonical(props.recorded) === canonical(props.wrote)) {
    return false;
  }
  await Fs.outputJson(props.path, props.wrote, { spaces: 2 });
  return true;
}

/**
 * The absolute paths an earlier build recorded that this one did not write,
 * which is what a sync removes. A recorded folder this build no longer writes
 * into is in there whole, so a changed `publicDir` takes its files with it.
 */
export function staleFilesOf(props: {
  root: string;
  recorded: CopiedAssets;
  wrote: CopiedAssets;
}): string[] {
  const written = new Set(pathsOf(props.root, props.wrote));
  return pathsOf(props.root, props.recorded).filter(
    (path) => !written.has(path)
  );
}

/** Every recorded name as an absolute path below the root */
function pathsOf(root: string, record: CopiedAssets): string[] {
  return kinds.flatMap((kind) => {
    const copied = record[kind];
    if (copied === undefined) {
      return [];
    }
    return copied.names.map((name) => Path.resolve(root, copied.folder, name));
  });
}

/**
 * The record as one string with its names in order, so two records compare
 * by what they hold rather than by the order their keys were written in.
 */
function canonical(record: CopiedAssets): string {
  return JSON.stringify(
    kinds.map((kind) => {
      const copied = record[kind];
      return copied === undefined
        ? null
        : [copied.folder, [...copied.names].toSorted()];
    })
  );
}

/** Whether the record is simply not there, which is no failure */
function isMissing(error: unknown): boolean {
  return (
    error !== null &&
    typeof error === 'object' &&
    'code' in error &&
    error.code === 'ENOENT'
  );
}

/** The refusal of a record a build cannot act on, naming the way out */
function refuseRecord(
  props: { path: string; alias: string; imageDir: string; publicDir: string },
  cause: unknown
): CoreError {
  return CoreError.preconditionFailed(
    `The record of the Assets copied for Project "${props.alias}" cannot be read: "${props.path}". Why is on the cause. Delete it together with "${props.imageDir}" and "${props.publicDir}", then build again.`,
    cause
  );
}

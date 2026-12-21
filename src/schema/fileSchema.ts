import { z } from '@hono/zod-openapi';
import { objectTypeSchema, uuidSchema } from './baseSchema.js';

/**
 * The envelope every object file shares, each of them carrying an
 * `objectType`. `user.json`, the log files and the copy of a Contract at one
 * version are not object files and do not extend it.
 *
 * No file carries the Core version that wrote it, `project.json` carries the
 * one version a Project has. `objectType` also carries `value`, which never
 * names a file of its own, it lives inside an Entry file.
 *
 * @see ../../docs/storage-layout.md
 */
export const baseFileSchema = z.object({
  /**
   * Set by the service writing the file, and it names the folder the file
   * lives in.
   */
  objectType: objectTypeSchema.readonly(),
  /**
   * The ID of the file
   *
   * The ID is part of the files name.
   */
  id: uuidSchema.readonly(),
  /**
   * The datetime of the file being created is set by the service of "objectType" while creating it
   */
  created: z.string().datetime().readonly(),
  /**
   * The datetime of the file being updated is set by the service of "objectType" while updating it
   */
  updated: z.string().datetime().nullable().readonly(),
});
export type BaseFile = z.infer<typeof baseFileSchema>;

export const fileReferenceSchema = z.object({
  id: uuidSchema,
  extension: z.string().optional(),
});
export type FileReference = z.infer<typeof fileReferenceSchema>;

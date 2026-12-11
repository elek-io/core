import { z } from '@hono/zod-openapi';
import { objectTypeSchema, slugSchema, uuidSchema } from './baseSchema.js';
import { baseFileSchema } from './fileSchema.js';

export const assetFileSchema = baseFileSchema.extend({
  objectType: z.literal(objectTypeSchema.enum.asset).readonly(),
  name: z.string().trim().min(1),
  /**
   * Unique within the Project, and the name of the Asset's file where it
   * leaves the Project, in a site and an export. Core never derives it from
   * the name, the caller gives it.
   */
  slug: slugSchema,
  description: z.string().trim().min(1),
  extension: z.string().readonly(),
  mimeType: z.string().readonly(),
  /**
   * Total size in bytes
   */
  size: z.number().readonly(),
});
export type AssetFile = z.infer<typeof assetFileSchema>;

export const assetSchema = assetFileSchema
  .extend({
    /**
     * Absolute path on this filesystem
     */
    absolutePath: z.string().readonly(),
  })
  .openapi('Asset');
export type Asset = z.infer<typeof assetSchema>;

export const assetHistorySchema = z.strictObject({
  id: uuidSchema.readonly(),
  projectId: uuidSchema.readonly(),
});
export type AssetHistoryProps = z.infer<typeof assetHistorySchema>;

export const assetExportSchema = assetSchema.extend({});
export type AssetExport = z.infer<typeof assetExportSchema>;

export const createAssetSchema = assetFileSchema
  .pick({
    name: true,
    slug: true,
    description: true,
  })
  .extend({
    projectId: uuidSchema.readonly(),
    /**
     * The file to add as a new Asset. `create()` copies it into the Project
     * and leaves the source where it is, deriving `extension`, `mimeType`
     * and `size` from it, so an unrecognized type throws `BadRequest`.
     */
    filePath: z.string().readonly(),
  })
  .strict();
export type CreateAssetProps = z.infer<typeof createAssetSchema>;

export const readAssetSchema = assetFileSchema
  .pick({
    id: true,
  })
  .extend({
    projectId: uuidSchema.readonly(),
    commitHash: z.string().optional().readonly(),
  })
  .strict();
export type ReadAssetProps = z.infer<typeof readAssetSchema>;

export const saveAssetSchema = assetFileSchema
  .pick({
    id: true,
  })
  .extend({
    projectId: uuidSchema.readonly(),
    filePath: z.string().readonly(),
    commitHash: z.string().optional().readonly(),
  })
  .strict();
export type SaveAssetProps = z.infer<typeof saveAssetSchema>;

export const updateAssetSchema = assetFileSchema
  .pick({
    id: true,
    name: true,
    slug: true,
    description: true,
  })
  .extend({
    projectId: uuidSchema.readonly(),
    /**
     * Passing it replaces the binary and re-derives `extension`, `mimeType`
     * and `size`. Omitting it updates the metadata alone and leaves the
     * current binary in place.
     */
    newFilePath: z.string().readonly().optional(),
  })
  .strict();
export type UpdateAssetProps = z.infer<typeof updateAssetSchema>;

export const deleteAssetSchema = assetFileSchema
  .pick({
    id: true,
    extension: true,
  })
  .extend({
    projectId: uuidSchema.readonly(),
  })
  .strict();
export type DeleteAssetProps = z.infer<typeof deleteAssetSchema>;

export const migrateAssetSchema = z.looseObject(
  assetFileSchema.pick({ id: true, coreVersion: true }).shape
);
export type MigrateAssetProps = z.infer<typeof migrateAssetSchema>;

export const countAssetsSchema = z.strictObject({
  projectId: uuidSchema.readonly(),
});
export type CountAssetsProps = z.infer<typeof countAssetsSchema>;

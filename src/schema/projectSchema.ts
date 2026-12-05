import { z } from '@hono/zod-openapi';
import { assetExportSchema } from './assetSchema.js';
import {
  objectTypeSchema,
  supportedLanguageSchema,
  uuidSchema,
  versionSchema,
} from './baseSchema.js';
import { collectionExportSchema } from './collectionSchema.js';
import { componentExportSchema } from './componentSchema.js';
import { baseFileSchema } from './fileSchema.js';
import { gitCommitSchema, gitSwitchOptionsSchema } from './gitSchema.js';

export const projectSettingsSchema = z.object({
  language: z
    .object({
      default: supportedLanguageSchema,
      supported: z
        .array(supportedLanguageSchema)
        .nonempty()
        .check((ctx) => {
          if (new Set(ctx.value).size !== ctx.value.length) {
            ctx.issues.push({
              code: 'custom',
              message: 'Supported languages must not contain duplicates',
              input: ctx.value,
            });
          }
        }),
    })
    .check((ctx) => {
      if (!ctx.value.supported.includes(ctx.value.default)) {
        ctx.issues.push({
          code: 'custom',
          message: 'Default language must be one of the supported languages',
          input: ctx.value.default,
          path: ['default'],
        });
      }
    }),
});
export type ProjectSettings = z.infer<typeof projectSettingsSchema>;

/**
 * The value is validated non-empty and duplicate-free, so index 0 is always a
 * language and a `.find()` over it never has to guard for an empty tuple.
 */
export type ProjectLanguages = ProjectSettings['language']['supported'];

export const projectFolderSchema = z.enum([
  'assets',
  'collections',
  'components',
  'lfs',
  // 'logs',
  // 'public',
  // 'theme',
]);
export type ProjectFolder = z.infer<typeof projectFolderSchema>;

export const projectBranchSchema = z.enum(['main', 'draft']);
export type ProjectBranch = z.infer<typeof projectBranchSchema>;

/**
 * A Project's name, 1 to 200 long after trimming, counted in Unicode code
 * points, so an emoji counts once. elek.io Cloud caps a name at the same
 * 200, counted in UTF-16 code units, so it can still refuse one of 200 that
 * holds an emoji
 */
export const projectNameSchema = z.string().trim().min(1).max(200);

/**
 * A Project's description, 1 to 500 long after trimming, counted like a name.
 * A plain string rather than a translatable one, like the name
 *
 * @see ../../contributing/cloud-projects.md
 */
export const projectDescriptionSchema = z.string().trim().min(1).max(500);

export const projectFileSchema = baseFileSchema.extend({
  objectType: z.literal(objectTypeSchema.enum.project).readonly(),
  name: projectNameSchema,
  description: projectDescriptionSchema,
  version: versionSchema,
  settings: projectSettingsSchema,
});
export type ProjectFile = z.infer<typeof projectFileSchema>;

export const projectSchema = projectFileSchema
  .extend({
    remoteOriginUrl: z.string().nullable().openapi({
      description: 'URL of the remote Git repository',
    }),
    isProvisioned: z.boolean().openapi({
      description:
        'True if this local copy is a provisioned copy, kept in sync with the remote by provisioning and not meant for editing. False for a working copy.',
    }),
  })
  .openapi('Project');
export type Project = z.infer<typeof projectSchema>;

export const projectHistorySchema = z.object({
  id: uuidSchema.readonly(),
});
export type ProjectHistoryProps = z.infer<typeof projectHistorySchema>;

export const projectHistoryResultSchema = z.object({
  history: z.array(gitCommitSchema).openapi({
    description: 'Commit history of this Project',
  }),
  fullHistory: z.array(gitCommitSchema).openapi({
    description:
      'Full commit history of this Project including all Assets, Collections, Entries and other files',
  }),
});
export type ProjectHistoryResult = z.infer<typeof projectHistoryResultSchema>;

export const migrateProjectSchema = z.looseObject(
  projectFileSchema.pick({ id: true, coreVersion: true }).shape
);
export type MigrateProjectProps = z.infer<typeof migrateProjectSchema>;

export const projectExportSchema = projectSchema.extend({
  assets: z.array(assetExportSchema),
  collections: z.array(collectionExportSchema),
  components: z.array(componentExportSchema),
});
export type ProjectExport = z.infer<typeof projectExportSchema>;

export const createProjectSchema = projectSchema.pick({
  name: true,
  description: true,
  settings: true,
});
export type CreateProjectProps = z.infer<typeof createProjectSchema>;

export const readProjectSchema = z.object({
  id: uuidSchema.readonly(),
  commitHash: z.string().optional().readonly(),
});
export type ReadProjectProps = z.infer<typeof readProjectSchema>;

export const updateProjectSchema = projectSchema.pick({
  id: true,
  name: true,
  description: true,
  settings: true,
});
export type UpdateProjectProps = z.infer<typeof updateProjectSchema>;

export const upgradeProjectSchema = z.object({
  id: uuidSchema.readonly(),
  /**
   * Force the upgrade even if the Project is up-to-date
   */
  force: z.boolean().optional(),
});
export type UpgradeProjectProps = z.infer<typeof upgradeProjectSchema>;

export const deleteProjectSchema = readProjectSchema.extend({
  force: z.boolean().optional(),
});
export type DeleteProjectProps = z.infer<typeof deleteProjectSchema>;

export const cloneProjectSchema = z.object({
  url: z.string(),
});
export type CloneProjectProps = z.infer<typeof cloneProjectSchema>;

/**
 * The channels provisioning can follow
 *
 * `release` is the latest Release, `preview` the latest preview Release,
 * `draft` the tip of the draft branch. A channel name is Project-independent,
 * unlike a version pin, which is what makes `ELEK_IO_CHANNEL` safe to set
 * deployment-wide.
 *
 * Resolving one can still fail per Project: `release` and `preview` throw
 * `PreconditionFailed` when nothing has been published, and `draft` throws
 * `NotFound` when the remote has no `draft` branch.
 */
export const contentChannelSchema = z.enum(['release', 'preview', 'draft']);
export type ContentChannel = z.infer<typeof contentChannelSchema>;

/**
 * The content state to provision: a channel or an exact Release version
 */
export const contentRefSchema = z.union([contentChannelSchema, versionSchema]);
export type ContentRef = z.infer<typeof contentRefSchema>;

export const provisionProjectSchema = z.object({
  id: uuidSchema,
  /**
   * The remote repository URL to provision from
   */
  url: z.string().trim().min(1),
  /**
   * The content state to provision: a channel (`release`,
   * `preview`, `draft`) or an exact Release version
   *
   * @default 'release'
   */
  ref: contentRefSchema.optional(),
});
export type ProvisionProjectProps = z.infer<typeof provisionProjectSchema>;

/**
 * Where the provisioned content of a run came from
 *
 * `remote` is the normal path, the copy was fetched. `local-pin` is
 * an exact version the copy already held, so the network was skipped.
 * `local-fallback` is an unreachable remote the copy stood in for.
 * `local-managed` is a working copy of another application, left
 * untouched.
 */
export type ProvisionSource =
  'remote' | 'local-pin' | 'local-fallback' | 'local-managed';

export interface ProvisionResult {
  project: Project;
  /** Where the content came from */
  source: ProvisionSource;
  /**
   * Loud warning that the content may be outdated, non-null exactly
   * when source is `local-fallback`
   */
  warning: string | null;
}

export const listBranchesProjectSchema = z.object({
  id: uuidSchema.readonly(),
});
export type ListBranchesProjectProps = z.infer<
  typeof listBranchesProjectSchema
>;

export const currentBranchProjectSchema = z.object({
  id: uuidSchema.readonly(),
});
export type CurrentBranchProjectProps = z.infer<
  typeof currentBranchProjectSchema
>;

export const switchBranchProjectSchema = z.object({
  id: uuidSchema.readonly(),
  branch: z.string(),
  options: gitSwitchOptionsSchema.optional(),
});
export type SwitchBranchProjectProps = z.infer<
  typeof switchBranchProjectSchema
>;

export const getRemoteOriginUrlProjectSchema = z.object({
  id: uuidSchema.readonly(),
});
export type GetRemoteOriginUrlProjectProps = z.infer<
  typeof getRemoteOriginUrlProjectSchema
>;

export const setRemoteOriginUrlProjectSchema = z.object({
  id: uuidSchema.readonly(),
  url: z.string(),
});
export type SetRemoteOriginUrlProjectProps = z.infer<
  typeof setRemoteOriginUrlProjectSchema
>;

export const removeRemoteOriginProjectSchema = z.object({
  id: uuidSchema.readonly(),
});
export type RemoveRemoteOriginProjectProps = z.infer<
  typeof removeRemoteOriginProjectSchema
>;

export const getChangesProjectSchema = z.object({
  id: uuidSchema.readonly(),
});
export type GetChangesProjectProps = z.infer<typeof getChangesProjectSchema>;

export const synchronizeProjectSchema = z.object({
  id: uuidSchema.readonly(),
});
export type SynchronizeProjectProps = z.infer<typeof synchronizeProjectSchema>;

export const searchProjectSchema = z.object({
  id: uuidSchema.readonly(),
  query: z.string(),
  language: supportedLanguageSchema,
  type: z.array(objectTypeSchema).optional(),
});
export type SearchProjectProps = z.infer<typeof searchProjectSchema>;

import { z } from '@hono/zod-openapi';
import {
  objectTypeSchema,
  slugSchema,
  partialTranslatableStringSchema,
  uuidSchema,
} from './baseSchema.js';
import { valueSchema } from './valueSchema.js';
import {
  fieldDefinitionSchema,
  fieldDefinitionSlugUniquenessSuperRefinement,
  forbidUniqueAndSlugInComponentSuperRefinement,
} from './fieldSchema.js';
import { baseFileSchema } from './fileSchema.js';

export const componentFileSchema = baseFileSchema.extend({
  objectType: z.literal(objectTypeSchema.enum.component).readonly(),
  name: partialTranslatableStringSchema,
  slug: slugSchema,
  description: partialTranslatableStringSchema.nullable(),
  fieldDefinitions: z
    .array(fieldDefinitionSchema)
    .superRefine(fieldDefinitionSlugUniquenessSuperRefinement)
    .superRefine(forbidUniqueAndSlugInComponentSuperRefinement),
});
export type ComponentFile = z.infer<typeof componentFileSchema>;

export const componentSchema = componentFileSchema.openapi('Component');
export type Component = z.infer<typeof componentSchema>;

/**
 * Lookup context derived from a project's full Component list. Consumers that
 * walk the Component graph (CLI/Astro generators) build this once and pass it
 * down so the map and id list aren't recomputed per recursion.
 */
export interface ComponentsContext {
  componentMap: ReadonlyMap<string, Component>;
  allIds: readonly string[];
}

/**
 * Snapshot of a Project's Component graph, built once and passed down so the
 * map and the id list are not recomputed per recursion.
 *
 * Pass the Project's complete Component list. `resolveOfComponents` reads an
 * empty `ofComponents` on a dynamic field as every Component in the Project
 * and answers that from `allIds`, so a filtered list silently narrows what
 * such a field resolves to.
 *
 * Pure and non-throwing, and stale as soon as a Component changes.
 */
export function makeComponentsContext(
  components: readonly Component[]
): ComponentsContext {
  return {
    componentMap: new Map(components.map((c) => [c.id, c])),
    allIds: components.map((c) => c.id),
  };
}

export const componentHistorySchema = z.strictObject({
  id: uuidSchema.readonly(),
  projectId: uuidSchema.readonly(),
});
export type ComponentHistoryProps = z.infer<typeof componentHistorySchema>;

export const componentExportSchema = componentSchema.extend({});
export type ComponentExport = z.infer<typeof componentExportSchema>;

export const createComponentSchema = componentFileSchema
  .omit({
    id: true,
    objectType: true,
    coreVersion: true,
    created: true,
    updated: true,
  })
  .extend({
    projectId: uuidSchema.readonly(),
  })
  .strict();
export type CreateComponentProps = z.infer<typeof createComponentSchema>;

export const readComponentSchema = z.strictObject({
  id: uuidSchema.readonly(),
  projectId: uuidSchema.readonly(),
  commitHash: z.string().optional().readonly(),
});
export type ReadComponentProps = z.infer<typeof readComponentSchema>;

export const readBySlugComponentSchema = z.strictObject({
  slug: slugSchema,
  projectId: uuidSchema.readonly(),
  commitHash: z.string().optional().readonly(),
});
export type ReadBySlugComponentProps = z.infer<
  typeof readBySlugComponentSchema
>;

/**
 * A Component update, plus the two answers its cascade can ask for.
 *
 * `resolutions` is keyed by the Entry's id, then the Component item's id,
 * then the field's slug, which is what each issue names, so a corrected
 * Value lands in the item that raised it. A Collection update keys them by
 * the Entry's id and the field's slug alone, because no Collection issue
 * belongs to an item.
 *
 * @see ../../docs/schema-changes.md
 */
export const updateComponentSchema = componentFileSchema
  .pick({
    id: true,
    name: true,
    slug: true,
    description: true,
    fieldDefinitions: true,
  })
  .extend({
    projectId: uuidSchema.readonly(),
    resolutions: z
      .record(
        uuidSchema,
        z.record(uuidSchema, z.record(slugSchema, valueSchema))
      )
      .optional(),
    acceptedContentLoss: z.array(uuidSchema).optional(),
  })
  .strict();
export type UpdateComponentProps = z.infer<typeof updateComponentSchema>;

export const deleteComponentSchema = readComponentSchema.extend({});
export type DeleteComponentProps = z.infer<typeof deleteComponentSchema>;

export const countComponentsSchema = z.strictObject({
  projectId: uuidSchema.readonly(),
});
export type CountComponentsProps = z.infer<typeof countComponentsSchema>;

export const migrateComponentSchema = z.looseObject(
  componentFileSchema.pick({ id: true, coreVersion: true }).shape
);
export type MigrateComponentProps = z.infer<typeof migrateComponentSchema>;

export const resolveComponentIdSchema = z.strictObject({
  projectId: uuidSchema.readonly(),
  idOrSlug: z.string(),
});
export type ResolveComponentIdProps = z.infer<typeof resolveComponentIdSchema>;

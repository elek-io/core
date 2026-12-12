import { z } from '@hono/zod-openapi';
import { supportedLanguageSchema, uuidSchema } from './baseSchema.js';
import { gitSignatureSchema } from './gitSchema.js';

export const userTypeSchema = z.enum(['local', 'cloud']);

export const baseUserSchema = gitSignatureSchema.extend({
  /**
   * Capped here rather than on the git signature, which also reads the
   * authors of commits nobody made through Core. elek.io Cloud holds an
   * account and a report to the same caps
   */
  name: gitSignatureSchema.shape.name
    .max(256)
    .regex(/^[^\p{Cc}]+$/u, 'Name must not contain control characters'),
  email: z.email().max(254),
  userType: userTypeSchema,
  language: supportedLanguageSchema,
  /**
   * The elek.io account this User signed in with, or null if they have not
   *
   * Narrowed by each kind below, the same way `userType` is: a local User's
   * is always null and a Cloud User's is always set, so a User whose kind
   * and account disagree is not a shape anything can hold. The key is there
   * either way, so reading it never needs the kind checked first.
   */
  id: uuidSchema.nullable(),
});
export type BaseUser = z.infer<typeof baseUserSchema>;

export const localUserSchema = baseUserSchema.extend({
  userType: z.literal(userTypeSchema.enum.local),
  id: z.null(),
});
export type LocalUser = z.infer<typeof localUserSchema>;

export const cloudUserSchema = baseUserSchema.extend({
  userType: z.literal(userTypeSchema.enum.cloud),
  id: uuidSchema,
});
export type CloudUser = z.infer<typeof cloudUserSchema>;

export const userSettingsSchema = z.object({
  localApi: z.object({
    /**
     * Whether the local API should be started automatically. Stored for
     * elek.io clients to act on (elek.io Desktop auto-starts the local API on
     * launch). Core itself does not act on this flag.
     */
    isEnabled: z.boolean(),
    /**
     * The port the local API should use. Stored for elek.io clients to read,
     * Core never does. `core.api.start(port)` takes the port as an argument.
     */
    port: z.number(),
  }),
});
export type UserSettings = z.infer<typeof userSettingsSchema>;

/**
 * The two shapes a User has, each named once, so what `user.json` holds and
 * what `core.user.set()` takes cannot drift apart
 */
const localUserFileShapeSchema = localUserSchema.extend(
  userSettingsSchema.shape
);
const cloudUserFileShapeSchema = cloudUserSchema.extend(
  userSettingsSchema.shape
);

export const userFileSchema = z.union([
  localUserFileShapeSchema,
  cloudUserFileShapeSchema,
]);
export type UserFile = z.infer<typeof userFileSchema>;

export const userSchema = userFileSchema;
export type User = z.infer<typeof userSchema>;

/**
 * What `core.user.set()` takes: the same two shapes `user.json` holds, each
 * refusing a key it does not name, so a misspelled one fails instead of
 * being dropped.
 *
 * Discriminated on `userType`, so a refusal names what is wrong with the
 * kind the caller sent rather than with both kinds. `userFileSchema` above
 * stays non-strict, because it reads a file rather than a call, and a file
 * an older Core wrote can carry a key this one does not know.
 */
export const setUserSchema = z.discriminatedUnion('userType', [
  localUserFileShapeSchema.strict(),
  cloudUserFileShapeSchema.strict(),
]);
export type SetUserProps = z.infer<typeof setUserSchema>;

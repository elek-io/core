import { z } from 'zod';
import {
  supportedLanguageSchema,
  uuidSchema,
  versionSchema,
} from './baseSchema.js';
import { contractNameSchema } from './contractSchema.js';
import { destinationTypeSchema } from './destinationSchema.js';
import { contentRefSchema } from './projectSchema.js';

const outDirSchema = z.string().default('./.elek.io');
const languageSchema = z.enum(['ts', 'js']).default('ts');
const formatSchema = z.enum(['esm', 'cjs']).default('esm');
const targetSchema = z
  .enum([
    'es3',
    'es5',
    'es6',
    'es2015',
    'es2016',
    'es2017',
    'es2018',
    'es2019',
    'es2020',
    'es2021',
    'es2022',
    'es2023',
    'es2024',
    'esnext',
  ])
  .default('es2020');
const projectsSchema = z
  .string()
  .default('all')
  .transform((value) => {
    if (value === 'all') {
      return 'all';
    }

    return value.split(',').map((v) => uuidSchema.parse(v.trim()));
  });
const generateApiClientOptionsSchema = z.object({
  watch: z.boolean().default(false),
});
const exportProjectsOptionsSchema = generateApiClientOptionsSchema.extend({
  watch: z.boolean().default(false),
});

export const generateApiClientSchema = z.object({
  outDir: outDirSchema,
  language: languageSchema,
  format: formatSchema,
  target: targetSchema,
  options: generateApiClientOptionsSchema,
});
export type GenerateApiClientProps = z.infer<typeof generateApiClientSchema>;

const portSchema = z
  .string()
  .default('31310')
  .transform((value, context) => {
    try {
      const parsed = parseInt(value);

      return parsed;
    } catch (_error) {
      context.addIssue({
        code: 'custom',
        message: 'Invalid port number',
        input: value,
      });

      // this is a special constant with type `never`
      // returning it lets you exit the transform without impacting the inferred return type
      return z.NEVER;
    }
  });

export const apiStartSchema = z.object({
  port: portSchema,
});
export type ApiStartProps = z.infer<typeof apiStartSchema>;

const generateTypesOptionsSchema = z.object({
  watch: z.boolean().default(false),
});

export const generateTypesSchema = z.object({
  outDir: outDirSchema,
  language: languageSchema,
  projects: projectsSchema,
  options: generateTypesOptionsSchema,
});
export type GenerateTypesProps = z.infer<typeof generateTypesSchema>;

export const exportSchema = z.object({
  outDir: outDirSchema,
  projects: projectsSchema,
  template: z.enum(['nested', 'separate']).default('nested'),
  options: exportProjectsOptionsSchema,
});
export type ExportProps = z.infer<typeof exportSchema>;

export const provisionSchema = z.object({
  /**
   * The ID of the Project to provision
   */
  project: uuidSchema,
  /**
   * The remote repository URL to provision from
   */
  url: z.string().trim().min(1),
  /**
   * The content state to provision: a channel or an exact Release
   * version, overridden by the ELEK_IO_CHANNEL environment variable
   *
   * @default 'release'
   */
  ref: contentRefSchema.optional(),
});
export type ProvisionProps = z.infer<typeof provisionSchema>;

export const exportContractSchema = z.object({
  /**
   * The ID of the Project to write the Contract of
   */
  project: uuidSchema,
  outDir: z.string().default('.'),
  /**
   * Kept from the Contract already at the path when left out, which the
   * first run has none of
   */
  name: contractNameSchema.optional(),
  /**
   * Given on every run, because a Project never rewrites the copy of a
   * version it keeps, so a changed Contract is a new version
   */
  version: versionSchema,
  /**
   * Kept from the Contract already at the path when left out, which the
   * first run has none of
   */
  destinationType: destinationTypeSchema.optional(),
  /**
   * Each part of the author kept from the Contract already at the path when
   * left out, so a run changes one of them and keeps the rest
   */
  authorName: z.string().trim().min(1).optional(),
  authorEmail: z.string().trim().min(1).optional(),
  authorUrl: z.string().trim().min(1).optional(),
  /**
   * Set in `descriptionLanguage`, which is required with it, while every
   * other language stays as the Contract already at the path states it
   */
  description: z.string().trim().min(1).optional(),
  descriptionLanguage: supportedLanguageSchema.optional(),
});
export type ExportContractProps = z.infer<typeof exportContractSchema>;

export const importContractSchema = z.object({
  /**
   * The directory holding the `elek.contract.json` to import, which is the
   * theme's repository
   */
  dir: z.string().default('.'),
  defaultLanguage: supportedLanguageSchema,
  /**
   * The Contract's name when left out
   */
  name: z.string().trim().min(1).optional(),
  /**
   * The Contract's name and version when left out
   */
  description: z.string().trim().min(1).optional(),
});
export type ImportContractProps = z.infer<typeof importContractSchema>;

export const websiteAddSchema = z.object({
  /**
   * The ID of the Project to add the website to
   */
  project: uuidSchema,
  name: z.string().trim().min(1).max(128),
  /**
   * The git address of the theme the website runs on
   */
  theme: z.string().trim().min(1),
  /**
   * The newest version the theme tagged when left out
   */
  version: versionSchema.optional(),
});
export type WebsiteAddProps = z.infer<typeof websiteAddSchema>;

export const websiteUpdateSchema = z.object({
  /**
   * The ID of the Project the website belongs to
   */
  project: uuidSchema,
  /**
   * The name of the website, or its ID
   */
  name: z.string().trim().min(1).max(128),
  /**
   * The newest version the theme tagged when left out
   */
  version: versionSchema.optional(),
  /**
   * The version that waits, which another version replaces. Required while
   * one waits
   */
  replacing: versionSchema.optional(),
});
export type WebsiteUpdateProps = z.infer<typeof websiteUpdateSchema>;

export const websiteMoveSchema = z.object({
  /**
   * The ID of the Project the website belongs to
   */
  project: uuidSchema,
  /**
   * The name of the website, or its ID
   */
  name: z.string().trim().min(1).max(128),
  /**
   * The git address the theme moved to
   */
  theme: z.string().trim().min(1),
});
export type WebsiteMoveProps = z.infer<typeof websiteMoveSchema>;

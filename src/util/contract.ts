import {
  contractCoreVersionSchema,
  contractSchema,
  flattenFieldDefinitions,
  type CollectionFile,
  type ComponentFile,
  type Contract,
  type ContractCopy,
  type ContractFile,
  type ContractOrigin,
  type FieldDefinition,
  type FieldDefinitionOrGroup,
  type KeptContract,
  type PaginatedList,
  type SupportedLanguage,
  type Uuid,
} from '../schema/index.js';
import { compareCoreVersion, versionSkewError } from './coreVersion.js';
import { CoreError } from './shared.js';
import { keysOf } from './typedObject.js';
import { refuseUnreadable } from './unreadable.js';

/** A Collection or Component a Contract names but does not hold */
export interface MissingContractReference {
  objectType: 'collection' | 'component';
  /** The id the field definition names */
  id: Uuid;
  /** The Collection or Component holding the field definition */
  referencedBy: Uuid;
  fieldDefinitionId: Uuid;
}

/**
 * Every Collection and Component the given field definitions name, through
 * an `entry` or `markdown` field's `ofCollections` and a `dynamic` field's
 * `ofComponents`.
 *
 * An empty list on either means every Collection or Component of the
 * Project, so it names none in particular and yields nothing.
 */
export function referencedIdsOf(fieldDefinitions: FieldDefinition[]): {
  collections: Map<Uuid, Uuid>;
  components: Map<Uuid, Uuid>;
} {
  const collections = new Map<Uuid, Uuid>();
  const components = new Map<Uuid, Uuid>();
  for (const fieldDefinition of fieldDefinitions) {
    if ('ofCollections' in fieldDefinition) {
      for (const id of fieldDefinition.ofCollections) {
        collections.set(id, fieldDefinition.id);
      }
    }
    if ('ofComponents' in fieldDefinition) {
      for (const id of fieldDefinition.ofComponents) {
        components.set(id, fieldDefinition.id);
      }
    }
  }
  return { collections, components };
}

/**
 * Every Collection and Component the Contract's own Collections and
 * Components name and the Contract does not hold, so exporting one refuses
 * instead of writing a Contract whose references lead nowhere.
 *
 * Empty for a Contract whose references are closed, which is what a Contract
 * exported from a Project with no dangling reference yields.
 */
export function missingContractReferences(props: {
  collections: readonly CollectionFile[];
  components: readonly ComponentFile[];
}): MissingContractReference[] {
  const collectionIds = new Set(props.collections.map(({ id }) => id));
  const componentIds = new Set(props.components.map(({ id }) => id));
  const missing: MissingContractReference[] = [];

  const holders: Array<{ id: Uuid; fieldDefinitions: FieldDefinition[] }> = [
    ...props.collections.map((collection) => ({
      id: collection.id,
      fieldDefinitions: flattenFieldDefinitions(collection.fieldDefinitions),
    })),
    ...props.components.map((component) => ({
      id: component.id,
      fieldDefinitions: component.fieldDefinitions,
    })),
  ];

  for (const holder of holders) {
    const referenced = referencedIdsOf(holder.fieldDefinitions);
    for (const [id, fieldDefinitionId] of referenced.collections) {
      if (collectionIds.has(id) === false) {
        missing.push({
          objectType: 'collection',
          id,
          referencedBy: holder.id,
          fieldDefinitionId,
        });
      }
    }
    for (const [id, fieldDefinitionId] of referenced.components) {
      if (componentIds.has(id) === false) {
        missing.push({
          objectType: 'component',
          id,
          referencedBy: holder.id,
          fieldDefinitionId,
        });
      }
    }
  }

  return missing;
}

/** A translatable text of a Contract, which may leave a language out */
type Translated = Partial<Record<SupportedLanguage, string>> | null;

/**
 * Every language the names, descriptions and labels of a Contract's
 * Collections and Components carry, in the order they first appear, which is
 * what a Project made from it supports.
 *
 * The Contract's own description is left out, so an import never adds a
 * language to a Project only for what the theme says about itself.
 */
export function contractLanguages(contract: Contract): SupportedLanguage[] {
  const texts: Translated[] = [];
  const ofFields = (fields: readonly FieldDefinitionOrGroup[]): void => {
    for (const field of fields) {
      texts.push(field.label, field.description);
      if ('isGroup' in field) {
        ofFields(field.fieldDefinitions);
      } else if ('options' in field) {
        texts.push(...field.options.map(({ label }) => label));
      }
    }
  };
  for (const collection of contract.collections) {
    texts.push(
      collection.name.singular,
      collection.name.plural,
      collection.description
    );
    ofFields(collection.fieldDefinitions);
  }
  for (const component of contract.components) {
    texts.push(component.name, component.description);
    ofFields(component.fieldDefinitions);
  }

  const languages = new Set<SupportedLanguage>();
  for (const text of texts) {
    for (const language of keysOf(text ?? {})) {
      languages.add(language);
    }
  }
  return [...languages];
}

/**
 * Why a Contract cannot become a Project's own Collections and Components,
 * or null when it can: two Collections or two Components under one id, or
 * under one slug, which a Project holds once. Names ids only, because a slug
 * is what the theme's author typed.
 */
export function classifyContractDuplicates(
  contract: Contract
): CoreError | null {
  const twice = (
    objectType: 'Collections' | 'Components',
    keyed: ReadonlyArray<{ id: Uuid; key: string }>
  ): string[] => {
    const firstByKey = new Map<string, Uuid>();
    const found: string[] = [];
    for (const { id, key } of keyed) {
      const first = firstByKey.get(key);
      if (first === undefined) {
        firstByKey.set(key, id);
      } else {
        found.push(
          first === id
            ? `${objectType} "${id}" twice`
            : `${objectType} "${first}" and "${id}" under one slug`
        );
      }
    }
    return found;
  };
  const found = [
    ...twice(
      'Collections',
      contract.collections.map(({ id }) => ({ id, key: `id ${id}` }))
    ),
    ...twice(
      'Collections',
      contract.collections.map(({ id, slug }) => ({
        id,
        key: `slug ${slug.plural}`,
      }))
    ),
    ...twice(
      'Components',
      contract.components.map(({ id }) => ({ id, key: `id ${id}` }))
    ),
    ...twice(
      'Components',
      contract.components.map(({ id, slug }) => ({ id, key: `slug ${slug}` }))
    ),
  ];
  if (found.length === 0) {
    return null;
  }
  return CoreError.badRequest(
    `The Contract holds ${found.join(', ')}, which a Project holds once. Give each its own id and slug.`
  );
}

/**
 * Throws while this Core does not read the Contract: `BadRequest` naming the
 * step that writes a Core version for one that names none, `VersionSkew` for
 * one a newer major or minor exported, and `BadRequest` naming the hand edit
 * that writes a Destination type for one that states none, which every
 * Contract exported before that key does. That one carries every other issue
 * of the Contract's own schema, so one edit answers all of them.
 *
 * `source` opens the message, such as `The file at "<path>"`. Anything that
 * is no object at all is left to the full parse to refuse.
 */
export function assertContractOpens(contract: unknown, source: string): void {
  if (typeof contract !== 'object' || contract === null) {
    return;
  }
  const parsed = contractCoreVersionSchema.safeParse(contract);
  if (parsed.success === false) {
    throw CoreError.badRequest(
      `${source} names no Core version of its own. Export the Contract again with "elek export:contract", commit it and tag that version again.`
    );
  }
  const comparison = compareCoreVersion(parsed.data.coreVersion);
  if (comparison === 'newer') {
    throw versionSkewError({
      what: source,
      version: parsed.data.coreVersion,
      comparison,
    });
  }
  // Presence alone, so a type Core does not know is refused by the Contract's
  // own schema, which names what it takes
  if ('destinationType' in contract === false) {
    // With everything else the schema refuses, because the theme commits and
    // tags that version again once rather than once per problem
    const whole = contractSchema.safeParse(contract);
    const other = whole.success
      ? []
      : whole.error.issues.filter(({ path }) => path[0] !== 'destinationType');
    throw CoreError.badRequest(
      `${source} states no Destination type. Write "destinationType": "website" into it, with "author": null and "description": null for the ones the theme leaves out, then commit it and tag that version again.${
        other.length === 0
          ? ''
          : ` It is no Contract either: ${JSON.stringify(other, null, 2)}`
      }`,
      whole.success ? undefined : whole.error
    );
  }
}

/**
 * The Contract a file's text holds. `source` names the file the way the
 * message opens, such as `The file at "<path>"`.
 *
 * Throws `BadRequest` for text that does not parse as JSON and for JSON that
 * is no Contract, and what `assertContractOpens` throws for a Core version
 * it does not read. The message names the file rather than quoting it,
 * because the text is the author's own.
 */
export function parseContract(text: string, source: string): Contract {
  let content: unknown;
  try {
    content = JSON.parse(text);
  } catch (error) {
    throw CoreError.badRequest(
      `${source} is no Contract: it does not parse as JSON.`,
      error
    );
  }
  assertContractOpens(content, source);
  const parsed = contractSchema.safeParse(content);
  if (parsed.success === false) {
    throw CoreError.badRequest(
      `${source} is no Contract: ${parsed.error.message}`,
      parsed.error
    );
  }
  return parsed.data;
}

/**
 * Every Contract the Project keeps at a git address, in the order the list
 * given holds them, and an empty list while it keeps none there. This is the
 * one place that decides which records an address names.
 *
 * A Project keeps one record per address, so a second one at the same
 * address is a Project a pull landed two of them in, which only a caller
 * naming every one of them can be repaired through.
 *
 * Throws `PreconditionFailed` while a Contract the Project keeps cannot be
 * read, because that one may be a record of this address.
 */
export function keptAtOrigin(props: {
  projectId: Uuid;
  kept: PaginatedList<KeptContract>;
  origin: ContractOrigin;
}): KeptContract[] {
  refuseUnreadable(
    props.kept.unreadable,
    `Contracts of Project "${props.projectId}"`
  );
  return props.kept.list.filter((candidate) => {
    return (
      candidate.origin.type === props.origin.type &&
      candidate.origin.url === props.origin.url
    );
  });
}

/** The stored file of a kept Contract, without what `read` added to it */
export function withoutVersions(kept: KeptContract): ContractFile {
  const { versions: _, ...contractFile } = kept;
  return contractFile;
}

/** A published Contract as the Project keeps a copy of it */
export function contractCopyOf(contract: Contract): ContractCopy {
  const { coreVersion: _, ...copy } = contract;
  return copy;
}

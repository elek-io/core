import type {
  MdAstAssetReference,
  MdAstEntryReference,
  MdAstRoot,
  ReferenceComponentPathSegment,
  SupportedLanguage,
  Uuid,
  Value,
} from '../schema/index.js';
import { entriesOf } from './typedObject.js';

/**
 * A single Asset, Entry or Collection reference found somewhere inside an
 * Entry's values, together with where it lives. The leaf carrier (`via`) is
 * always a flat `reference` field or an `mdast` node. Nesting inside
 * `dynamic`/component blocks is captured by a non-empty `componentPath`, not
 * by `via`.
 */
export type FoundReference = {
  refKind: 'asset' | 'entry' | 'collection';
  id: Uuid;
  /** Present for entry references (carried for path resolution). */
  collectionId?: Uuid;
  fieldSlug: string;
  via: 'reference' | 'mdast';
  componentPath: ReferenceComponentPathSegment[];
  language: SupportedLanguage;
  treePath: number[];
  index: number | null;
};

/**
 * The one mdast carrier every gate walks: the write gate directly, the delete
 * and sync gates through `collectReferencesInValue`.
 *
 * It returns every `entryReference` and `assetReference` node along with its
 * `treePath`, the sequence of `children` indices from the root. Hand-rolled
 * because the unist visitor APIs do not hand that path back.
 */
export function collectMdAstRefs(root: MdAstRoot): Array<{
  node: MdAstEntryReference | MdAstAssetReference;
  treePath: number[];
}> {
  const result: Array<{
    node: MdAstEntryReference | MdAstAssetReference;
    treePath: number[];
  }> = [];

  function isMdAstNode(value: unknown): value is { type: string } {
    return typeof value === 'object' && value !== null && 'type' in value;
  }

  function isEntryReference(node: {
    type: string;
  }): node is MdAstEntryReference {
    return node.type === 'entryReference';
  }

  function isAssetReference(node: {
    type: string;
  }): node is MdAstAssetReference {
    return node.type === 'assetReference';
  }

  function hasChildren(node: {
    type: string;
  }): node is { type: string; children: unknown[] } {
    if (!('children' in node)) return false;
    const { children } = node as { children: unknown };
    return Array.isArray(children);
  }

  function walk(node: unknown, path: number[]): void {
    if (!isMdAstNode(node)) return;
    if (isEntryReference(node) || isAssetReference(node)) {
      result.push({ node, treePath: path });
    }
    if (hasChildren(node)) {
      for (let i = 0; i < node.children.length; i += 1) {
        walk(node.children[i], [...path, i]);
      }
    }
  }

  walk(root, []);
  return result;
}

/**
 * Recursively collects every Asset and Entry reference held by a single
 * `Value`, descending through `dynamic` and component items so nested
 * references are not missed.
 *
 * Shared by the delete gate, the sync scan and a site's build, the callers
 * that walk values without field definitions. `componentPath` carries the
 * chain of hops already traversed.
 *
 * @see ../../contributing/reference-integrity.md
 */
export function collectReferencesInValue(
  value: Value,
  fieldSlug: string,
  componentPath: ReferenceComponentPathSegment[]
): FoundReference[] {
  const result: FoundReference[] = [];

  if (value.valueType === 'reference') {
    for (const [lang, refs] of entriesOf(value.content)) {
      if (!refs) continue;
      for (let index = 0; index < refs.length; index += 1) {
        const ref = refs[index];
        if (!ref) continue;
        if (ref.objectType === 'asset') {
          result.push({
            refKind: 'asset',
            id: ref.id,
            fieldSlug,
            via: 'reference',
            componentPath,
            language: lang,
            treePath: [],
            index,
          });
        } else if (ref.objectType === 'entry') {
          result.push({
            refKind: 'entry',
            id: ref.id,
            collectionId: ref.collectionId,
            fieldSlug,
            via: 'reference',
            componentPath,
            language: lang,
            treePath: [],
            index,
          });
        } else if (ref.objectType === 'collection') {
          // A reference to a Collection as a whole. No field type produces one
          // today, so this is a defensive branch that keeps Collection delete
          // from stranding such a reference. Its `id` is the Collection's id.
          result.push({
            refKind: 'collection',
            id: ref.id,
            fieldSlug,
            via: 'reference',
            componentPath,
            language: lang,
            treePath: [],
            index,
          });
        }
      }
    }
  } else if (value.valueType === 'mdast') {
    for (const [lang, root] of entriesOf(value.content)) {
      if (!root) continue;
      for (const { node, treePath } of collectMdAstRefs(root)) {
        if (node.type === 'assetReference') {
          result.push({
            refKind: 'asset',
            id: node.assetId,
            fieldSlug,
            via: 'mdast',
            componentPath,
            language: lang,
            treePath,
            index: null,
          });
        } else {
          result.push({
            refKind: 'entry',
            id: node.entryId,
            collectionId: node.collectionId,
            fieldSlug,
            via: 'mdast',
            componentPath,
            language: lang,
            treePath,
            index: null,
          });
        }
      }
    }
  } else if (value.valueType === 'component') {
    for (const item of value.content) {
      const segment: ReferenceComponentPathSegment = {
        fieldSlug,
        itemId: item.id,
        componentId: item.componentId,
      };
      for (const [innerSlug, innerValue] of Object.entries(item.values)) {
        result.push(
          ...collectReferencesInValue(innerValue, innerSlug, [
            ...componentPath,
            segment,
          ])
        );
      }
    }
  }

  return result;
}

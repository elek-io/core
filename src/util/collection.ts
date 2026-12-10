import type {
  CollectionFile,
  UpdateCollectionProps,
  Uuid,
} from '../schema/index.js';

/**
 * A Collection of the Project as `collections.update()` takes it, so a call
 * that changes one part of it carries the keys the call names and none of
 * the ones only its file holds.
 *
 * Both the upgrade in `ProjectService` and the Mapping in
 * `DestinationService` write a Collection they read back, so the keys the
 * call names are listed here once rather than once per service.
 */
export function collectionUpdateProps(
  projectId: Uuid,
  collection: CollectionFile
): UpdateCollectionProps {
  return {
    projectId,
    id: collection.id,
    name: collection.name,
    slug: collection.slug,
    description: collection.description,
    icon: collection.icon,
    isSingleEntry: collection.isSingleEntry,
    fieldDefinitions: collection.fieldDefinitions,
    entryTitleFieldDefinitionId: collection.entryTitleFieldDefinitionId,
  };
}

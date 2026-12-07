import type { FieldDefinition } from '../schema/fieldSchema.js';

/**
 * The first ring of Components the `ofComponents` of the given field
 * definitions lead into, as the ids walked from where it starts back to it,
 * or undefined while there is none.
 *
 * An empty `ofComponents` declares no edge, because the schema builder
 * answers it with a permissive item schema and never recurses into it. The
 * walk is copied per branch, so a diamond is walked twice rather than taken
 * for a ring. `read` answers the field definitions of one Component.
 */
export async function componentRingOf(props: {
  componentId: string | null;
  fieldDefinitions: readonly FieldDefinition[];
  read: (componentId: string) => Promise<readonly FieldDefinition[]>;
}): Promise<string[] | undefined> {
  const walk = async (
    componentId: string | null,
    fieldDefinitions: readonly FieldDefinition[],
    path: readonly string[]
  ): Promise<string[] | undefined> => {
    let walked = path;
    if (componentId !== null) {
      const start = path.indexOf(componentId);
      if (start !== -1) {
        return [...path.slice(start), componentId];
      }
      walked = [...path, componentId];
    }
    for (const field of fieldDefinitions) {
      if (field.valueType !== 'component') {
        continue;
      }
      for (const next of field.ofComponents) {
        const ring = await walk(next, await props.read(next), walked);
        if (ring !== undefined) {
          return ring;
        }
      }
    }
    return undefined;
  };
  return walk(props.componentId, props.fieldDefinitions, []);
}

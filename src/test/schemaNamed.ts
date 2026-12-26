import * as schemas from '../schema/index.js';

/**
 * The schema of the index this name reached, which a rename may have moved.
 *
 * A test reads a schema by name where its list is written for a reader rather
 * than imported, so a renamed export fails the test that names it instead of
 * failing to compile.
 */
export function schemaNamed(name: string): schemas.z.ZodType {
  const schema: unknown = Reflect.get(schemas, name);
  if (!(schema instanceof schemas.z.ZodType)) {
    throw new Error(`${name} is no schema of the index`);
  }
  return schema;
}

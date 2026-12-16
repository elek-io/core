# Adding a field type

How to add a new field type to Core. Field types are declared in code, there is no plugin or marketplace system. For the consumer-facing field reference, see [`../docs/fields.md`](../docs/fields.md).

To add a field type:

1. Add the identifier to the `fieldTypeSchema` enum in `src/schema/fieldSchema.ts`.
2. Define the field's Zod schema, extending the appropriate base (`stringFieldDefinitionBaseSchema`, `numberFieldDefinitionBaseSchema`, `referenceFieldDefinitionBaseSchema`, or `fieldDefinitionBaseSchema` directly).
   - A per-field rule belongs on the lowest schema that declares every key it reads, so each field type inherits the rules that apply to it.
   - The string base carries "a unique field cannot have a default value". The number base carries "min must be less than or equal to max" and "the default value must be within the range".
   - Rules that read a key only some types declare (string length bounds, select options) stay on those types.
   - Narrowing an inherited key, a stricter `defaultValue` for example, needs `.safeExtend()`, because those rules are refinements and zod refuses to overwrite a key on a refined schema through `.extend()`. `.safeExtend()` only narrows in TypeScript: the parse takes a wider key, but `tsc` refuses one whose new type the base's output does not cover, so such a key cannot inherit at all.
   - `text` and `textarea` are built from `stringFieldDefinitionShape` rather than from the string base for exactly that reason: their `defaultValue` holds one Value per language, which no narrowing of `string | null` reaches. Each applies the unique rule itself.
3. Decide whether the new type's `defaultValue` holds one Value per language, which a type carrying a theme's own words does, see [`../docs/fields.md`](../docs/fields.md#default-values-per-language).
   - Give it `partialTranslatableRecordOf()`, and the rule that `null` is the one way to say there is no default.
   - Apply every rule reading the default, a length bound for example, to each language, and name the language in the issue path.
   - List it in `checkDefaultValueLanguages` in `src/schema/strictEntitySchema.ts`, or the Project's languages are never checked against it.
   - Handle it in `defaultValueOf()` in `src/util/shared.ts` and in `defaultValueType()` in `src/cli/generateTypesAction.ts`.
4. Add the new schema to the relevant union (`stringFieldDefinitionSchema` / `directFieldDefinitionSchema` / `referenceFieldDefinitionSchema`) and to `fieldDefinitionSchema` if it introduces a new top-level branch.
5. Update `src/schema/schemaFromFieldDefinition.ts` to handle the new field type when generating runtime value validation.
6. Decide whether a Value of the new type can title an Entry, and add the identifier to `entryTitleFieldTypeSchema` where it can. It is extracted from `fieldTypeSchema`, so a new type stays out until it is listed, and the list is documented in [`../docs/fields.md`](../docs/fields.md#titling-an-entry).
7. Add a migration step if existing Projects need their field definitions transformed (see [`migration-and-history-flow.md`](./migration-and-history-flow.md)).
8. Update CLI/Astro generators if the new field type changes the emitted client types.

## See also

- [`../docs/fields.md`](../docs/fields.md) - the consumer facing reference for every field type
- [`language-scoped-validation.md`](./language-scoped-validation.md) - how a translatable field is made to carry the Project's languages
- [`migration-and-history-flow.md`](./migration-and-history-flow.md) - how existing Projects are upgraded when a definition changes
- [`comparisons/fields.md`](./comparisons/fields.md) - what the other headless CMS offer, worth reading before adding a type

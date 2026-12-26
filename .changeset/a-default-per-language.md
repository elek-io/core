---
'@elek-io/core': minor
---

**A `text`, `textarea` or `markdown` field holds its default in each language.** A theme gives its own words, such as a button's label or a footer's heading, as that field's default, one per language, so a German page never starts with the English word. Every other field type keeps one default that goes into every language.

```typescript
{
  slug: 'contact-label',
  fieldType: 'text',
  valueType: 'string',
  defaultValue: { en: 'Contact', de: 'Kontakt' },
  // every other key unchanged
}
```

- A language a default leaves out stays empty. Core copies no language into another, so an editor fills it in.
- `null` is the one way to say there is no default. `{}` is refused, naming the field definition.
- A default naming a language the Project does not hold is refused, naming the field definition and the language.
- Each language of a `text` or `textarea` default has to meet the field's `min` and `max`, and each language of a `markdown` default its `features`. The issue names the language.
- A required field whose default leaves a language empty raises one `missing_required` issue per language, and a tightened constraint one `constraint_violation` per language whose content it refuses. Both carry the new `language` on `EntryTransformIssue`. A `type_mismatch` names no language, and neither does a `dynamic` field's issue, because it holds one list for every language.
- `defaultValueOf(fieldDefinition, languages)` is exported on the node entry and the browser entry. It gives the Value a new Entry starts with, which an app offering a create form fills from. It replaces the internal `buildDefaultValue()` and never answers `null`.
- `elek generate:types` writes the default as one slot per language it gives, such as `defaultValue: { en: 'Contact'; de: 'Kontakt' };`.

**Breaking:** a stored `text`, `textarea` or `markdown` `defaultValue` holding one string or one tree does not read, and there is no migration.

- A `collection.json` or `component.json` carrying one does not read, so `core.projects.upgrade()` refuses with `Conflict`, naming each such Collection and Component. A read-only Core and a provisioned copy read a Project an older Core wrote without upgrading it. For them, `core.collections.read()` and `core.components.read()` throw `Internal`, and `list()` answers the entity in `unreadable` rather than in `list`.
- A theme's `elek.contract.json` carrying one is refused with `BadRequest`, so `core.contracts.readFromTheme()` and adding a website from that theme both stop.
- **The hand step.** In every `collections/{collectionId}/collection.json` and `components/{componentId}/component.json` of the Project, and in each Collection and Component of every Contract copy under `contracts/{contractId}/{version}.json`, replace each `text`, `textarea` and `markdown` `defaultValue` with a record keyed by language, such as `"Kontakt"` becoming `{ "de": "Kontakt" }`. A default that is already `null` needs no change. The rename to `holdsOneEntry` in this release asks for its own hand step in the same `collection.json` files and Contract copies. The Destination type, the author and the description a Contract states in this release ask for their own hand step in the same Contract copies, in every `contract.json` and in every `destination.json`. Make every edit in one pass and commit once, then upgrade the Project with `core.projects.upgrade()`. For a theme, make every edit of a Collection or a Component in the Project you export its Contract from, rather than in its `elek.contract.json`. If you do not have that Project, make one with `elek import:contract` before you install this Core. After the upgrade, export the Contract again with `elek export:contract --destination-type website`, commit it and tag that version again.
- `TextFieldDefinition`, `TextareaFieldDefinition`, `MarkdownFieldDefinition`, the field definitions of a `Contract` and the field definition schemas of `GET /openapi.json` all carry the new shape.
- A generated API client embeds the field definitions as they are stored, and a generated types file narrows each default to what it holds, so run `elek generate:client` and `elek generate:types` again.

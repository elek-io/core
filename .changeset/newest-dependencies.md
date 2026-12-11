---
'@elek-io/core': minor
---

**Three of Core's own dependencies moved.**

| Dependency                   | From    | To      |
| ---------------------------- | ------- | ------- |
| `@hono/zod-openapi`          | 1.6.3   | 1.6.4   |
| `@scalar/hono-api-reference` | 0.12.28 | 0.12.30 |
| `hono`                       | 4.13.23 | 4.13.24 |

Four packages they bring moved with them: `@scalar/client-side-rendering` 0.4.27 to 0.4.29, `@scalar/helpers` 0.21.0 to 0.21.2, `@scalar/schemas` 0.22.1 to 0.23.0 and `@scalar/types` 0.34.1 to 0.35.0.

These moves add, remove or rename no export of any entry point and change no public type. Every peer range is as it was, zod's floor included, because `@scalar/types` still asks for `zod@^4.6.7`.

`hono` stays on the 4 line. `@scalar/hono-api-reference` 0.12.30 declares `hono@^4.12.5`, so hono 5 would leave that peer unmet and make an install resolve two physical copies of hono.

**The reference page `elek api:start` serves at `/` runs on a newer Scalar**, `@scalar/api-reference` 1.87.1 instead of 1.86.1. Core carries that package's browser bundle inside `dist/node`, so a release of Core is what updates it.

- **The bundle is 4.72 MB instead of 4.73 MB.** Scalar moved the API Client's read-only responses onto its own code block and left CodeMirror's CSS and HTML modes out of the file.
- **The bundle now carries Scalar's own MIT license text.** The notice beside it already names that license, and the Apache 2.0 license of the parser Scalar vendors into the file.
- A response's code block renders a long body in a viewport and highlights it as it arrives, a response description keeps its Markdown, and the search, the sidebar and the links below the API title behave differently in several places.
- The page is served as the same HTML, byte for byte. The bundle names no host it did not name before and still no font file, and the OpenAPI document behind the page is unchanged.

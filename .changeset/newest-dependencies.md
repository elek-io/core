---
'@elek-io/core': minor
---

**Three of Core's own dependencies moved, `hono` across a major.**

| Dependency                   | From    | To      |
| ---------------------------- | ------- | ------- |
| `@hono/node-server`          | 2.1.11  | 2.1.13  |
| `@scalar/hono-api-reference` | 0.12.30 | 0.12.34 |
| `hono`                       | 4.13.24 | 5.0.3   |

Five packages they bring moved with them: `@scalar/client-side-rendering` 0.4.29 to 0.4.33, `@scalar/helpers` 0.21.2 to 0.21.5, `@scalar/schemas` 0.23.0 to 0.25.0, `@scalar/types` 0.35.0 to 0.37.0 and `@scalar/validation` 0.6.9 to 0.6.11.

These moves add, remove or rename no export of any entry point and change no public type. Every peer range is as it was, zod's floor included, because `@scalar/types` still asks for `zod@^4.6.7`.

- **`hono` 5 is ESM only and asks for Node 22.12.0 or later.** Core is ESM and runs on Node 24. The local API serves every route as before, and its log records still name the Project, Collection, Entry or Asset a request addressed.
- **An install resolves one copy of `hono`**, because `@scalar/hono-api-reference` 0.12.34 accepts `hono@^4.12.5 || ^5.0.0`.
- **`@hono/node-server` 2.1.13 is a security release** of the server the local API runs on, with eight advisories fixed. A request whose path holds a percent-encoded dot segment, such as `%2e%2e`, now gets `400` with an empty body, where the server used to resolve the segment before Core matched a route.
- **The page `elek api:start` serves at `/` now declares its language**, `<html lang="en">`, and is otherwise the same HTML.

**The reference page at `/` runs on a newer Scalar**, `@scalar/api-reference` 1.89.0 instead of 1.87.1. Core carries that package's browser bundle inside `dist/node`, so a release of Core is what updates it.

- **The bundle is 4.90 MB instead of 4.72 MB.**
- An operation shows its method, its path and a Test button in a bar under its title, which stays in view while the operation scrolls. Its actions sit beside that bar as icons.
- The bundle holds an "Open in" menu for ChatGPT, Claude, Perplexity, Grok and Cursor. Core turns it off with `hideOpenInAiLinks`, so the page shows none of it.
- The page still loads no font and asks no host but the one it came from.

**`chokidar` moved from 6.0.0 to 6.0.1.** Core's CLI carries it inside `dist/cli` for `elek generate:types --watch`, which regenerates on an Entry change as before.

**`docs/api-clients.md` covers TypeScript 7.1.** TypeScript 7.1 compiles generated clients and types without tsdown's deprecation warning, and needs the same `tsconfig.json` as 7.0.

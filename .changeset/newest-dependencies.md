---
'@elek-io/core': minor
---

**Two of Core's own dependencies moved:**

| Dependency                   | From    | To      |
| ---------------------------- | ------- | ------- |
| `@scalar/hono-api-reference` | 0.12.25 | 0.12.28 |
| `hono`                       | 4.13.22 | 4.13.23 |

Four packages they bring moved with them: `@scalar/client-side-rendering` 0.4.24 to 0.4.27, `@scalar/helpers` 0.20.0 to 0.21.0, `@scalar/schemas` 0.20.1 to 0.22.1 and `@scalar/types` 0.32.1 to 0.34.1.

These moves add, remove or rename no export of any entry point and change no public type. Each of the four entry points declares exactly the exports it declared in 0.29.0.

What differs in the declaration files is a generated import alias and the order union members are printed in, which two builds of one source differ on anyway. Every peer range is as it was, zod's floor included, because `@scalar/types` still asks for `zod@^4.6.7`.

**hono 4.13.23 closes the three advisories 0.29.0 was published without**, [GHSA-586x-c76g-h528](https://github.com/honojs/hono/security/advisories/GHSA-586x-c76g-h528), [GHSA-656w-x92q-369m](https://github.com/honojs/hono/security/advisories/GHSA-656w-x92q-369m) and [GHSA-mhwf-w6q6-q58w](https://github.com/honojs/hono/security/advisories/GHSA-mhwf-w6q6-q58w). The local API took none of the three paths before the fix either:

- The router treating `__proto__` as a method needs a request whose method is a name of your choosing, which takes HTTP/2 or `hono/method-override`. The local API listens over HTTP/1.1 and imports no method override.
- `except()` skipping a middleware needs `hono/combine`, which the local API does not import.
- `getPath()` dropping a path segment needs a request with no usable `Host` header, which is a Bun behavior. The local API runs on Node.

**The reference page `elek api:start` serves at `/` runs on a newer Scalar**, `@scalar/api-reference` 1.86.1 instead of 1.84.0. Core carries that package's browser bundle inside `dist/node`, so a release of Core is what updates it.

- **The page asks for no font file and for no font host at all.** Scalar moved to the system font stack in 1.85.0, so `fonts.scalar.com` is gone from the bundle and the page renders in the interface and monospace typefaces of the machine it opens on, rather than falling back to them.
- **The `withDefaultFonts: false` Core passed to keep those fonts off is gone**, because Scalar marks that switch deprecated and says it has no effect. That key leaving the inline configuration is the only change to the HTML the page is served as.
- **The bundle is 4.73 MB instead of 4.68 MB.** Part of that growth is the AsyncAPI Protobuf parser Scalar replaced with pbkit, whose notice and Apache 2.0 license text now sit inside the file. The notice Core ships beside the bundle names that license, so the package declares both licenses the file carries.
- The media type picker of a response, the server picker and the search behave differently in several places, and the OpenAPI document behind the page is unchanged.
- The page still asks the machine Core runs on and no other host, and still lists the same content routes.

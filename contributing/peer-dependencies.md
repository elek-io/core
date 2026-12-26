# Peer dependencies

Core declares five peer dependencies, so the consumer supplies them and Core shares the consumer's copy instead of bundling its own. This doc records why each version range was chosen and how to re-check it when dependencies change.

| Peer | Range | Required | Used by |
| --- | --- | --- | --- |
| `zod` | `^4.6.7` | yes | every entry (schemas) |
| `dugite` | `^3.2.3` | yes | the Node entry (git) |
| `astro` | `^6.1.3 \|\| ^7.0.0` | no | the `/astro` entry (content loaders) |
| `tsdown` | `^0.23.0` | no | the CLI, `generate:* js` only |
| `typescript` | `^5.0.0 \|\| ^6.0.0 \|\| ^7.0.0` | no | the CLI, through tsdown's `dts` |

The general rule for a floor: it is the lowest version whose API Core actually uses. Verify a candidate by installing it and running the suite. `zod` carries an extra constraint (a single physical copy), explained below.

## zod (`^4.6.7`, required)

### Why it is a peer, and the single-copy invariant

zod v4 brands every schema with its exact version at `_zod.version`. If two physical zod copies end up in the tree, a schema built with one copy is not assignable to anything typed against the other, even across two 4.x minors. Downstream this breaks type-checking hard.

The original symptom was `@elek-io/client` feeding Core schemas into `@hookform/resolvers`' `zodResolver`, which failed with two errors:

- `TS2769`, `_zod.version.minor` incompatible.
- `TS2719`, two unrelated `Resolver` types.

Declaring `zod` as a peer makes the consumer supply the single shared copy, so Core and the consumer always brand-match. The whole tree, Core plus the consumer plus their shared transitive dependencies, must resolve to exactly one physical zod.

Core also re-exports `z` (from `src/schema/index.ts` and `src/index.astro.ts`) so consumers can author brand-matching schemas without importing their own zod.

The automated guard is `src/zod-single-copy.test.ts`. It reads `pnpm-lock.yaml` and fails if more than one zod version resolves. It runs as part of `pnpm test`.

### The floor is the maximum of every zod floor in the graph

The floor is not a free choice. It is the highest zod floor among everything in the tree that depends on zod. Pick anything lower and that dependency pulls its own newer zod, which splits the tree.

A peer's row is read at the version `devDependencies` pins, which is the newest release of that peer the suite proves. As of this writing the contributors are:

| Source | zod requirement | Notes |
| --- | --- | --- |
| Core's own schemas | `>=4.1.0` | `z.hash('sha1')` in `src/schema/gitSchema.ts` does not exist before 4.1.0 |
| `@hono/zod-openapi` | `^4.0.0` | peer dependency |
| `@hono/zod-validator` | `^3.25.0 \|\| ^4.0.0` | a dependency of `@hono/zod-openapi` |
| `@asteasolutions/zod-to-openapi` | `^4.0.0` | a dependency of `@hono/zod-openapi` |
| `@scalar/types` | `^4.6.7` | via `@scalar/hono-api-reference`, a runtime dependency. `@scalar/api-reference` pulls the same copy, and being a devDependency it cannot reach a consumer anyway, see [`api-reference.md`](./api-reference.md) |
| `astro` | `^4.6.7` | the `/astro` entry's peer, read at the dev pin 7.4.14 |

The maximum is `4.6.7`, so the peer range is `^4.6.7`. `devDependencies` pins the latest 4.x (`zod@4.6.7`) so Core develops against the newest patch. Floor and dev pin coincide here, because `@scalar/types` and astro both ask for that same patch, and they part again at the next zod release nothing in the graph requires.

Reading astro's row at the lowest astro the range allows would give a lower floor, and it would be the wrong one. astro is in the tree whatever version a consumer resolves, so a consumer on a recent astro plus a zod pinned at that lower floor resolves two copies.

That is the failure this peer exists to prevent, so every row is read at the version the dev pin names, and bumping astro is one of the re-check triggers below.

### The caret caveat: why `pnpm dedupe` is sometimes needed

`astro` and `@scalar/*` depend on zod through caret ranges, `^4.6.7` on both sides today. With pnpm's default highest-version resolution these resolve up to the newest zod available.

A fresh or frozen install lands on a single copy, but a partial install (for example after bumping one dependency) can leave the newest zod alongside the version Core pins, giving two copies. The fix is `pnpm dedupe`, which collapses them back to one. The guard test fails until you do.

### When to re-check, and what to do if the floor rises

Re-check whenever you bump `zod`, `astro`, `@scalar/*`, `@hono/zod-openapi`, or add any dependency that pulls zod. If a dependency now needs a higher zod than the current floor:

1. Raise `peerDependencies.zod` to the new floor.
2. Update the floor in the consumer docs (`README.md` and `docs/usage.md`).
3. Run `pnpm dedupe` and confirm the guard passes.
4. Add a changeset. Raising the floor is a breaking change for consumers pinned below it.

A `zod` or `@hono/zod-openapi` update can also write one stored shape another way, which the suite reads as a changed shape. Such an update waits for a Core minor, see [the shape of a stored file](./testing.md#the-shape-of-a-stored-file).

## dugite (`^3.2.3`, required)

dugite is the git bindings the Node entry runs every Project operation through (see `src/service/GitService.ts`). It does not brand its types by version, so there is no single-copy problem here. A range is still better than an exact pin, because an exact peer forces every consumer onto one release and risks a peer conflict.

The floor is not Core's API usage, which dugite 3.0.0 already covers. It is the Linux build of the embedded git:

| dugite | `git-remote-http` links | HTTP remotes fail on |
| --- | --- | --- |
| 3.0.0 to 3.2.2 | `libcurl-gnutls.so.4` | Fedora, RHEL and its rebuilds, openSUSE, NixOS, and Arch without its `libcurl-gnutls` package |
| 3.2.3 and later | `libcurl.so.4`, built against OpenSSL | a distribution whose `libcurl.so.4` carries another TLS backend's symbol versions |

dugite-native changed the link in v2.53.0-4 ([desktop/dugite-native#554](https://github.com/desktop/dugite-native/pull/554)), after the git 2.49.0 build dropped its own curl and caused the regression ([#527](https://github.com/desktop/dugite-native/issues/527)). Debian and Ubuntu ship both libraries in a desktop install, so the old floor only failed elsewhere.

| Rejected | Why |
| --- | --- |
| Keeping `^3.0.0` and documenting the requirement | A consumer resolving an older dugite, Desktop's Linux builds included, still fails on those distributions with no change on its side |
| Falling back to the system git | A stock desktop ships no git-lfs, Debian and Arch keep the exec path at `/usr/lib/git-core`, and `/etc/gitconfig` is skipped when `LOCAL_GIT_DIRECTORY` is `/usr` |

A git that cannot load a shared library throws `PreconditionFailed` naming the library, so an older build or a mismatched `libcurl.so.4` says what is missing rather than `Internal`.

- Each dugite release ships an embedded git binary. 3.2.3 bundles git 2.53.0 and git-lfs 3.7.1, and the dev pin 3.3.3 bundles git 2.56.1 and git-lfs 3.8.1, so the test suite, which runs real git and Git LFS, is the real check.
- `devDependencies` pins the latest 3.x for development, like the other peers.

To re-verify the floor, pin the dev version to it and run the suite:

```bash
pnpm add -D dugite@3.2.3   # the floor, restore to the latest 3.x afterwards
pnpm why dugite            # expect one version
pnpm check-types && pnpm build && pnpm test
```

## astro (`^6.1.3 || ^7.0.0`, optional)

astro is an optional peer (`peerDependenciesMeta`), used only by the `/astro` entry. A consumer using the Astro integration already provides it, and consumers of the Node or Browser entry never install it.

The entry uses three public modules:

- `astro/loaders`, for the Content Layer `Loader` type.
- `astro/astro-jsx`, for the `astroHTML.JSX.Element` type mdast rendering produces.
- `astro/content/config`, for `defineCollection`, see [`astro-entry.md`](./astro-entry.md).

It also depends on three of astro's internals, all recorded there:

- The `__ASTRO_IMAGE_` marker.
- The resolved shape of `LoaderContext`.
- `renderTemplate` plus `addAttribute` from `astro/runtime/server/index.js`, which the mdast defaults are built on. That is the least fragile of the three, since it is the module every compiled `.astro` file imports, but it is an internal path all the same.

All three hold on 6 as well as on 7. `astro/runtime/server/index.js` exports both functions in 6.1.3, `renderTemplate` returns the same `RenderTemplateResult`, `addAttribute` still emits nothing for a nullish value, and a site built against 6 renders the mdast defaults identically at page level and one component deep.

The major floor is 6. astro 6.0.0 added two things `elekEntriesLoader` depends on (`src/index.astro.ts`):

- The `Loader.createSchema` method, returning `{ schema, types }`.
- The Loader's schema typing, switched from zod v3 to zod v4.

Both are absent in every astro 5.x, so 5.x fails to type-check with `createSchema does not exist in type 'Loader'` plus a zod v3 against v4 schema mismatch on the `schema` field.

`devDependencies` pins the latest 7.x for development, so the floor is spot-verified by pinning rather than by a permanent CI matrix job. To re-verify, pin `astro` to a candidate version and run `pnpm check-types` and `pnpm test`. The suite alone is not enough, it never renders a page, so build and run a real site against the candidate as well.

### Why the patch floor is 6.1.3 and not 6.0.0

The Assets loader skips an Asset whose data has not changed, the same way astro's own `glob` loader does, so a second sync writes nothing for it. Astro decides which images to emit from the imports its loaders registered while running, and a store restored from disk starts with none of them.

astro 6.1.3 made `writeAssetImports` rebuild that list from the restored entries, so the skip is free. On 6.0.0 through 6.1.2 it is not:

- The first `astro build` of a site emits its images.
- Every build after it writes an empty import map and fails with `LocalImageUsedWrongly`, naming the relative path the loader stored.
- Deleting `.astro` buys exactly one more good build.

Core cannot close that gap itself. The escape astro's `glob` loader takes on its own skip path, calling `store.addAssetImports` with what the entry already recorded, is missing from the public `DataStore` type, so reaching for it would mean a cast and a fourth undocumented internal.

Raising the floor to the release where astro fixed it is the honest fix, and it costs consumers nothing. The affected window is three weeks of March 2026 patches, superseded within the month.

`src/index.astro.assets.test.ts` guards the assumption from Core's side. It syncs a second time, when every Asset is skipped, and asserts astro still holds the image import. It fails on 6.1.2 with the empty map astro wrote, and passes from 6.1.3 on.

### Why a range of two majors and not `>=6.0.0`

`>=6.0.0` would allow astro 8, 9 and so on the moment they are published. The Content Layer `Loader` API changes across astro majors (the `createSchema` method Core depends on did not exist before 6.0, and the schema typing moved from zod v3 to v4), so a future major is likely to need Core changes and re-verification.

Naming the verified majors explicitly makes a consumer on the next one get a peer warning that prompts that re-check, instead of silently claiming an untested major works. When a new astro major is verified, widen the range to include it.

astro 7 was verified this way in July 2026 and the range widened to include it, and the 6 floor moved to 6.1.3 afterward for the reason above. It is a speed release: Rust compiler, a Rust markdown pipeline replacing remark and rehype, Vite 8 on Rolldown, queued rendering. The content layer itself is untouched, verified again at the dev pin 7.4.14:

- `Loader.createSchema` and `LoaderContext` (including `config: AstroConfig` and `DataEntry.filePath`) are unchanged from 6.4.8.
- `astro/loaders`, `astro/jsx-runtime` and `astro/content/config` all exist with the same shapes.
- The `__ASTRO_IMAGE_` marker is unchanged, and programmatic `sync` is unchanged.

New in v7 is an optional `@astrojs/markdown-remark` peer for the opt-in remark pipeline, which adds no install friction. Engines require Node >= 22.23.4 at 7.4.14, and CI runs the version in `.node-version`. There is still no integration API for injecting content collections, so nothing in v7 changes how the `/astro` entry is designed.

Two things did move inside the 7 line, and both are handled rather than pinned away:

- **Its zod dependency rose to `^4.6.6` in 7.4.0 and to `^4.6.7` in 7.4.6**, which fed the zod floor above and now meets the one `@scalar/types` set. astro depends on zod through a caret range, so its requirement feeds that floor, and bumping astro can raise it again. Re-check the zod single-copy invariant whenever you bump astro.
- **`apng` joined `VALID_INPUT_FORMATS` in 7.2.5**, and `VALID_SUPPORTED_FORMATS` on no release, so the image service rejects one that reaches it. `imageExtensions` in `src/astro/loaders.ts` mirrors the supported list instead, so an APNG Asset takes the public route. Compare both lists when you bump astro, see [`astro-entry.md`](./astro-entry.md).

The coupling is also a runtime one:

- Astro validates content collection schemas with zod 4, and the schemas Core's loaders supply are consumed by astro's content layer. A second physical zod copy therefore breaks the Astro integration at runtime, not only in type-checking.
- Astro 6 removed the `z` export from `astro:content`. Consumers author collection schemas with `astro/zod` or with the `z` Core re-exports, and with the single-copy invariant intact both resolve to the same physical zod.

### The dev pin and pnpm's release-age cooldown

pnpm 12 holds freshly published versions back for a cooldown period. `pnpm-workspace.yaml` pins it as `minimumReleaseAge: 1440`, a day, and that line is committed on purpose rather than left to the default:

- `pnpm config get minimumReleaseAge` reports it inside the repository and nothing in an empty directory, so an install reads the committed value.
- `.github/dependabot.yml` sets `cooldown.default-days: 2` to stay above it. Keep the Dependabot side the higher of the two, or its pull requests fail at `pnpm install --frozen-lockfile` on every platform before the suite runs.

`pnpm add -D astro@<version>` on a release younger than the cooldown refuses to add it, with `ERR_PNPM_NO_MATURE_MATCHING_VERSION` naming the version and the cutoff. Its help offers an approval, a `minimumReleaseAgeExclude` entry in the same file, or waiting. Do not commit that entry.

It is a permanent opt-out of a supply chain protection for a condition that lasts a day, and it turns into stale cruft at the next bump. Pin the newest version that is past the cooldown instead, and pick the newer one up with the next routine bump.

## tsdown (`^0.23.0`, optional) and typescript (`^5.0.0 || ^6.0.0 || ^7.0.0`, optional)

### Why they are peers at all, and why the import must stay lazy

These two are not peers to share a copy. They are peers so the CLI bundle does not contain them.

`generate:client` and `generate:types` compile their generated TypeScript to JavaScript when called with `language: 'js'`, and tsdown is what does the compiling. tsdown is also Core's own bundler, and tsdown bundles a devDependency it sees imported.

A top-level `import { build } from 'tsdown'` therefore had three consequences:

- tsdown and rolldown landed in `dist/cli`, which grew it to 6.0M.
- rolldown loads its parser through a native `.node` binding, published as a platform specific optionalDependency, and a native binding cannot be bundled.
- **Every** `elek` command died before commander ran, with `Cannot find native binding`.

Two things keep that from coming back:

- `src/cli/util.ts` loads tsdown through `loadCompiler()`, a lazy `await import('tsdown')` reached only on the `js` path. The import must stay lazy. Moving it back to the top of a module bundles tsdown again whether or not it is declared here.
- Declaring both as peers is what makes tsdown externalize them, since tsdown never bundles a peer. No `tsdown.config.ts` change is needed. `dist/cli` is 2.2M with both in place.

`loadCompiler()` maps a failed resolution to a `CoreError` naming both packages, so an install without them gets an actionable message on the `js` path instead of a raw `ERR_MODULE_NOT_FOUND`, and every other command keeps working. `src/cli/util.test.ts` covers that message.

The regression guard is in `src/index.cli.test.ts`, and it takes two assertions because each one misses what the other catches:

- **Spawning the built binary with `NODE_PATH` removed** catches a bundled tsdown. vitest hands its forked workers a `NODE_PATH` ending in pnpm's hidden hoist store, where the rolldown binding happens to live, so the CLI subprocesses the suite spawned resolved it and passed while every consumer install failed.
- **Reading the built bundle** catches a tsdown that is only imported, which the first assertion cannot see. That was measured: declaring tsdown a peer makes a top-level import external rather than bundled, and an external import resolves from the repository's own `node_modules` whatever `NODE_PATH` holds.
  - So the spawned binary keeps working while a consumer's dies with `ERR_MODULE_NOT_FOUND` on every command.
  - The test asserts no static import of `tsdown` and the lazy one present.

Both need `dist/` to exist, which the suite already assumes and CI satisfies by running `pnpm build` before the tests.

### Why typescript is declared, and why its range must never be narrower than tsdown's

Core does not use the typescript API anywhere. Both actions compile with `dts: true`, and that is tsdown's dts generator, which needs typescript. It is declared here so the requirement is visible to a consumer of Core rather than only to a reader of tsdown's own peer list, and so `loadCompiler()`'s message can name it.

Because Core is not the one using it, Core's range must mirror what tsdown supports and must never be narrower:

- tsdown widens this range within a single minor line. 0.22.3 declares `^5.0.0 || ^6.0.0`, 0.22.14 declares `^5.0.0 || ^6.0.0 || ^7.0.0`.
- A narrower range in Core is not a warning, it is a hard `ERESOLVE` failure that stops `npm install @elek-io/core` outright, because npm resolves the optional peer to the newest typescript tsdown allows and then finds Core forbidding it.
- Copying the range off the locally installed tsdown rather than off the newest one in range is exactly how that happens.

When tsdown widens again, widen here in the same change.

The tsdown range is `^0.23.0`, a 0.x line, so it stays inside the verified minor. `devDependencies` pins 0.23.9, the 0.23.x the suite proves. That is not always the newest in the line, because a release still inside the install cooldown waits for the next routine bump.

Two consequences of following a 0.x line:

- The installed tsdown and the newest one in range declare the same typescript range, `^5.0.0 || ^6.0.0 || ^7.0.0`, so the skew described above cannot happen by accident. It can return the next time tsdown widens, so keep checking against the newest in range rather than against the installed copy.
- Moving to the next minor breaks a consumer who pinned tsdown inside the previous one, since the optional peer stops being satisfied. A 0.x minor is a breaking release, so following it is what keeps the range honest, and the changeset says what such a consumer has to do.

### How to re-check

The suite cannot check this. It runs from the repo, where every devDependency resolves. Check it the way a consumer sees it, from outside the repo:

```bash
pnpm build && pnpm pack --pack-destination /tmp
mkdir /tmp/scratch && cd /tmp/scratch && npm init -y
npm install /tmp/elek-io-core-<version>.tgz   # must not ERESOLVE
npx elek --help                               # must print help, not a native binding error

# Both generate:types steps below need at least one Project in the data
# directory, ~/elek.io unless ELEK_IO_DATA_DIR says otherwise. With none there
# is no types file to compile, so the command exits 0 with "No types to compile
# to JavaScript, no Projects found" and never loads the compiler.
npx elek generate:types ./out js              # must name tsdown and typescript, and exit 1
npm install -D tsdown typescript@6
npx elek generate:types ./out js              # must now emit .mjs and .d.mts
```

Installing the tarball with npm is the useful part. npm resolves optional peers even though it does not install them, so a range skew surfaces there and not under pnpm.

The typescript is pinned to 6 in that step on purpose. A plain `npm install -D typescript` takes 7, where the step also needs a `tsconfig.json` whose `include` covers the output directory, see below.

### Consumers on typescript 7 need a tsconfig that covers the output

typescript 7 is the Go port, and it no longer exports the classic compiler API tsdown's dts generator calls. tsdown drives it through `tsgo` instead, which needs a tsconfig and only emits for the files that tsconfig includes. typescript 6 asks for none of it.

Measured against a packed Core with tsdown 0.23.9 and typescript 7.0.2, with one Project and one Collection in the data directory:

| The consumer's project | `generate:types <dir> js` | `generate:client <dir> js` |
| --- | --- | --- |
| No `tsconfig.json` | Exits 1 with "The `tsgo` generator requires a tsconfig file to be specified", and the generated `types.ts` stays behind | The same failure |
| A tsconfig whose `include` leaves the output directory out | Exits 1 with "tsgo did not generate dts file for `<path>`, please check your tsconfig" | The same failure |
| A tsconfig whose `include` covers the output directory | Exits 0 and writes the `.mjs` and the `.d.mts` | Exits 0 and writes the client beside them |
| `isolatedDeclarations: true`, writing anywhere | Exits 0 and writes the `.mjs` and the `.d.mts` | Exits 1 on `TS9007`, because a Collection's `entries.list` has no explicit return type |

- `isolatedDeclarations` routes declaration generation through Oxc instead of `tsgo`, which is why it lifts the `include` requirement for `generate:types js` and is the one setting that takes `generate:client js` away. Leave it off and both commands compile with a tsconfig whose `include` covers the output directory.
- Core's own default output directory is `./.elek.io`. A bare `".elek.io"` in `include` does not cover it, because typescript's directory globs skip names beginning with a dot, so it takes an explicit `".elek.io/**/*"`.
- The last row needs a Collection. A Project without one, and no Project at all, give `generate:client js` exit 0 under `isolatedDeclarations` too.
- Which row a consumer meets is decided by the tsdown they install inside the `^0.23.0` peer range, not by the tsdown pinned here. So the table is measured on the pin and on the newest 0.23.x in range, 0.23.10 today, which give the same rows.
- **Every row on the `tsgo` path also prints a deprecation warning from tsdown 0.23.5 on**, "The `tsgo` generator on TypeScript 7.0 is deprecated and will be removed in the next minor. Upgrade to TypeScript 7.1 or later."
  - tsdown's declaration plugin drives typescript-go through the `typescript` package from 7.1 on, and the separate 7.0 backend it still carries is the one it means to drop.
  - The `isolatedDeclarations` row prints none, because Oxc generates there.
  - Nothing in the table changes yet, because the peer range `^5.0.0 || ^6.0.0 || ^7.0.0` takes a released 7.1 and no prerelease of it, and every 7.1 published at the pins above is a prerelease.
  - Beside a packed Core, `npm install -D typescript@7.1.0-beta` exits 1 with `ERESOLVE` naming that range where no typescript is installed yet, and goes through with an `ERESOLVE overriding peer dependency` warning where 6.0.3 or 7.0.2 already is. 7.0.2 installs with neither.
  - typescript 6 and 7.0 both stay supported, so the warning has nothing to upgrade to until 7.1 is released.
- tsdown 0.23.2 was the one release in the line that failed the whole combination, because it took its declaration plugin to a prerelease that dropped the `tsgo` path. 0.23.3 went back to the released plugin and restored it.

This is tsdown's behavior rather than Core's and it only affects `generate:* js`, so it is documented in `docs/api-clients.md`, with the ways around it, instead of being worked around. Re-measure both commands on both typescript lines at every tsdown bump.

### Why the typescript dev pin is still 6.x

The peer range already allows 7, so a consumer on it is supported. The `devDependencies` pin is a separate question and stays on the 6 line, because typescript 7 removed the API a test helper uses:

- Its package `exports` maps `"."` to `./lib/version.cjs`, which exports `version` and `versionMajorMinor` and nothing else.
- The compiler API moved to `typescript/unstable/*`, and what is there is program and checker oriented, so `ts.transpileModule` is gone rather than relocated.
- `expectTranspiles` in `src/test/util.ts` is built on it, for the single-file isolatedModules check that proves generated TypeScript is syntactically valid. Tests in `src/cli/generateApiClientAction.test.ts` and `src/cli/generateTypesAction.test.ts` call it.

Porting that to the new API is a rewrite, not a rename, so it wants its own change rather than riding along with a dependency sweep.

Note that linting is not a reason to bump. oxlint's type-aware engine embeds its own typescript-go and never resolves the `typescript` package, see [`linting.md`](./linting.md).

### Why `@types/node` stays on the 24 line

`@types/node` majors track Node majors, and Core targets Node 24: `.node-version` says `24` and the tsconfig extends `@tsconfig/node24`. Taking `@types/node` 26 would type the source against APIs the supported runtime does not have, so the pin follows the 24 line and moves when the runtime does.

## See also

- [`toolchain.md`](./toolchain.md) - the tools behind the `tsdown` and `typescript` peers
- [`linting.md`](./linting.md) - why oxlint never resolves the `typescript` package
- [`astro-entry.md`](./astro-entry.md) - what the optional `astro` peer is used for
- [`../docs/usage.md`](../docs/usage.md) - what a consumer installs next to Core

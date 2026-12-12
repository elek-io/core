# Toolchain

What Core builds, tests, lints, formats and type checks with, and why each tool was picked individually rather than taken as a bundle. The two swaps at the end were evaluated in July 2026, re-measured since, and each says what it was measured on.

| Job | Tool | Notes |
| --- | --- | --- |
| Build | `tsdown` (rolldown, oxc) | Four entry points, see [`peer-dependencies.md`](./peer-dependencies.md) |
| Test | `vitest` | Real Projects and real git, see [`testing.md`](./testing.md) |
| Lint | `oxlint` + `oxlint-tsgolint` | Type aware, see [`linting.md`](./linting.md) |
| Format | `prettier` | Also formats every markdown doc and the JSON and YAML |
| Type check | `tsc --noEmit` | typescript 6.x, `include: ["src"]` |

Every dependency is pinned exactly, and `pnpm outdated` is expected to list only the pins that are held back on purpose:

- `typescript`, which stays on the 6 line, and `@types/node`, which follows the Node major Core targets. [`peer-dependencies.md`](./peer-dependencies.md) holds both reasons.
- `hono`, which stays on the 4 line while the reference renderer takes no hono 5. [`api-reference.md`](./api-reference.md) holds that reason.

Anything else `pnpm outdated` lists is a bump nobody has taken yet.

Four of the five are already VoidZero projects. That happened one decision at a time, not by adopting a bundle, and the sections below record why that stays the pattern.

## Why not Vite+

[Vite+](https://viteplus.dev) is the unified toolchain around the same tools. It wraps Vite, Vitest, Oxlint, Oxfmt, Rolldown and tsdown behind a `vp` command, and adds task caching, monorepo workspace execution, and its own dependency and runtime management.

Cost is not the question. Vite+ is MIT licensed and free. VoidZero [dropped the planned paid tier](https://voidzero.dev/posts/announcing-vite-plus) in October 2025 and has since joined Cloudflare. The reasons below are all technical.

### It takes the pins and sets the cadence

`vite-plus` depends on its tools with exact pins, not ranges. As of 1.10.0:

| Tool              | Pinned by vite-plus | Available standalone |
| ----------------- | ------------------- | -------------------- |
| `oxlint`          | `=1.97.0`           | 1.97.0               |
| `oxfmt`           | `=0.82.0`           | 0.82.0               |
| `vitest`          | `5.1.2`             | 5.1.2                |
| `oxlint-tsgolint` | not a dependency    | 7.0.2009             |

This release pins the newest release of each tool, so adopting it today downgrades nothing. That is a property of the release rather than of the arrangement:

- 1.8.0 held `oxlint` at `=1.94.0`, `oxfmt` at `=0.79.0` and `vitest` at `5.1.1` while 1.95.0, 0.80.0 and 5.1.2 were out. Which tool a downgrade lands on moves with every release on either side.
- It stopped pinning `oxlint-tsgolint` at all, which 1.5.1 held at `=7.0.2005`, so the type-aware half of `pnpm lint` would be Core's own install either way.

What stays either way is that it hands the upgrade cadence of the whole toolchain to vite-plus releases. Core pins every dependency exactly and records why each range was chosen, which is the point of [`peer-dependencies.md`](./peer-dependencies.md). Putting a wrapper between Core and those versions gives that up for nothing.

### It wants the package manager and the Node runtime

Vite+ manages the global Node runtime and the package manager unless you run `vp env off`, which is opting out of most of what it does. Core's setup in that area is load bearing:

- [`pnpm-workspace.yaml`](../pnpm-workspace.yaml) sets `allowBuilds`, where `dugite: true` is not optional. Its postinstall downloads the embedded git executable, and without it every git operation fails at runtime. `esbuild` and `sharp` are switched off there just as deliberately.
- `packageManager` pins pnpm, and `.node-version` pins Node 24, which CI consumes through `node-version-file` so it runs the version a contributor runs.

An auto-managed runtime also works against the rule that CI should reflect a real user's machine rather than a tuned environment.

### The headline features do not apply

Task caching across workspaces and workspace-aware execution are the main wins, and Core is a single package with no workspaces. Caching the test run would be unsound anyway: the suite creates real git repositories on disk, so its result is not a pure function of the source tree.

Core is also not a web app:

- There is no dev server, no HMR, no browser bundle and no deploy target, so `vp dev`, `vp preview` and the app side of `vp build` have nothing to act on.
- The build is four library entry points, and it depends on tsdown being a _peer_ so tsdown externalizes itself and stays out of `dist/cli`. That arrangement is verified and easy to break, so it is not worth routing through another layer.

For dependency work, `pnpm outdated`, `pnpm dedupe` and `pnpm why` already cover what `vp outdated`, `vp dedupe` and `vp why` would.

### Verdict

No. Adopting Vite+ would surrender pin control, and wrap a pnpm configuration that has to keep working, in exchange for monorepo and application features Core has no use for.

The individual tools are the right unit of adoption, and Core already takes them that way. Re-check that if Core ever becomes a workspace with the Desktop or Cloud packages beside it, because that is the shape Vite+ is built for.

## Evaluated and deferred

Two swaps were measured and turned down. Both are close enough to be worth revisiting.

### oxfmt instead of prettier

[oxfmt](https://oxc.rs/docs/guide/usage/formatter) is the oxc formatter. It handles the file types Core needs, `.ts`, `.md`, `.yml` and `.json`, which matters because `docs/` ships inside the package. It reads `.prettierignore` and has a `--migrate=prettier` command that converts [`.prettierrc`](../.prettierrc) directly.

On defaults it wanted to rewrite 202 files. After `--migrate=prettier` that fell to 6. Those 6 are the catch: they are exactly the files prettier 3.9 reformatted when it changed how union types wrap, and oxfmt still emits the old shape.

```diff
 export type EntryReferenceIssue =
-  EntryReferenceNotFoundIssue | AssetMimeMismatchIssue;   // prettier 3.9
+  | EntryReferenceNotFoundIssue                            // oxfmt 0.61.0
+  | AssetMimeMismatchIssue;
```

So it was one prettier minor behind, measured on oxfmt 0.61.0. It is at 0.82.0 today and still before 1.0. Stable output is the entire value of a formatter, and a pre-1.0 one means repo-wide churn every time it converges or diverges. Formatting is also not slow enough to be worth risk. Re-check at 1.0, and specifically re-run the `--migrate=prettier` measurement above.

### oxlint `--type-check` instead of `tsc --noEmit`

oxlint can report TypeScript compiler diagnostics alongside lint results, through the same tsgolint binary the type-aware rules use. The output matches `tsc` including the error codes:

```text
tsc:    src/util/probe.ts(2,9): error TS2322: Type 'number' is not assignable to type 'string'.
oxlint: src/util/probe.ts:2:9: error typescript(TS2322): Type 'number' is not assignable to type 'string'.
```

Coverage matches too, because [`tsconfig.json`](../tsconfig.json) is `include: ["src"]` and oxlint's `ignorePatterns` only exclude paths outside `src`. It is faster, and it folds two steps into one:

| Command                                       | Time |
| --------------------------------------------- | ---- |
| `tsc --noEmit`                                | 8.1s |
| `oxlint` (lint only, what `pnpm lint` runs)   | 2.0s |
| `oxlint --type-check` (lint plus diagnostics) | 2.9s |

That is roughly 10.1s of `lint` plus `check-types` down to 2.9s, measured on oxlint 1.97.0 and typescript 6.0.3, where both report the same 0 errors over `src`. The three numbers are a property of the machine as much as of the pins, and what the comparison rests on is the order they come in.

It was turned down over one word, which is gone:

- oxlint's configuration schema described `typeCheck` as "Enable experimental type checking (includes TypeScript compiler diagnostics)".
- Core publishes `.d.ts` files, so type correctness is not the place to depend on a flag its authors label experimental.
- oxlint 1.94.0 dropped that word. The schema reads "Enable type checking (includes TypeScript compiler diagnostics)".

So the reason to defer is gone and the swap is its own change rather than part of a dependency bump: it moves the authority behind every published declaration, and `tsc` stays it until that change is made.

## See also

- [`linting.md`](./linting.md) - the oxlint rule set, and which rules are off on purpose
- [`testing.md`](./testing.md) - how vitest runs the suite, and why it is slow by design
- [`peer-dependencies.md`](./peer-dependencies.md) - the ranges behind the `tsdown` and `typescript` peers
- [`documentation.md`](./documentation.md) - the documentation rules `pnpm test` and `pnpm lint` enforce

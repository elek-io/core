# Getting started

This page leads from an empty Astro project to a site that builds, on your machine and in a pipeline. You write the content in elek.io Desktop, keep it in a Git repository of your own and read it in Astro through `@elek-io/core`. No elek.io Cloud and no account take part.

Each step says what you see once it worked. For the terms it uses, see [`concepts.md`](./concepts.md): a Project holds Collections, a Collection holds Entries, an Entry holds Values, and a Release is a version of the whole Project.

## What you need

| What | Why |
| --- | --- |
| Node 24 or newer, with npm | What Core runs on |
| elek.io Desktop | It makes the Project, its content and its Releases |
| An empty repository on a Git host that supports Git LFS | Asset binaries are tracked with Git LFS |
| An SSH key that host accepts | elek.io Desktop pushes over SSH |

- Create the repository without a README, a license or a `.gitignore`. Each of them gives the repository a history of its own, which Core refuses, see [connecting a remote](./git-and-sync.md#connecting-a-remote).
- elek.io Desktop answers a first push it cannot make with "The Git repository may already hold something, or it may not be able to store the Assets. Ask whoever set it up." That covers both causes, a history of its own and Git LFS off or unreachable. The Project stays on your machine, so point it at another repository and sync again, see [Git LFS](./git-and-sync.md#git-lfs).

## Create the Astro project

```bash
npm create astro@latest my-site
cd my-site
npm install @elek-io/core
```

Choose "Use minimal (empty) template", and answer yes to "Install dependencies?" and to "Initialize a new git repository?". `npm run dev` serves Astro's own starter page at `http://localhost:4321`, which the steps below replace with your content.

## Make the Project in elek.io Desktop

Open elek.io Desktop and press Create Project.

- Under "Where to keep it", choose "Another Git host" and paste the SSH address of your empty repository, such as `git@github.com:autohaus-ebersfelde/website-content.git`.
- Give the Project a name and a description, and keep `en` as its language or add your own.

Desktop creates the Project, then pushes it to the repository and opens its Dashboard. The repository holds a `main` and a `draft` branch afterwards, see [the branch model](./git-and-sync.md#the-branch-model).

## Add a Collection

Press the plus beside Collections in the sidebar, and fill in the Collection:

| Field           | What to type |
| --------------- | ------------ |
| Collection name | `Products`   |
| Entry name      | `Product`    |
| Collection slug | `products`   |
| Entry slug      | `product`    |
| Description     | `Our range`  |

Add two fields, and keep the slug Desktop writes from each label. The pane of field types lists `text` under "Text" and `asset` under "Links":

| Label          | Type    | Slug           | Required |
| -------------- | ------- | -------------- | -------- |
| `Product name` | `text`  | `product-name` | yes      |
| `Header image` | `asset` | `header-image` | yes      |

Choose "Product name" as the field that names an Entry, then save. The Collection appears in the sidebar with no Entry in it yet. Its slugs are what your code reads, so they are what the files below use, see [`fields.md`](./fields.md).

## Add an Asset and an Entry

- Open Assets, press "Add Asset", choose an image and give it a description. Desktop writes its name and its slug from the file. Press "Add 1 Asset", and the Asset opens in a pane of its own.
- Open the Collection, press the plus above its Entries, type a product name, choose the image and save.

The Entry appears in the Collection under the name you typed. Everything you write is saved on your machine first, and Sync is what sends it to the repository.

## Find the Project id

Astro reads a Project by its id, which is the name of the Project's folder in the data directory:

| System          | Where the Projects are           |
| --------------- | -------------------------------- |
| Linux and macOS | `~/elek.io/projects`             |
| Windows         | `%USERPROFILE%\elek.io\projects` |

There is one folder per Project, named by the id, such as `3f2504e0-4f89-41d3-9a0c-0305e82c3301`. The `project.json` inside it carries the Project's name, which tells two of them apart, see [`storage-layout.md`](./storage-layout.md#root-locations).

## Declare the Project

```typescript
// elek.config.ts
import { defineElekConfig } from '@elek-io/core/astro';

export const config = defineElekConfig({
  projects: {
    website: {
      id: '3f2504e0-4f89-41d3-9a0c-0305e82c3301',
      remoteUrl: 'https://github.com/autohaus-ebersfelde/website-content.git',
    },
  },
});
```

- `website` is an alias you choose, and it prefixes every collection this site reads.
- `id` is the folder name from the step above.
- `remoteUrl` is the HTTPS address of the same repository. elek.io Desktop pushes over SSH and a pipeline reads over HTTPS, so one repository is named by two addresses.
- A malformed id or a mistyped key fails where you wrote it rather than somewhere in the build, see [`usage.md`](./usage.md#astro-integration).

## Derive the collections

```typescript
// src/content.config.ts
import { elekCollections } from '@elek-io/core/astro';
import { config } from '../elek.config';

export const collections = {
  ...(await elekCollections(config, {
    collections: { website: ['products'] },
    assets: { website: true },
  })),
};
```

A Project aliased `website` with a `products` Collection gives the collections `websiteProducts` and `websiteAssets`. Name every Collection this site reads, because one you leave out is not derived and because those Collections decide which Assets a build copies, see [choosing what to derive](./usage.md#choosing-what-to-derive).

The binaries a build copies come from the Project, so keep them out of the site's repository. Add these two entries to the `.gitignore` the template wrote, which already covers `dist/`, `.astro/` and `node_modules/`:

```text
# .gitignore
src/elek/
public/elek/
```

## Build a page

```astro
---
// src/pages/index.astro
import { Image } from 'astro:assets';
import { getCollection, getEntry } from 'astro:content';

const products = await getCollection('websiteProducts');
const cards = await Promise.all(
  products.map(async (product) => {
    const [reference] = product.data['header-image'].en;
    return {
      name: product.data['product-name'].en,
      image: reference
        ? await getEntry('websiteAssets', reference.id)
        : undefined,
    };
  })
);
---

<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>Products</title>
  </head>
  <body>
    <h1>Products</h1>
    {
      cards.map((card) => (
        <article>
          <h2>{card.name}</h2>
          {card.image?.data.src ? (
            <Image src={card.image.data.src} alt={card.image.data.description} />
          ) : null}
        </article>
      ))
    }
  </body>
</html>
```

- Every Value is keyed by the Project's languages, so `.en` reads the English one.
- A field slug carrying a hyphen is read with brackets, as `product.data['product-name']`.
- An Asset reference carries the id of the Asset, which the Project's Assets collection answers for, see [what an Entry looks like](./usage.md#what-an-entry-looks-like).
- An image Asset arrives as a ready-made Astro image on `data.src`, so `astro:assets` optimizes it like any local image, see [Assets and astro:assets](./usage.md#assets-and-astroassets).

## See it on your machine

Astro reads the Project where elek.io Desktop keeps it, and that copy holds your drafts rather than a Release. Ask for those drafts by name:

```bash
ELEK_IO_CHANNEL=draft npm run dev
```

In PowerShell on Windows:

```powershell
$env:ELEK_IO_CHANNEL = 'draft'; npm run dev
```

The page lists the Entry and shows its image, and each loader says what it read before it reads it:

```text
[elek-entries] Reading Project "My site" version 0.0.1 (draft) from "/home/you/elek.io"
```

Editing the Entry in elek.io Desktop updates the open page a moment later. Editing the content model, a field definition for example, needs a restart of the dev server, see [local development](./usage.md#local-development).

Keep that channel once `elek()` is in `astro.config.mjs`, which the pipeline step below adds. Without it Core asks for the latest Release, which the copy elek.io Desktop manages does not hold, so it refuses with a `PreconditionFailed`, see [how provisioning behaves](./provisioning.md#how-provisioning-behaves).

## Publish a Release

A pipeline reads what you published rather than what you are editing, so publish before you build anywhere else:

- Press Sync in the sidebar, so the repository holds everything you made.
- Open Releases and press Create Release.

Desktop shows the version it computed from what changed, and the Release reaches the repository in one atomic push, see [`releases.md`](./releases.md). Until a Project has a Release, a build asking for one refuses with "No Release has been published yet", so this step comes before the next one.

## Build it in a pipeline

A pipeline runner starts with an empty data directory. The `elek()` integration fills it: it fetches every Project of the config from its remote before Astro reads the content.

```javascript
// astro.config.mjs
import { defineConfig } from 'astro/config';
import { elek } from '@elek-io/core/astro';
import { config } from './elek.config';

export default defineConfig({
  integrations: [elek({ config })],
});
```

A private repository is read with a token that can only read, which Core hands to git for one invocation at a time:

```yaml
# .github/workflows/build.yml
name: Build the site
on: push

jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
      - uses: actions/setup-node@v7
        with:
          node-version: 24
      - run: npm ci
      - run: npm run build
        env:
          ELEK_IO_REMOTE_ACCESS_TOKEN: ${{ secrets.ELEK_IO_REMOTE_ACCESS_TOKEN }}
```

- On GitHub a fine-grained token with read access to the repository's contents is enough. Add it to the site's repository as a secret named `ELEK_IO_REMOTE_ACCESS_TOKEN`, which the workflow reads. A public repository needs no token at all.
- Keep the token in the secret store of the pipeline. Never write it into the address, into `elek.config.ts` or into any other file, and never print it into the build output. Core itself keeps it out of the URLs, the logs and the repository config it writes, see [environment variables](./usage.md#environment-variables).
- Another Git host can expect a username beside the token, which `ELEK_IO_REMOTE_ACCESS_TOKEN_USER` sets, see [authentication for private remotes](./provisioning.md#authentication-for-private-remotes).
- Every host that builds an Astro site works the same way. Vercel, Netlify and Cloudflare Pages need the variable in their own settings and no pipeline file of their own, see [`provisioning.md`](./provisioning.md).
- The build writes the site into `dist/`, which the pipeline deploys wherever you host it. What stops a build and what to do about it is in [troubleshooting](./provisioning.md#troubleshooting).

## Where to go next

- A site that is a theme states what it needs as a Contract and reads every Project through that, so one site serves the content of many Projects, see [building on the site's own Contract](./usage.md#building-on-the-sites-own-contract).
- Public addresses come from a `slug` field rather than from an id, see [routing by slug](./usage.md#routing-by-slug).
- A `markdown` Value arrives as a tree, which `mdastRender` turns into markup, see [`markdown-content.md`](./markdown-content.md#rendering-markdown-content-in-astro).

## See also

- [`concepts.md`](./concepts.md) - the data model behind Projects, Collections, Entries and Assets
- [`usage.md`](./usage.md) - the Astro integration, the programmatic API, the CLI and every environment variable
- [`provisioning.md`](./provisioning.md) - provisioning into build environments, channels, pinned versions and troubleshooting
- [`releases.md`](./releases.md) - what a Release carries and how its version is decided
- [`git-and-sync.md`](./git-and-sync.md) - the branch model, the first push and Git LFS
- [`destinations.md`](./destinations.md) - Contracts, websites and what a Destination can take
- [`features.md`](./features.md) - what Core can do, including its limitations

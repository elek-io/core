---
'@elek-io/core': minor
---

**An Astro site's build takes the Assets the content it reads references, and no others, and it says which files it made public.** A build copies no Asset an editor keeps in the Project for another reason, and removes a file it copied once the last reference to that Asset is gone.

```typescript
// src/content.config.ts
export const collections = {
  ...(await elekCollections(config, {
    collections: { website: ['pages', 'posts'] },
    assets: { website: true },
  })),
};
```

- A reference counts wherever it sits: a reference field, a field of a Component item, or an `assetReference` node of a markdown field. Core's own value walker finds them, the one the delete and the sync gate read through, so each of the three counts for a build exactly as it counts for those two. An `assetReference` in a fixed Value of a website's Mapping counts for a build alone, because neither gate reads a Destination.
- The Collections under `collections` are what a build reads, so one you leave out publishes nothing. A theme that wants every Asset of a Project, a gallery for example, reads a Collection that references them.
- On a site built on its own Contract the Entries are the ones the website takes and the Values are the ones its Mapping fills, so an Asset only an Entry the website leaves out points at stays out too.
- Every file below the public directory can be downloaded and indexed whether a page links it or not, so the build lists each one by its address on the site in its `[elek-assets]` output. An image is not among them, it reaches the output only where a page imports it.
- An Asset whose last reference is gone leaves the site on the next build, on a checkout an earlier build already wrote into as well, as long as that build kept the record. The build keeps a record of what it wrote in `src/elek/<alias>/copied-assets.json`, and removes only files a build of that Project wrote, never a file of your own in a shared directory. A record that is there and cannot be read refuses the build, naming the file and the two directories to delete. Where Astro's own `publicDir` lies outside the Astro project, the build records nothing it writes there, so it removes none of those files, and it says so in a warning.
- **A checkout an earlier version built holds no such record**, so the first build in it removes nothing that version copied and keeps publishing those files. It says so in a warning naming the image and the public directory. Delete the files an earlier build copied in both once, then build again, and a file of your own in either of them is none of them.
- A reference to an Asset the Project does not hold stops the build with `Conflict`, naming every Entry and field slug that holds one. The build names each Entry and slug once per Asset, so the same field in two Component items of one Entry is named once. An Entry's own Value never holds such a reference through Core, because a write and a sync both refuse it.
- In `astro dev` an Assets collection follows the Entries of the Collections it was named beside the Project's Assets, so an Asset comes in without a restart as soon as an Entry the site reads references it.

**`elekAssetsLoader` takes a required `collections`, which breaks a loader you declared yourself.** Name every Collection the site reads there, by plural slug or id, the same two `elekCollections()` takes. An empty list fails where you declared the loader, and so does naming a Project under `assets` while naming none of its Collections under `collections`, because nothing would be copied. The bare `elekCollections(config)` fails the same way on a Project that holds no Collection at all, and says to add the Collection the site reads to the Project.

```typescript
websiteAssets: defineCollection({
  loader: elekAssetsLoader({
    config,
    project: 'website',
    collections: ['pages', 'posts'],
  }),
}),
```

**A directory Astro cannot use now fails the build with `BadRequest` before anything is copied, naming each setting**, where every Asset in it used to be stored with `src` or `href` null and a warning. `imageDir` has to stay inside the Astro project and outside Astro's own `publicDir`, which publishes the original of every image beside the processed copy, and `publicDir` has to stay inside Astro's own `publicDir`. So a site that renames Astro's own `publicDir` names a `publicDir` inside it rather than keeping the default.

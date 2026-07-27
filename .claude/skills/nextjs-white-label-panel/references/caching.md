# Caching and revalidation, by Next.js version

This is the area where training data goes stale fastest and where a plausible
wrong answer costs you the core promise of the feature. Confirm the version and
read the project's own bundled docs before writing the cache code:

```bash
grep -m1 '"version"' node_modules/next/package.json
ls node_modules/next/dist/docs/01-app/01-getting-started/     # 08-caching, 09-revalidating
```

## The goal, stated precisely

Two things that pull in opposite directions:

1. **Pages stay statically prerendered.** Reading config must not turn a
   marketing site into a per-request render. If the build output shows every
   route as `ƒ` (dynamic), you have traded the site's performance for a feature
   nobody sees.
2. **A save is visible to the very next visitor.** Not "eventually". The next
   request is the prospect you just told to open the link.

The answer to both is: cache the config read under a **tag**, then **expire that
tag immediately** on save. Static pages, on-demand invalidation.

## Which API applies

| Setup | Cache the read with | Invalidate with |
|---|---|---|
| Next 16, `cacheComponents: true` | `"use cache"` + `cacheTag()` | `updateTag()` in a server action |
| Next 16, `cacheComponents` off (default) | `unstable_cache(fn, keys, { tags })` | `revalidateTag(tag, { expire: 0 })` |
| Next 14 / 15 | `unstable_cache(fn, keys, { tags })` | `revalidateTag(tag)` |

Check the flag: `grep cacheComponents next.config.*`

**Do not enable `cacheComponents` just for this feature.** It switches the whole
app to Partial Prerendering and requires `<Suspense>` boundaries around anything
uncached — a large, risky change to an existing site for no benefit here.
`unstable_cache` remains documented for projects without the flag (see
`node_modules/next/dist/docs/01-app/02-guides/caching-without-cache-components.md`).

## Next 16 without cacheComponents — the common case

```ts
export const readOverrides = unstable_cache(readUncached, ["site-overrides"], {
  tags: [SITE_CONFIG_TAG],
  // No `revalidate`: the value only changes on save, and the save invalidates
  // the tag. Time-based expiry would just add pointless store reads.
});
```

```ts
revalidateTag(SITE_CONFIG_TAG, { expire: 0 });
revalidatePath("/", "layout");
```

### Why `{ expire: 0 }` and not `"max"`

Next 16 changed `revalidateTag` to take a second argument and **recommends
`"max"`**. Follow that recommendation here and the feature quietly breaks:

- `"max"` is **stale-while-revalidate**. The tag is marked stale; the next
  request is served the **old** content while fresh content builds in the
  background. For a blog that is ideal. Here, the first request after a save is
  the prospect on the phone — the one person who must not see the old name.
- The deprecated single-argument form expired immediately, which is the behaviour
  we want, but it now raises `Expected 2 arguments, but got 1` under `tsc`.
- `{ expire: 0 }` gets the old semantics with the new signature: expire now, next
  request blocks for the few milliseconds a re-render costs.

If the project *does* run `cacheComponents`, `updateTag()` is the purpose-built
equivalent ("read-your-own-writes") and is server-actions-only.

### Why `revalidatePath("/", "layout")` as well

The tag invalidates the cached *data*. Already-prerendered HTML is invalidated
through Next's soft-tag system: `revalidatePath("/", "layout")` invalidates
`_N_T_/layout`, which every route nested under the root layout depends on. Called
from a server action it updates the UI immediately.

Belt and braces on purpose. The tag alone should suffice, but a single stale page
still showing the previous prospect's name is the one failure that discredits the
whole demo, and a full sweep costs a handful of regenerations on a small site.

## Next 14 / 15

```ts
revalidateTag(SITE_CONFIG_TAG);   // single arg: expires immediately
revalidatePath("/", "layout");
```

## Verifying the caching actually worked

Check the build output. Only the panel and genuinely dynamic routes should be `ƒ`:

```
┌ ○ /                     ○ (Static)   prerendered
├ ○ /about                ● (SSG)      prerendered via generateStaticParams
├ ƒ /ops/[key]            ƒ (Dynamic)  server-rendered on demand
└ ƒ /api/contact
```

If pages that used to be `○` are now `ƒ`, something in the render is reading
uncached request-time data — usually a config read that escaped `unstable_cache`.

Then check propagation for real: save a change, and immediately (no second
request first) fetch a page and grep for the new value. If the *first* fetch
shows the old value and the second shows the new one, you are on
stale-while-revalidate — fix the `revalidateTag` profile.

## Things that cannot read the store

- **`app/global-error.tsx`** replaces the root layout when that layout has itself
  failed, so the config may be exactly what is broken. Keep it brand-neutral.
- **`middleware` / proxy** runs on the edge runtime; a Node-only driver
  (`node:fs`) will not load there. Not needed for this feature — do not put the
  config read in middleware.
- **Client components.** By design. Pass props from a server parent.

## Caching the panel itself

`export const dynamic = "force-dynamic"` plus a `Cache-Control: no-store` header.
The panel must always reflect what is genuinely stored, and must never be held in
a shared or CDN cache. Note that Next sets its own `Cache-Control` for dynamic
routes and may override yours in development — verify against a production build
(`npm run build && npm run start`) rather than `npm run dev`.

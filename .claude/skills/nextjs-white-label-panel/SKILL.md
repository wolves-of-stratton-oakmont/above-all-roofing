---
name: nextjs-white-label-panel
description: >-
  Retrofit a hidden, unindexed control panel onto an existing Next.js App Router
  site so its company name, phone, email and service areas can be rewritten at
  runtime and go live worldwide instantly — the white-label sales-demo trick
  where you rebrand a sample site per prospect before you call them. Use this
  skill whenever someone wants a secret or hidden admin URL, a private path to
  edit site-wide variables, a way to change the company name/phone/branding on a
  live site without redeploying, a "make this sample site rebrandable" or
  white-label/multi-tenant demo setup, an instant per-client personalised demo,
  or an unindexed page that no one can stumble on. Trigger it even when the
  request is phrased loosely ("secret page to swap the business name", "so I can
  change the text for each person I call", "make my template reusable for other
  clients") and even when they only name one field like the phone number.
---

# Retrofitting a live-config panel onto a Next.js site

## What is automated and what is not

Be honest with the user about this up front, because "one command sets it all up"
is the natural assumption and it is wrong.

| Part | How | Input needed |
|---|---|---|
| **Code retrofit** — config layer, consumer migration, the panel, leak fixes | Phases 0–6 below. You do this. | Scope decision in Phase 0 |
| **Vercel infrastructure** — Edge Config store, read token, env vars, redeploy | `scripts/provision-vercel.sh` | None, after a one-time token |
| **Verification** | `scripts/verify.sh` | None |

The code half cannot be scripted. Every site puts its config in a different
module, splits client/server differently, and hides brand strings in files that
never import the config — on the reference implementation that was 54 files and
five leaks no generic script would have found. Treat the phases below as the
real work and the scripts as the parts worth not re-deriving each time.

## What you are building

A marketing site whose brand-critical strings live in a runtime store instead of
in compiled constants, plus a private page at `/ops/<secret>` that rewrites them
and pushes the change live for every visitor within seconds.

The sales use case shapes every technical decision: someone is on a phone call
saying "I already built it, check the link." So the change must be **complete**
(no stale brand anywhere), **instant** (not stale-while-revalidate), and the
panel must be **undiscoverable** (a prospect must never find the machinery).

## Before you start

Confirm these, because the approach depends on them:

1. **App Router**, not Pages Router. Check `app/` exists. Pages Router needs a
   different data path (`getStaticProps` + `res.revalidate`) — say so and stop.
2. **Next major version.** `cat node_modules/next/package.json | grep '"version"'`.
   Read `references/caching.md` — the correct revalidation API differs sharply
   between 14/15 and 16, and again depending on whether `cacheComponents` is on.
3. **A repo-local agent instruction file** (`AGENTS.md`, `CLAUDE.md`). Many
   Next.js projects ship one telling you to read `node_modules/next/dist/docs/`
   before writing code. Honour it — the framework's caching API is exactly the
   area where training data goes stale.
4. **Where it deploys.** Serverless (Vercel/Netlify) rules out a file-based
   store in production. Ask if unclear; it changes the storage driver.

Install nothing yet.

## Phase 0 — Audit. Do not skip this.

Run the bundled audit from the project root. `$SKILL` below is this skill's own
directory — the one containing `SKILL.md`; substitute the real absolute path.

```bash
cd <project-root>
bash "$SKILL/scripts/audit.sh" . --brand "Above All"
```

Pass `--brand` with a distinctive fragment of the company name when the inferred
one looks wrong, and `--places "Austin,Dallas"` if there is no service-area
module to infer from. The script is read-only.

It reports four things you need before writing any code:

- **The config module and its consumers.** Usually `lib/site.ts` or
  `lib/config.ts`, imported by 20–30 files.
- **Which consumers are client components.** These cannot call an async server
  accessor, and — more importantly — importing *anything* from a module that
  transitively touches `node:fs` will break the client bundle. Count them; there
  are usually only two or three (a sticky header, a form).
- **Hardcoded brand strings in files that do NOT import the config.** This is
  the list that matters most and the one that gets under-audited. Section
  eyebrows, story paragraphs, FAQ answers, testimonial quotes and image `alt`
  text routinely spell the company name literally.
- **Hardcoded place names.** Region prose ("the Niagara Escarpment", "Lake
  Ontario ice dams") is invisible in a same-region demo and glaring in an
  out-of-region one.

Then decide scope **with the user** before editing. The honest framing:

| Scope | What swaps | Good for |
|---|---|---|
| Core identity | name, phone, email, service areas, region | Pitching inside the original region |
| Core + adjacent prose | above, plus headings/paragraphs sitting next to a swapped value | Most demos |
| Full sweep | above, plus climate/geography prose, testimonial cities, gallery captions, SEO keywords | Pitching anywhere |

Do not silently pick "full sweep" because it is more thorough — it is a much
larger diff. Do not silently pick "core identity" either, then leave a heading
reading "Austin, Ontario". Name the tradeoff and let them choose.

## Phase 1 — Choose the store

Read `references/storage-drivers.md` for working driver code. Summary:

| Driver | Propagation | Needs | Use when |
|---|---|---|---|
| Vercel Edge Config | seconds, global | `EDGE_CONFIG`, `EDGE_CONFIG_ID`, `VERCEL_API_TOKEN` | Deploying to Vercel |
| Supabase / Postgres | instant | project + service key | Host-agnostic, already using Supabase |
| Vercel KV / Redis | instant | connection URL | Already using KV |
| Local JSON file | instant | nothing | Development only, or a real VPS with a disk |

Whichever you choose, **also implement the local-file driver as an automatic
fallback**. It makes `npm run dev` work with zero credentials, which matters
because the person testing this is usually not the person who set up the cloud
account.

Make the store report its own status (`driver`, `writable`, human-readable
`detail`) and surface that in the panel. A panel that silently writes to a file
the production site never reads is worse than one that says "read-only".

## Phase 2 — Split the config into pure and server-only halves

This is the architectural decision that everything else depends on, and getting
it wrong produces a build error whose message points at the wrong file.

Create **two** modules:

- **`lib/site.ts` (pure).** Defaults, the resolved `Site` type, and all
  derivation — phone formatting, brand-name splitting, region phrasing. No I/O,
  no store import, no `process.env`. Client components import freely from here.
- **`lib/liveConfig.ts` (server-only).** `import "server-only"`, reads the
  store, calls the pure resolver. Exports `getSite()`, plus `getSiteFresh()` for
  the panel (which must bypass the cache to show what is genuinely stored).

Why: a client component importing even a *type* from the config module pulls the
whole module graph into the browser bundle. If the store lives in that module,
Turbopack fails with `the chunking context does not support external modules
(request: node:fs)` and blames the client component, not the store. Ambient
values like a deployment URL belong in an options argument passed from the
server-only module, so the pure module stays pure.

Derive rather than adding form fields — every extra field is another thing to
type on a call:

| Derived | From |
|---|---|
| `tel:` href + E.164 | the typed phone, digits-only, `+1` for 10 digits |
| `mailto:` href | the typed email |
| Logo wordmark split | name minus a trailing trade word ("Kestrel Roofing" → KESTREL / ROOFING); single line when there is no trade word |
| Home base city | first entry in the service-area list |
| Region phrase | `Greater {city} area`, so "the {region}" reads correctly anywhere |
| SEO title + description | live name, city, region phrase |
| Canonical / `og:url` | `NEXT_PUBLIC_SITE_URL`, else `VERCEL_PROJECT_PRODUCTION_URL` |

Keep the compiled-in defaults intact and treat a **blank field as "revert to
default"**. That gives a free reset and keeps the original client's real site
correct when nothing is overridden.

Full annotated templates for both modules: `references/architecture.md`.

## Phase 3 — Migrate consumers

Mechanical, but order matters — do it in one pass so the build is never broken
for long.

1. Server components: `import { site }` → `import { getSite }`, make the
   component `async`, add `const site = await getSite();` as the first statement.
2. Client components: accept the values as props from their server parent. Do
   not add a context provider for two or three components.
3. Static `export const metadata` that names the company or region → `export
   async function generateMetadata()`. Skipping this leaks the old brand into
   `<title>`, `og:description` and link previews — precisely what the prospect
   sees when the URL is pasted into a chat.
4. Data modules with the name baked into strings (FAQ answers, testimonials):
   prefer rewriting the sentence so it needs no name at all ("We are fully
   insured" instead of "Acme Roofing is fully insured"). It is honest, reads
   naturally, and needs no plumbing.
5. Form validation built from the config (e.g. `z.enum(cityNames)`) must become
   a factory — `makeSchema(cityOptions)` — called by both the client form and
   the API route. A frozen enum rejects the very cities the panel just added.
6. `app/global-error.tsx` cannot read the store: it replaces the root layout
   when that layout has failed. Make it brand-neutral (link to `/contact`
   instead of printing a phone number).

Calling `getSite()` in many components is fine — it is cached under one tag, so
a page render costs one store read, not one per component.

## Phase 4 — Close the leaks

Text is the easy part. Work `references/leak-checklist.md` and check each of:

- Logo **SVG/PNG files** and the favicon, if the wordmark is baked in rather
  than live text.
- The **OpenGraph image**. A pre-rendered JPEG with the old name, region and
  phone burned in is the first thing a prospect sees when the link is pasted
  into WhatsApp or Slack — before they open anything. Either generate it
  dynamically (`app/opengraph-image.tsx` + `ImageResponse`) or flag it loudly.
  Read the file and look at it; do not assume.
- **Social profile URLs.** You cannot invent someone's Facebook handle. Drop
  them on rebrand and hide the icons; a Google *search* URL is safe to rebuild
  because it claims nothing.
- **Canonical domain** in `metadataBase`, `og:url`, `sitemap.xml`, `robots.txt`.
- Structured data (`schema.org` JSON-LD): `name`, `telephone`, `areaServed`,
  `addressRegion`, `addressCountry`.

## Phase 5 — Build the panel

Files to create (templates in `references/architecture.md`):

```
lib/opsAuth.ts          timing-safe key check, fails closed
lib/siteStore.ts        driver selection, cached read, write, status
lib/liveConfig.ts       server-only accessors
app/ops/[key]/page.tsx  gate + render, force-dynamic, noindex metadata
app/ops/actions.ts      "use server" — ONLY async function exports
app/ops/saveState.ts    the state type + initial constant
components/ops/OpsPanel.tsx  the form (client)
```

`app/ops/saveState.ts` exists for a specific reason: **a `"use server"` file may
only export async functions.** Exporting a plain object like
`INITIAL_SAVE_STATE` from the actions file makes the whole module fail at
evaluation with `A "use server" file can only export async functions, found
object`. Put shared state types and constants in their own module.

Security properties the panel must have, all of them:

- The secret is a path segment compared against an env var, **never in the
  repo**. `openssl rand -hex 24`.
- **Fails closed**: unset or too-short key → `notFound()` for everyone. A blank
  environment variable must not become an open admin page.
- Constant-time comparison (`node:crypto` `timingSafeEqual`), length-checked
  first since that function throws on mismatched lengths.
- `notFound()` on a wrong key, so it is **indistinguishable from any other 404**
   — no "wrong password" response to probe.
- **The server action re-checks the key itself.** Server actions are ordinary
  public HTTP endpoints; a page-level gate does not protect the write path. The
  key rides in a hidden input and is re-verified server-side.

UX that matters on a live call: autofocus and select the name field on load,
submit on Enter (native single-line behaviour) plus Cmd/Ctrl+Enter from the
textarea, and let the real site header/footer wrap the panel so the logo above
the form flips the instant a save lands — the fastest possible confirmation.

## Phase 6 — Make it unfindable

- `robots` metadata on the page: `index: false, follow: false, nocache: true`.
- `X-Robots-Tag: noindex, nofollow, noarchive, nosnippet, noimageindex` as a
  response header in `next.config.ts` for `/ops/:path*`. A header also covers
  redirects and error responses, which have no `<head>`.
- **Do not add the path to `robots.txt`.** That file is public, so a `Disallow`
  line advertises the path's existence — and a crawler blocked from fetching the
  page can never read the `noindex` directive that would actually deindex it.
  Allow crawling, forbid indexing.
- `referrer: "no-referrer"` on the page, so the secret URL cannot leak through
  the `Referer` header.
- Confirm the panel is absent from `sitemap.ts`.
- `export const dynamic = "force-dynamic"` — never prerender or cache it.

## Phase 6b — Provision the hosting (Vercel)

Once the code is in place and pushed, the infrastructure is one command:

```bash
bash "$SKILL/scripts/provision-vercel.sh"          # project inferred from git remote
bash "$SKILL/scripts/provision-vercel.sh" --project my-site   # or name it
```

It creates an Edge Config store and read token, sets `SITE_OPS_KEY`,
`EDGE_CONFIG`, `EDGE_CONFIG_ID`, `VERCEL_API_TOKEN`, `VERCEL_TEAM_ID` and
`NEXT_PUBLIC_SITE_URL` on production + preview, writes `.env.local` so local dev
shares the same key, redeploys, and prints the panel URL. Re-running is safe — an
existing store is reused.

It needs an account-scoped Vercel API token, read from
`~/.config/vercel-white-label-token` (or `$VERCEL_API_TOKEN`). One token covers
every project in the account, so this is a genuine one-time setup.

**Never commit that token, and never inline it into this skill.** A Vercel token
pushed to a public repo is caught by GitHub secret scanning and automatically
revoked by Vercel, usually within minutes — so hardcoding it does not trade
security for convenience, it produces a setup that silently stops working. The
file lives outside any repository for exactly this reason. If a user asks you to
hardcode it, explain that failure mode rather than the security one; it is the
argument that actually decides the question.

Note also that the CLI cannot mint these tokens: both `vercel tokens add` and the
REST endpoint return `403 Cannot create tokens for this app` when authenticated
with a CLI session. Token creation genuinely requires the browser dashboard once.

## Phase 7 — Verify

Save a rebrand through the panel first, so there is something to verify, then:

```bash
bash "$SKILL/scripts/verify.sh" http://localhost:3000 "$SITE_OPS_KEY" \
  --old "Above All" --old-phone 905-399-5670 \
  --old-domain aboveallroofing.ca --new "Kestrel Roofing"
```

It runs `tsc`, lint and build, confirms the key is not committed, probes the
gating, checks the noindex headers and robots/sitemap hygiene, then walks every
URL in `sitemap.xml` asserting the new brand is present and the old brand, phone
and domain are absent. Add `--skip-build` for a fast re-run, `--prefix` if the
path segment is not `ops`.

Two traps that produce false passes:

- **Next's dev error overlay returns HTTP 200.** A `200` proves nothing. Assert
  on *content* — that a known form field is present and that no error marker is.
- **Checking only that the new name appears.** Also assert the old name, old
  phone, old email and old domain are **absent**. The first real bug this
  workflow catches is almost always a brand string in a file that never imported
  the config.

Finally, confirm pages are still statically prerendered in the build output.
Only the panel and genuinely dynamic routes should be `ƒ`. If everything went
dynamic, the config read is not wrapped in the tagged cache and you have traded
the site's performance for a feature nobody sees.

## Pitfalls, collected

| Symptom | Cause |
|---|---|
| `chunking context does not support external modules (request: node:fs)` | A client component imports a module that transitively imports the store. Split pure/server-only (Phase 2). |
| `A "use server" file can only export async functions, found object` | Non-function export in the actions file. Move it to its own module. |
| `Expected 2 arguments, but got 1` on `revalidateTag` | Next 16 wants a second profile argument. See `references/caching.md`. |
| First visitor after a save still sees the old brand | `revalidateTag(tag, "max")` is stale-while-revalidate. Use immediate expiry. |
| Old name survives on one or two pages | Hardcoded string in a file that does not import the config. Re-run the audit. |
| Panel loads but saving does nothing | Store not writable (missing write credentials). The panel should have said so. |
| Visitor's city choice rejected by the form | Validation enum frozen at module load. Use a schema factory. |

## Reference files

- `references/architecture.md` — annotated templates for every file
- `references/storage-drivers.md` — Edge Config, Supabase, KV, file drivers
- `references/caching.md` — correct revalidation per Next version
- `references/leak-checklist.md` — exhaustive sweep list
- `scripts/audit.sh` — pre-flight audit (read-only)
- `scripts/provision-vercel.sh` — one-shot Vercel infrastructure setup
- `scripts/verify.sh` — post-install verification

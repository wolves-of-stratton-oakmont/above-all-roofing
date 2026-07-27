# Leak checklist

A leak is any place the original client's identity survives a rebrand. The
import-graph migration catches maybe 80% of them. This list is the other 20%, and
it is where the demo actually falls over.

Work it top to bottom. The ordering is by "how likely the prospect sees it".

## 1. The link preview — before they open anything

The single highest-impact leak. You text or WhatsApp the URL; the unfurl renders
before any page loads.

- [ ] **OpenGraph image.** If it is a pre-rendered JPEG/PNG, **open it and look
      at it**. These routinely have the company name, phone number and region
      burned in. Do not infer from the filename.
      - Fix properly: delete the static file and generate it per-request with
        `app/opengraph-image.tsx` + `ImageResponse`, reading the live config.
        Photo backgrounds need an absolute URL fetch, which is fragile — a clean
        typographic card in the site's colours is more reliable and looks fine.
      - If you are not doing it now, **say so explicitly**. This is not a detail
        to leave discovered-but-unmentioned.
- [ ] `og:title`, `og:description`, `og:site_name`, `twitter:*` — these come from
      per-page `metadata`, so every static `export const metadata` that names the
      company must become `generateMetadata`.
- [ ] `og:url` and `<link rel="canonical">` — derived from `metadataBase`. A
      rebranded demo pointing at the original client's domain also tells Google
      the real page lives elsewhere.

## 2. Visible on the page

- [ ] **Logo files.** `public/logo.svg`, `logo-dark.svg`, `logo-mark.svg`,
      `app/icon.svg`, `favicon.ico`, `apple-icon.png`. If the wordmark is baked
      into the SVG, either convert it to live text in a `<Logo>` component (best
      — it inherits the brand fonts and stays crisp) or accept it and flag it.
      A mark/monogram with no lettering is fine to keep.
- [ ] **Section eyebrows and headings** — `eyebrow="Why Above All"` is the classic
      miss. Short, easy to skim past, sits in a file that never imported the
      config.
- [ ] **Story / about paragraphs** — "Acme Roofing was built on a simple idea…".
- [ ] **FAQ answers** — insurance, warranty and licensing answers name the legal
      entity. Prefer rewriting to first person ("We are fully insured") over
      plumbing the name through: honest, natural, zero plumbing.
- [ ] **Testimonial quotes** — "Acme found the actual problem…". Same fix.
- [ ] **Image `alt` text** — "The Acme Roofing crew on a job site". Invisible
      until a screen reader or a broken image says it out loud.
- [ ] **Form placeholders** — a sample phone number in the local area code.
- [ ] **Footer legal line** — copyright uses the *legal* name, not the trading name.
- [ ] **Error and 404 pages** — often hardcode a phone number for "call us
      instead". `global-error.tsx` cannot read the store at all; make it neutral.

## 3. Region and geography prose

Invisible when pitching inside the original region, glaring outside it. Confirm
scope with the user before rewriting — this is the biggest chunk of diff.

- [ ] Climate/geography sections ("the Niagara Escarpment", "snow off Lake
      Ontario", "our winters"). Either rewrite location-agnostically or gate them
      behind `site.isOverridden`.
- [ ] Testimonial `city` fields.
- [ ] Gallery / project captions with an `area` field.
- [ ] Area blurbs naming neighbourhoods ("from Aldershot to Alton").
- [ ] Any paragraph directly under a heading that *does* swap — a heading reading
      "Austin, Texas" above a paragraph about the Niagara bench is worse than
      either alone. At minimum fix the adjacent ones.
- [ ] **Sentences that mix a live value with a hardcoded one.** The worst offender
      is usually the homepage hero: `serving {site.primaryCity}, Hamilton and the
      Niagara region` renders as "serving Austin, Hamilton and the Niagara
      region" — self-contradicting, in the most-read sentence on the site. Grep
      for place names on the same line as, or adjacent to, a config interpolation.
- [ ] SEO `keywords` arrays: `["Hamilton roofing", "Niagara roofing"]`.
- [ ] Currency, phone format, date format, spelling conventions
      (eavestrough/gutter, colour/color) if crossing countries.

## 4. Structured data and machine-readable

- [ ] JSON-LD `LocalBusiness` / `Organization`: `name`, `legalName`, `telephone`,
      `email`, `url`, `logo`, `image`, `sameAs`.
- [ ] `address.addressLocality`, `addressRegion`, **`addressCountry`** — a
      hardcoded `"CA"` on a Texas demo is a contradiction a validator will flag.
- [ ] `geo.latitude` / `longitude` — still pointing at the original city. Either
      drop the `geo` node when overridden or accept it (it is not rendered).
- [ ] `areaServed` — must follow the live area list.
- [ ] `sitemap.xml` and `robots.txt` absolute URLs.
- [ ] `manifest.json` / `app/manifest.ts` `name` and `short_name`.

## 5. Outbound links you must not invent

- [ ] **Social profiles.** You cannot invent someone's Facebook or Instagram
      handle, and linking the original client's profile from a rebranded site is
      worse than showing nothing. Drop them when overridden and hide the icons.
- [ ] A Google **search** URL (`google.com/search?q=<name>+<city>`) is safe to
      rebuild — it claims nothing and resolves sensibly for any business.
- [ ] Review-platform links (HomeStars, Yelp, BBB) — same rule as social.
- [ ] Any `mailto:`/`tel:` hardcoded in an `href` rather than derived.

## 6. Infrastructure and leftovers

- [ ] Email templates in the contact API — subject lines and From names.
- [ ] `CONTACT_FROM` / `CONTACT_INBOX` env defaults with the old domain.
- [ ] Server log messages including the company name (harmless, but confusing).
- [ ] `package.json` `name`/`description`, `README.md` — not user-visible; skip
      unless asked.
- [ ] Comments and doc blocks — **not leaks.** Do not churn the diff rewriting
      them; the audit script filters them out for this reason.

## How to sweep

```bash
# Renderable mentions only — comments filtered out
grep -rn "Above All" --include='*.ts' --include='*.tsx' app components lib \
  | grep -vE ':[0-9]+:\s*(\*|//|/\*)'
```

Everything remaining should be *only* the defaults in the config module. Then
sweep the running site, which catches anything grep missed (generated strings,
concatenations, data files):

```bash
bash scripts/verify.sh http://localhost:3000 "$KEY" \
  --old "Above All" --old-phone 905-399-5670 \
  --old-domain aboveallroofing.ca --new "Kestrel Roofing"
```

Assert **absence of the old**, not just presence of the new. Checking only that
the new name appears will pass while a page still shows the old one.

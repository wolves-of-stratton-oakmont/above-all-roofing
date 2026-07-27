# Architecture and file templates

Adapt names to the host project's conventions. The *shape* is what matters —
particularly the pure/server-only split, which exists to stop the store reaching
the browser bundle.

## Contents

- [Module layout and why it is split](#module-layout-and-why-it-is-split)
- [lib/site.ts — the pure module](#libsitets--the-pure-module)
- [lib/liveConfig.ts — server-only accessors](#liblivconfigts--server-only-accessors)
- [lib/opsAuth.ts — the gate](#libopsauthts--the-gate)
- [app/ops/saveState.ts — why this file exists](#appopssavestatets--why-this-file-exists)
- [app/ops/actions.ts — the save action](#appopsactionsts--the-save-action)
- [app/ops/[key]/page.tsx — the gated page](#appopskeypagetsx--the-gated-page)
- [components/ops/OpsPanel.tsx — the form](#componentsopsopspaneltsx--the-form)
- [next.config.ts — headers](#nextconfigts--headers)
- [Migrating consumers](#migrating-consumers)

## Module layout and why it is split

```
lib/site.ts        PURE. defaults + types + derivation. no I/O, no process.env.
lib/siteStore.ts   server-only. drivers, cached read, write, status.
lib/liveConfig.ts  server-only. getSite() / getSiteFresh() / getAreaGroups().
lib/opsAuth.ts     server-only. timing-safe key check.
```

A client component that imports *anything* from a module — even a type — pulls
that module's whole import graph into the browser bundle. If the store lived in
`lib/site.ts`, a header importing `navLinks` would drag `node:fs` client-side and
Turbopack would fail with:

```
the chunking context (unknown) does not support external modules (request: node:fs)
```

blaming the client component rather than the store. So: pure module for anything
a client component might touch, server-only module for I/O. Ambient values (a
deployment URL, a request header) are passed *into* the pure resolver as options
so it never reads `process.env` itself.

## lib/site.ts — the pure module

```ts
import type { SiteOverrides } from "@/lib/siteStore"; // type-only: erased at build

export const siteDefaults = {
  name: "Above All Roofing",
  shortName: "Above All",
  legalName: "Above All Roofing",
  description: "…",                     // keep the original copy verbatim
  phone: { display: "905-399-5670", href: "tel:+19053995670", e164: "+19053995670" },
  email: { display: "info@example.ca", href: "mailto:info@example.ca" },
  primaryCity: "Stoney Creek",
  region: "Ontario",
  regionShort: "ON",
  country: "Canada",
  serviceRegion: "Greater Hamilton & Niagara region",
  hours: [/* … */] as ReadonlyArray<{ day: string; time: string }>,
  social: { facebook: "…", instagram: "…", google: "…" } as Record<string, string>,
  url: "https://www.example.ca",
  ogImage: "/images/og/default.jpg",
};

export type Site = Omit<typeof siteDefaults, "name" | "phone" | "email"> & {
  name: string;
  phone: { display: string; href: string; e164: string };
  email: { display: string; href: string };
  /** True when the panel has changed anything. Gates rebrand-only behaviour. */
  isOverridden: boolean;
};

/* ---------------------------------------------------------------- derivation */

/** Trade words the logo splits on. Longest first so the greediest match wins. */
const TRADE_WORDS = [
  "Roofing & Exteriors", "Roofing Company", "Contracting", "Construction",
  "Exteriors", "Roofing", "Roofers", "Roof",
];

/**
 * "Kestrel Roofing" -> { word: "Kestrel", label: "Roofing" } for the two-line
 * lockup. A name with no trade word returns label: null, and the logo renders a
 * single line rather than inventing a second one.
 */
export function splitBrand(name: string): { word: string; label: string | null } {
  const t = name.trim();
  for (const trade of TRADE_WORDS) {
    const i = t.toLowerCase().lastIndexOf(trade.toLowerCase());
    if (i > 0 && i + trade.length === t.length) {
      const word = t.slice(0, i).replace(/[\s,&-]+$/, "").trim();
      if (word) return { word, label: t.slice(i).trim() };
    }
  }
  return { word: t, label: null };
}

/**
 * Accepts "(512) 555-0142", "512.555.0142", "+44 20 7946 0958".
 * A bare 10-digit number is assumed North American; anything else passes through
 * so a valid international number is never mangled.
 */
export function derivePhone(input: string): Site["phone"] {
  const display = input.trim();
  const digits = display.replace(/\D/g, "");
  const e164 =
    display.startsWith("+")                          ? `+${digits}`
    : digits.length === 10                           ? `+1${digits}`
    : digits.length === 11 && digits.startsWith("1") ? `+${digits}`
    : `+${digits}`;
  return { display, href: `tel:${e164}`, e164 };
}

/**
 * People type region names into a "city" field all the time — "Greater Toronto
 * Area", "Niagara Region", "Orange County". Wrapping those again yields
 * "Greater Greater Toronto Area area", so pass them through untouched.
 * Worth guarding: this reads fine in testing with "Austin" and breaks on the
 * first real prospect who works a metro rather than a town.
 */
function deriveServiceRegion(primaryCity: string): string {
  if (/\b(greater|region|area|county|metro|valley|coast)\b/i.test(primaryCity)) {
    return primaryCity;
  }
  return `Greater ${primaryCity} area`;
}

export type ResolveOptions = {
  /** Origin this deployment is served from; keeps canonical/og:url off the
   *  original client's domain once rebranded. Supplied by lib/liveConfig. */
  deployUrl?: string;
};

export function resolveSite(o: SiteOverrides, opts: ResolveOptions = {}): Site {
  const name  = o.name?.trim() || siteDefaults.name;
  const areas = (o.serviceAreas ?? []).map((a) => a.trim()).filter(Boolean);
  const areasOverridden = areas.length > 0;

  const primaryCity = areasOverridden ? areas[0] : siteDefaults.primaryCity;
  // "the {serviceRegion}" has to read correctly for any town. Only derived when
  // the areas actually changed — otherwise the hand-written phrase is better.
  const serviceRegion = areasOverridden
    ? deriveServiceRegion(primaryCity)
    : siteDefaults.serviceRegion;

  const email = o.email?.trim() || siteDefaults.email.display;

  const isOverridden = Boolean(
    o.name?.trim() || o.phone?.trim() || o.email?.trim() ||
    areasOverridden || o.region?.trim() || o.regionShort?.trim(),
  );

  return {
    ...siteDefaults,
    name,
    shortName: splitBrand(name).word || name,
    legalName: name,
    phone: o.phone?.trim() ? derivePhone(o.phone) : siteDefaults.phone,
    email: { display: email, href: `mailto:${email}` },
    primaryCity,
    region:      o.region?.trim()      || siteDefaults.region,
    regionShort: o.regionShort?.trim() || siteDefaults.regionShort,
    serviceRegion,
    description: isOverridden
      ? `${name} is a locally owned … serving ${primaryCity} and the ${serviceRegion}. …`
      : siteDefaults.description,
    // Real handles cannot be invented for another company, so they are dropped
    // on rebrand and the footer hides those icons. A Google SEARCH url claims
    // nothing, so it is safe to rebuild.
    social: {
      ...(isOverridden ? {} : {
        facebook: siteDefaults.social.facebook,
        instagram: siteDefaults.social.instagram,
      }),
      google: `https://www.google.com/search?q=${encodeURIComponent(`${name} ${primaryCity}`)}`,
    },
    url: isOverridden && opts.deployUrl ? opts.deployUrl : siteDefaults.url,
    isOverridden,
  };
}
```

Keep `navLinks` and similar static lists in this module — that is what client
components import.

## lib/liveConfig.ts — server-only accessors

```ts
import "server-only";
import { readOverrides, readOverridesFresh } from "@/lib/siteStore";
import { resolveSite, type Site } from "@/lib/site";
import { areaDefaults, buildServiceAreas, type ServiceArea } from "@/lib/serviceAreas";

function deployUrl(): string | undefined {
  const explicit = process.env.NEXT_PUBLIC_SITE_URL?.trim();
  if (explicit) return explicit.replace(/\/$/, "");
  const host = process.env.VERCEL_PROJECT_PRODUCTION_URL?.trim()
            || process.env.VERCEL_URL?.trim();
  return host ? `https://${host.replace(/\/$/, "")}` : undefined;
}

export async function getSite(): Promise<Site> {
  return resolveSite(await readOverrides(), { deployUrl: deployUrl() });
}

/** Bypasses the cache — the panel must show what is genuinely stored. */
export async function getSiteFresh(): Promise<Site> {
  return resolveSite(await readOverridesFresh(), { deployUrl: deployUrl() });
}

/** One call for the three views pages need, so a page reads the store once. */
export async function getAreaGroups() {
  const areas = await getServiceAreas();
  return {
    areas,
    primaryArea: areas.find((a) => a.primary) ?? areas[0],
    nearbyAreas: areas.filter((a) => !a.primary),
    names: areas.map((a) => a.name),
  };
}

export async function getServiceAreas(): Promise<ServiceArea[]> {
  const names = ((await readOverrides()).serviceAreas ?? [])
    .map((n) => n.trim()).filter(Boolean);
  return names.length > 0 ? buildServiceAreas(names) : areaDefaults;
}
```

### Generated area blurbs

Hand-written area copy names real geography, so it cannot be reused for new
towns. Keep the originals for the un-overridden case and generate for the rest,
rotating templates by index so the grid is not the same sentence twelve times.
Every template must read naturally with **any** town substituted — no climate,
no landmarks:

```ts
const GENERIC_BLURBS = [
  (c: string) => `Full replacement, repair and eavestrough service throughout ${c} and the surrounding area.`,
  (c: string) => `Shingle, flat-roof and repair work for ${c} homes — same crew, same standards.`,
  (c: string) => `Storm damage response, repairs and complete replacements for ${c} homeowners.`,
  // …
];

export function buildServiceAreas(names: string[]): ServiceArea[] {
  return names.map((name, i) => ({
    name,
    primary: i === 0,
    blurb: i === 0
      ? `Our home base. We know ${name}'s housing stock and the weather that beats on it.`
      : GENERIC_BLURBS[(i - 1) % GENERIC_BLURBS.length](name),
  }));
}
```

## lib/opsAuth.ts — the gate

```ts
import "server-only";
import { timingSafeEqual } from "node:crypto";

/** 24 hex chars ≈ 96 bits. Below this the panel refuses to open at all. */
const MIN_KEY_LENGTH = 24;

export function isValidOpsKey(candidate: string): boolean {
  const expected = process.env.SITE_OPS_KEY;
  // Fail closed: an accidentally-empty env var must never open the panel.
  if (!expected || expected.length < MIN_KEY_LENGTH) return false;

  const a = Buffer.from(candidate, "utf8");
  const b = Buffer.from(expected, "utf8");
  // timingSafeEqual throws on length mismatch, so compare lengths first. This
  // leaks the key's length, which is not a useful secret.
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}
```

## app/ops/saveState.ts — why this file exists

A `"use server"` file may export **only async functions**. Putting a plain
object there fails at module evaluation:

```
A "use server" file can only export async functions, found object.
```

So the state type and its initial constant live separately:

```ts
export type SaveState = {
  status: "idle" | "saved" | "error";
  message: string;
  fieldErrors?: Record<string, string>;
  savedAt?: string;
};

export const INITIAL_SAVE_STATE: SaveState = { status: "idle", message: "" };
```

## app/ops/actions.ts — the save action

```ts
"use server";

import { revalidatePath, revalidateTag } from "next/cache";
import { z } from "zod";
import { isValidOpsKey } from "@/lib/opsAuth";
import { siteDefaults } from "@/lib/site";
import { SITE_CONFIG_TAG, writeOverrides, type SiteOverrides } from "@/lib/siteStore";
import type { SaveState } from "@/app/ops/saveState";

/** Blank clears the override and falls back to the compiled-in default. */
const optionalLine = (max: number, label: string) =>
  z.string().trim().max(max, `${label} is too long (max ${max}).`)
   .transform((v) => (v === "" ? undefined : v));

const formSchema = z.object({
  name: optionalLine(60, "Company name")
    .refine((v) => v === undefined || v.length >= 2, "Needs at least 2 characters."),
  phone: optionalLine(24, "Phone")
    .refine((v) => v === undefined || (v.match(/\d/g)?.length ?? 0) >= 7, "Needs 7+ digits."),
  email: optionalLine(80, "Email")
    .refine((v) => v === undefined || z.email().safeParse(v).success, "Doesn't look right."),
  region: optionalLine(40, "Region"),
  regionShort: optionalLine(8, "Region code"),
  // One per line, or comma-separated, or both. First entry is the home base.
  serviceAreas: z.string().max(1200)
    .transform((raw) => raw.split(/[\n,]/).map((s) => s.trim()).filter(Boolean))
    .refine((l) => l.length <= 24, "At most 24 towns.")
    .refine((l) => l.every((t) => t.length >= 2 && t.length <= 40), "2–40 characters each.")
    .transform((l) => (l.length === 0 ? undefined : l)),
});

export async function saveSiteConfig(_prev: SaveState, fd: FormData): Promise<SaveState> {
  // Server actions are public HTTP endpoints. The page-level gate does not
  // protect this path, so re-authorise here independently.
  if (!isValidOpsKey(String(fd.get("key") ?? ""))) {
    return { status: "error", message: "Not authorised." };
  }

  const parsed = formSchema.safeParse({
    name: String(fd.get("name") ?? ""),
    phone: String(fd.get("phone") ?? ""),
    email: String(fd.get("email") ?? ""),
    region: String(fd.get("region") ?? ""),
    regionShort: String(fd.get("regionShort") ?? ""),
    serviceAreas: String(fd.get("serviceAreas") ?? ""),
  });

  if (!parsed.success) {
    const fieldErrors: Record<string, string> = {};
    for (const i of parsed.error.issues) {
      const f = String(i.path[0] ?? "");
      if (f && !fieldErrors[f]) fieldErrors[f] = i.message;
    }
    return { status: "error", message: "Please fix the highlighted fields.", fieldErrors };
  }

  const savedAt = new Date().toISOString();
  const next: SiteOverrides = { ...parsed.data, updatedAt: savedAt };

  try {
    await writeOverrides(next);
  } catch (err) {
    console.error("[ops] save failed:", err);
    return {
      status: "error",
      message: err instanceof Error
        ? `Save failed — nothing changed. ${err.message}`
        : "Save failed — nothing changed.",
    };
  }

  // { expire: 0 } NOT the recommended "max" profile. "max" is
  // stale-while-revalidate, so the first visitor after a save would still get
  // the OLD name — and that visitor is the prospect being told to open the link
  // right now. Expire immediately; their request blocks for a few ms instead.
  revalidateTag(SITE_CONFIG_TAG, { expire: 0 });
  // The tag refreshes the data; this sweeps every prerendered page under the
  // root layout so no already-rendered HTML survives with the old brand.
  revalidatePath("/", "layout");

  return {
    status: "saved",
    message: `Live now as ${parsed.data.name ?? siteDefaults.name}.`,
    savedAt,
  };
}
```

See `caching.md` for the correct `revalidateTag` signature on other versions.

## app/ops/[key]/page.tsx — the gated page

```tsx
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { isValidOpsKey } from "@/lib/opsAuth";
import { readOverridesFresh, storeStatus } from "@/lib/siteStore";
import { getSiteFresh } from "@/lib/liveConfig";
import { OpsPanel } from "@/components/ops/OpsPanel";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  return {
    title: "Site control",
    referrer: "no-referrer", // the secret must not leak via Referer
    robots: {
      index: false, follow: false, nocache: true,
      googleBot: { index: false, follow: false, noimageindex: true },
    },
  };
}

export default async function OpsPage({ params }: { params: Promise<{ key: string }> }) {
  const { key } = await params;

  // Wrong key AND unset key both land here — indistinguishable from any 404,
  // so there is no "wrong password" signal to probe against.
  if (!isValidOpsKey(key)) notFound();

  const [overrides, live] = await Promise.all([readOverridesFresh(), getSiteFresh()]);
  return <OpsPanel opsKey={key} overrides={overrides} status={storeStatus()} live={live} />;
}
```

Leave the site's real header/footer wrapping this page. It looks unusual for an
admin tool, but it means the logo above the form flips the moment a save lands —
the fastest confirmation available, and exactly what you want mid-call.

## components/ops/OpsPanel.tsx — the form

Key points rather than the full file:

```tsx
"use client";
import { useActionState, useEffect, useRef, useState } from "react";
import { saveSiteConfig } from "@/app/ops/actions";
import { INITIAL_SAVE_STATE, type SaveState } from "@/app/ops/saveState";

const [state, formAction, pending] =
  useActionState<SaveState, FormData>(saveSiteConfig, INITIAL_SAVE_STATE);
```

- `<form action={formAction}>` — Enter in any single-line input submits natively.
- Cmd/Ctrl+Enter submits from anywhere including the textarea:
  ```tsx
  function onKeyDown(e: React.KeyboardEvent<HTMLFormElement>) {
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      formRef.current?.requestSubmit();
    }
  }
  ```
- `<input type="hidden" name="key" value={opsKey} />` — attacker-controllable by
  definition, which is why the action re-validates it.
- Autofocus **and select** the name field on mount: you are usually replacing a
  previous prospect's name, so select-all means one keystroke to overwrite.
- Controlled inputs so one "Reset everything" button can blank them all.
- Placeholders show the defaults, so blank visibly means "fall back to default".
- Render the store status prominently. If the store is read-only, say so before
  someone types a name and believes it published.
- A "Currently live" block (name, phone, email, home base, region phrase, last
  saved) so there is no ambiguity about what the world is seeing.
- Reuse the host site's design tokens; the panel should look like it belongs.

## next.config.ts — headers

```ts
async headers() {
  return [{
    // A header also covers redirects and error responses, which have no <head>
    // for a meta tag. Belt and braces with the page's robots metadata.
    source: "/ops/:path*",
    headers: [
      { key: "X-Robots-Tag", value: "noindex, nofollow, noarchive, nosnippet, noimageindex" },
      { key: "Cache-Control", value: "no-store, max-age=0, must-revalidate" },
    ],
  }];
}
```

If the project shows a multiple-lockfile warning, set `turbopack: { root: __dirname }`
— otherwise Turbopack may infer a parent directory as the project root.

## Migrating consumers

Server component:

```diff
-import { site } from "@/lib/site";
+import { getSite } from "@/lib/liveConfig";

-export function HomeHero() {
+export async function HomeHero() {
+  const site = await getSite();
   return ( /* unchanged */ );
```

Client component — props from the server parent, no context provider for two or
three components:

```diff
-import { site } from "@/lib/site";
+import { navLinks, type Site } from "@/lib/site";   // pure module only

-export function Header() {
+export function Header({ name, phone }: { name: string; phone: Site["phone"] }) {
```

Static metadata that names the company or region:

```diff
-export const metadata: Metadata = {
-  description: "Above All Roofing serves Stoney Creek…",
-};
+export async function generateMetadata(): Promise<Metadata> {
+  const site = await getSite();
+  return { description: `${site.name} serves ${site.primaryCity}…` };
+}
```

Validation built from the config must become a factory:

```diff
-export const estimateSchema = z.object({ city: z.enum(cityNames), … });
+export function makeEstimateSchema(cityOptions: SelectOption[]) {
+  const cityValues = cityOptions.map((o) => o.value) as [string, ...string[]];
+  return z.object({ city: z.enum(cityValues), … });
+}
```

Both the client form and the API route call the factory, so they still cannot
drift — but the accepted cities now match the dropdown the visitor actually saw.

### Automating the mechanical pass

A short script handles the repetitive part safely — find the function signature,
insert the await as the first statement of the body:

```python
import pathlib
for path, fname in FILES.items():
    p = pathlib.Path(path); s = p.read_text()
    s = s.replace('import { site } from "@/lib/site";',
                  'import { getSite } from "@/lib/liveConfig";')
    s = s.replace(f"function {fname}", f"async function {fname}", 1)
    i = s.index(f"async function {fname}")
    op = s.index("(", i); depth, j = 0, op          # match the param list
    while True:
        if s[j] == "(": depth += 1
        elif s[j] == ")":
            depth -= 1
            if depth == 0: break
        j += 1
    body = s.index("{", j)
    p.write_text(s[:body+1] + "\n  const site = await getSite();" + s[body+1:])
```

Beware ordering when doing bulk string replacement: replacing `{site.phone.display}`
before `` `${site.phone.display}` `` corrupts the second pattern, because the
first is a substring of it. Do the longest, most specific replacements first,
then grep for stragglers.

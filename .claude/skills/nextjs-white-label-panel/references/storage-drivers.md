# Storage drivers

The store holds one small JSON blob. Requirements: survives restarts, is shared
across every serverless instance, and propagates globally in seconds.

Whichever primary driver you pick, **always** ship the local-file fallback too.
The person testing this is often not the person who set up the cloud account, and
`npm run dev` working with zero credentials removes a whole class of confusion.

## The shared contract

```ts
import "server-only";
import { unstable_cache } from "next/cache";

export const SITE_CONFIG_TAG = "site-config";
const STORE_KEY = "siteConfig";

export type SiteOverrides = {
  name?: string;
  phone?: string;
  email?: string;
  serviceAreas?: string[];
  region?: string;
  regionShort?: string;
  updatedAt?: string;
};

export type StoreStatus = {
  driver: "edge-config" | "supabase" | "kv" | "file";
  /** False when the store can be read but not written (missing credentials). */
  writable: boolean;
  /** Shown verbatim in the panel. Tell the truth here. */
  detail: string;
};

async function readUncached(): Promise<SiteOverrides> {
  try {
    return /* driver read */;
  } catch (err) {
    // A store outage must never take the website down. Fall back to defaults.
    console.error("[siteStore] read failed:", err);
    return {};
  }
}

/**
 * Cached with a tag and no time-based expiry: the value only changes when
 * someone saves, and the save revalidates the tag. Without this every page on
 * the site would opt into dynamic rendering just to read four strings.
 */
export const readOverrides = unstable_cache(readUncached, ["site-overrides"], {
  tags: [SITE_CONFIG_TAG],
});

/** Uncached, for the panel — it must show what is genuinely stored. */
export function readOverridesFresh(): Promise<SiteOverrides> {
  return readUncached();
}
```

Always validate the shape on read. The blob is written by the panel, but it is
also hand-editable in a dashboard, so do not trust it:

```ts
function isOverrides(v: unknown): v is SiteOverrides {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return false;
  const o = v as Record<string, unknown>;
  const strOk = (k: string) => o[k] === undefined || typeof o[k] === "string";
  const areasOk = o.serviceAreas === undefined ||
    (Array.isArray(o.serviceAreas) && o.serviceAreas.every((a) => typeof a === "string"));
  return ["name","phone","email","region","regionShort","updatedAt"].every(strOk) && areasOk;
}
```

## Vercel Edge Config

Best fit on Vercel: replicated globally, reads are effectively free, purpose-built
for config. Reads and writes use *different* credentials, which is the main
gotcha — a project can easily end up readable but not writable.

`npm i @vercel/edge-config`

```ts
const EDGE_API = "https://api.vercel.com/v1/edge-config";

const hasRead  = () => Boolean(process.env.EDGE_CONFIG);
const hasWrite = () => Boolean(process.env.EDGE_CONFIG_ID && process.env.VERCEL_API_TOKEN);

async function readFromEdgeConfig(): Promise<SiteOverrides> {
  // Lazy import so the SDK is never bundled when the file driver is in use.
  const { get } = await import("@vercel/edge-config");
  const value = await get<SiteOverrides>(STORE_KEY);
  return isOverrides(value) ? value : {};
}

async function writeToEdgeConfig(next: SiteOverrides): Promise<void> {
  const url = new URL(`${EDGE_API}/${process.env.EDGE_CONFIG_ID}/items`);
  if (process.env.VERCEL_TEAM_ID) url.searchParams.set("teamId", process.env.VERCEL_TEAM_ID);

  const res = await fetch(url, {
    method: "PATCH",
    headers: {
      Authorization: `Bearer ${process.env.VERCEL_API_TOKEN}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ items: [{ operation: "upsert", key: STORE_KEY, value: next }] }),
    cache: "no-store",
  });

  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`Edge Config write failed (${res.status} ${res.statusText}): ${body.slice(0, 400)}`);
  }
}

export function storeStatus(): StoreStatus {
  if (hasRead()) {
    return hasWrite()
      ? { driver: "edge-config", writable: true,
          detail: "Vercel Edge Config — saves go live globally within seconds." }
      : { driver: "edge-config", writable: false,
          detail: "Edge Config is readable but not writable: set EDGE_CONFIG_ID and VERCEL_API_TOKEN to enable saving." };
  }
  return { driver: "file", writable: true,
           detail: "Local file (.data/site-config.json) — development only. Set EDGE_CONFIG for production." };
}
```

Setup for the user:

1. Vercel dashboard → Storage → Create Database → **Edge Config**.
2. Connect it to the project. Vercel then injects `EDGE_CONFIG` on deployments
   automatically; you only need it in `.env.local` to test locally against it.
3. Copy the store ID (`ecfg_…`) → `EDGE_CONFIG_ID`.
4. Create a token at vercel.com/account/settings/tokens with write access →
   `VERCEL_API_TOKEN`.
5. `VERCEL_TEAM_ID` only if the project belongs to a team.

Edge Config is rate-limited on writes and not meant for high-frequency updates —
irrelevant here (a handful of saves a day), but do not repurpose it as a database.

## Supabase / Postgres

Host-agnostic and the right pick when the project already uses Supabase.

```sql
create table site_config (
  id int primary key default 1,
  value jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  constraint single_row check (id = 1)
);
insert into site_config (id, value) values (1, '{}'::jsonb) on conflict do nothing;

alter table site_config enable row level security;
-- Anonymous read is fine (this is public site copy). Writes go through the
-- service-role key from the server action, which bypasses RLS.
create policy "public read" on site_config for select using (true);
```

```ts
async function readFromSupabase(): Promise<SiteOverrides> {
  const res = await fetch(
    `${process.env.SUPABASE_URL}/rest/v1/site_config?id=eq.1&select=value`,
    { headers: { apikey: process.env.SUPABASE_ANON_KEY!,
                 Authorization: `Bearer ${process.env.SUPABASE_ANON_KEY}` },
      cache: "no-store" },
  );
  if (!res.ok) throw new Error(`Supabase read failed: ${res.status}`);
  const rows = await res.json();
  const value = rows?.[0]?.value;
  return isOverrides(value) ? value : {};
}

async function writeToSupabase(next: SiteOverrides): Promise<void> {
  const res = await fetch(`${process.env.SUPABASE_URL}/rest/v1/site_config?id=eq.1`, {
    method: "PATCH",
    headers: {
      apikey: process.env.SUPABASE_SERVICE_ROLE_KEY!,   // server-only, never NEXT_PUBLIC_
      Authorization: `Bearer ${process.env.SUPABASE_SERVICE_ROLE_KEY}`,
      "Content-Type": "application/json",
      Prefer: "return=minimal",
    },
    body: JSON.stringify({ value: next, updated_at: new Date().toISOString() }),
  });
  if (!res.ok) throw new Error(`Supabase write failed: ${res.status} ${await res.text()}`);
}
```

## Vercel KV / Upstash Redis

```ts
// npm i @vercel/kv
async function readFromKv(): Promise<SiteOverrides> {
  const { kv } = await import("@vercel/kv");
  const value = await kv.get<SiteOverrides>(STORE_KEY);
  return isOverrides(value) ? value : {};
}

async function writeToKv(next: SiteOverrides): Promise<void> {
  const { kv } = await import("@vercel/kv");
  await kv.set(STORE_KEY, next);
}
```

## Local JSON file — the fallback

Development only, unless deploying to a real server with a persistent disk.
Writes vanish on serverless.

```ts
import { promises as fs } from "node:fs";
import path from "node:path";

const FILE_PATH = path.join(process.cwd(), ".data", "site-config.json");

async function readFromFile(): Promise<SiteOverrides> {
  try {
    const parsed: unknown = JSON.parse(await fs.readFile(FILE_PATH, "utf-8"));
    return isOverrides(parsed) ? parsed : {};
  } catch {
    return {};   // missing file just means "no overrides yet"
  }
}

async function writeToFile(next: SiteOverrides): Promise<void> {
  await fs.mkdir(path.dirname(FILE_PATH), { recursive: true });
  await fs.writeFile(FILE_PATH, `${JSON.stringify(next, null, 2)}\n`, "utf-8");
}
```

Add `/.data/` to `.gitignore`.

## The write entry point

Refuse early and loudly when the store cannot be written, so the panel reports it
instead of appearing to succeed:

```ts
export async function writeOverrides(next: SiteOverrides): Promise<StoreStatus> {
  const status = storeStatus();
  if (status.driver === "edge-config" && !status.writable) throw new Error(status.detail);
  if (status.driver === "edge-config") await writeToEdgeConfig(next);
  else await writeToFile(next);
  return status;
}
```

## Environment variables to document

Put these in `.env.example` with the setup steps inline — whoever deploys this
will not have read the code.

```bash
# The panel lives at /ops/<SITE_OPS_KEY>. The key IS the password.
#   openssl rand -hex 24
# Unset or shorter than 24 chars => the panel 404s for everyone (fails closed).
SITE_OPS_KEY=

# Edge Config. With none of these set, the panel falls back to a local file that
# does NOT persist on serverless hosts.
EDGE_CONFIG=          # read path; injected by Vercel when the store is linked
EDGE_CONFIG_ID=       # ecfg_… ; write path
VERCEL_API_TOKEN=     # write path
VERCEL_TEAM_ID=       # only on team accounts

# Optional: canonical origin for a rebranded deployment. Falls back to
# VERCEL_PROJECT_PRODUCTION_URL, then the compiled-in default.
NEXT_PUBLIC_SITE_URL=
```

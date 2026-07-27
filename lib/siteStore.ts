/**
 * Live-config store — the persistence layer behind the private control panel.
 *
 * Holds a SMALL set of overrides (company name, phone, email, service areas)
 * that are merged over the compiled-in defaults in lib/site.ts. Nothing here is
 * required: with no overrides stored, the site renders exactly as it does today.
 *
 * TWO DRIVERS, chosen automatically:
 *
 *   • Vercel Edge Config (production). Reads come from `EDGE_CONFIG`, the
 *     connection string Vercel injects when an Edge Config store is linked to
 *     the project. Writes go through the Vercel REST API, which needs
 *     `EDGE_CONFIG_ID` + `VERCEL_API_TOKEN` (and `VERCEL_TEAM_ID` on a team
 *     account). Edge Config is replicated globally, so a write is visible to
 *     every visitor worldwide within seconds.
 *
 *   • Local JSON file (development). When no Edge Config connection string is
 *     present we read/write `.data/site-config.json` so `npm run dev` works
 *     with zero credentials. This file is gitignored and does NOT survive on
 *     serverless hosts — it is a development convenience, not a production
 *     store.
 *
 * Reads are wrapped in `unstable_cache` under the SITE_CONFIG_TAG tag, so pages
 * stay statically rendered and a save invalidates them on demand (see
 * app/ops/actions.ts). Without that, every page on the site would opt into
 * dynamic rendering just to read four strings.
 */

import "server-only";
import { unstable_cache } from "next/cache";
import { promises as fs } from "node:fs";
import path from "node:path";

/** Cache tag every config read is filed under; revalidated on save. */
export const SITE_CONFIG_TAG = "site-config";

/** Key the override blob lives under, in Edge Config or in the JSON file. */
const STORE_KEY = "siteConfig";

/** Local development fallback location (gitignored). */
const FILE_PATH = path.join(process.cwd(), ".data", "site-config.json");

/**
 * The overridable surface. Every field is optional — an absent field means
 * "use the compiled-in default from lib/site.ts".
 */
export type SiteOverrides = {
  /** Company name, e.g. "Kestrel Roofing". Drives the logo + all copy. */
  name?: string;
  /** Phone as it should be displayed; tel: links are derived from it. */
  phone?: string;
  /** Contact email; the mailto: link is derived from it. */
  email?: string;
  /** Service-area towns, most important first. The first is the home base. */
  serviceAreas?: string[];
  /** Full region/state name, e.g. "Texas". Pairs with serviceAreas. */
  region?: string;
  /** Short region/state code, e.g. "TX". */
  regionShort?: string;
  /** ISO timestamp of the last save. Written automatically. */
  updatedAt?: string;
};

/** Which driver is active, and whether it can actually be written to. */
export type StoreStatus = {
  driver: "edge-config" | "file";
  /** False when Edge Config can be read but not written (missing write env). */
  writable: boolean;
  /** Human-readable explanation, shown in the control panel. */
  detail: string;
};

const EDGE_API = "https://api.vercel.com/v1/edge-config";

function hasEdgeConfigRead(): boolean {
  return Boolean(process.env.EDGE_CONFIG);
}

function hasEdgeConfigWrite(): boolean {
  return Boolean(process.env.EDGE_CONFIG_ID && process.env.VERCEL_API_TOKEN);
}

/** Describe the active driver so the panel can tell the truth about it. */
export function storeStatus(): StoreStatus {
  if (hasEdgeConfigRead()) {
    if (hasEdgeConfigWrite()) {
      return {
        driver: "edge-config",
        writable: true,
        detail: "Vercel Edge Config — saves go live globally within seconds.",
      };
    }
    // Name ONLY what is actually missing. Listing both variables when one is
    // already set sends whoever is fixing this to re-check something correct.
    const missing = [
      !process.env.EDGE_CONFIG_ID && "EDGE_CONFIG_ID",
      !process.env.VERCEL_API_TOKEN && "VERCEL_API_TOKEN",
    ].filter(Boolean);

    return {
      driver: "edge-config",
      writable: false,
      detail:
        `Edge Config is readable but not writable — saving is disabled. Missing: ${missing.join(" and ")}. ` +
        `Create a token at vercel.com/account/settings/tokens, add it to the project's environment variables, then redeploy.`,
    };
  }
  return {
    driver: "file",
    writable: true,
    detail:
      "Local file (.data/site-config.json) — development only. Set EDGE_CONFIG to use Edge Config in production.",
  };
}

/* -------------------------------------------------------------------------- */
/* Reading                                                                    */
/* -------------------------------------------------------------------------- */

async function readFromEdgeConfig(): Promise<SiteOverrides> {
  // Imported lazily so the SDK is never pulled in when the file driver is used.
  const { get } = await import("@vercel/edge-config");
  const value = await get<SiteOverrides>(STORE_KEY);
  return isOverrides(value) ? value : {};
}

async function readFromFile(): Promise<SiteOverrides> {
  try {
    const raw = await fs.readFile(FILE_PATH, "utf-8");
    const parsed: unknown = JSON.parse(raw);
    return isOverrides(parsed) ? parsed : {};
  } catch {
    // Missing or unreadable file simply means "no overrides yet".
    return {};
  }
}

async function readUncached(): Promise<SiteOverrides> {
  try {
    return hasEdgeConfigRead()
      ? await readFromEdgeConfig()
      : await readFromFile();
  } catch (err) {
    // A store outage must never take the website down — fall back to defaults.
    console.error("[siteStore] failed to read overrides:", err);
    return {};
  }
}

/**
 * Read the current overrides. Cached under SITE_CONFIG_TAG with no time-based
 * expiry: the value only changes when someone saves, and the save revalidates
 * the tag.
 */
export const readOverrides = unstable_cache(readUncached, ["site-overrides"], {
  tags: [SITE_CONFIG_TAG],
});

/**
 * Read the overrides bypassing the cache. Used by the control panel so the form
 * always shows what is actually stored, even mid-revalidation.
 */
export function readOverridesFresh(): Promise<SiteOverrides> {
  return readUncached();
}

/* -------------------------------------------------------------------------- */
/* Writing                                                                    */
/* -------------------------------------------------------------------------- */

async function writeToEdgeConfig(next: SiteOverrides): Promise<void> {
  const id = process.env.EDGE_CONFIG_ID;
  const token = process.env.VERCEL_API_TOKEN;
  const team = process.env.VERCEL_TEAM_ID;

  const url = new URL(`${EDGE_API}/${id}/items`);
  if (team) url.searchParams.set("teamId", team);

  const res = await fetch(url, {
    method: "PATCH",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      items: [{ operation: "upsert", key: STORE_KEY, value: next }],
    }),
    cache: "no-store",
  });

  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(
      `Edge Config write failed (${res.status} ${res.statusText}): ${body.slice(0, 400)}`,
    );
  }
}

async function writeToFile(next: SiteOverrides): Promise<void> {
  await fs.mkdir(path.dirname(FILE_PATH), { recursive: true });
  await fs.writeFile(FILE_PATH, `${JSON.stringify(next, null, 2)}\n`, "utf-8");
}

/**
 * Persist the overrides. Throws with a human-readable message on failure so the
 * control panel can show exactly what went wrong instead of a generic error.
 */
export async function writeOverrides(next: SiteOverrides): Promise<StoreStatus> {
  const status = storeStatus();

  if (status.driver === "edge-config" && !status.writable) {
    throw new Error(status.detail);
  }

  if (status.driver === "edge-config") {
    await writeToEdgeConfig(next);
  } else {
    await writeToFile(next);
  }

  return status;
}

/* -------------------------------------------------------------------------- */
/* Validation                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * Structural guard for whatever comes back out of the store. The stored blob is
 * only ever written by the panel, but it is also hand-editable in the Vercel
 * dashboard, so we refuse to trust its shape.
 */
function isOverrides(value: unknown): value is SiteOverrides {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const v = value as Record<string, unknown>;
  const stringOk = (k: string) => v[k] === undefined || typeof v[k] === "string";
  const areasOk =
    v.serviceAreas === undefined ||
    (Array.isArray(v.serviceAreas) &&
      v.serviceAreas.every((a) => typeof a === "string"));

  return (
    ["name", "phone", "email", "region", "regionShort", "updatedAt"].every(
      stringOk,
    ) && areasOk
  );
}

/**
 * The live-config accessors — the ONE place the website reads what is currently
 * configured. Everything else (lib/site.ts, lib/serviceAreas.ts) is pure data
 * and derivation with no I/O.
 *
 * This split matters: `lib/site.ts` exports things client components legitimately
 * need (`navLinks`, `splitBrand`, the `Site` type). If the store lived in that
 * module, importing a type from it would drag the store — and `node:fs` — into
 * the browser bundle. Keeping the I/O here means client components can import
 * the pure module freely, and only server components reach for this one.
 *
 * These functions are cheap to call repeatedly: `readOverrides` is cached under
 * a single tag, so a page that calls `getSite()` in eight components performs one
 * store read per revalidation, not eight.
 */

import "server-only";
import { readOverrides, readOverridesFresh } from "@/lib/siteStore";
import { resolveSite, type Site } from "@/lib/site";
import {
  areaDefaults,
  buildServiceAreas,
  type ServiceArea,
} from "@/lib/serviceAreas";

/**
 * The origin this deployment is served from, so a rebranded demo can advertise
 * its own URL rather than the real company's domain. Prefers an explicit
 * NEXT_PUBLIC_SITE_URL, then the Vercel-provided production/preview host.
 * Returns undefined locally, which leaves the compiled-in default in place.
 */
function deployUrl(): string | undefined {
  const explicit = process.env.NEXT_PUBLIC_SITE_URL?.trim();
  if (explicit) return explicit.replace(/\/$/, "");

  const host =
    process.env.VERCEL_PROJECT_PRODUCTION_URL?.trim() ||
    process.env.VERCEL_URL?.trim();

  return host ? `https://${host.replace(/\/$/, "")}` : undefined;
}

/** The live company facts — panel overrides merged over the defaults. */
export async function getSite(): Promise<Site> {
  return resolveSite(await readOverrides(), { deployUrl: deployUrl() });
}

/**
 * Same as getSite() but bypassing the cache — for the control panel, which must
 * always show what is genuinely stored right now, not a cached snapshot.
 */
export async function getSiteFresh(): Promise<Site> {
  return resolveSite(await readOverridesFresh(), { deployUrl: deployUrl() });
}

/** The live service areas — panel overrides if present, defaults otherwise. */
export async function getServiceAreas(): Promise<ServiceArea[]> {
  const overrides = await readOverrides();
  const names = (overrides.serviceAreas ?? [])
    .map((n) => n.trim())
    .filter(Boolean);

  return names.length > 0 ? buildServiceAreas(names) : areaDefaults;
}

/**
 * The three derived views the pages actually consume, resolved in one call so a
 * page doesn't have to slice the list itself three times.
 */
export async function getAreaGroups(): Promise<{
  areas: ServiceArea[];
  primaryArea: ServiceArea;
  nearbyAreas: ServiceArea[];
  names: string[];
}> {
  const areas = await getServiceAreas();

  return {
    areas,
    // The first entry is always the home base — buildServiceAreas marks it, and
    // areaDefaults marks Stoney Creek — so this can never be undefined.
    primaryArea: areas.find((a) => a.primary) ?? areas[0],
    nearbyAreas: areas.filter((a) => !a.primary),
    names: areas.map((a) => a.name),
  };
}

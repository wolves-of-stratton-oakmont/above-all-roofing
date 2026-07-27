"use server";

/**
 * The one mutation in the app: save the live site config and push it worldwide.
 *
 * Flow:
 *   1. Re-authorise. Server actions are public HTTP endpoints, so the key is
 *      checked here independently of the page that rendered the form.
 *   2. Validate with zod. An empty field is not an error — it means "clear this
 *      override and fall back to the compiled-in default", which is how the
 *      panel's Reset works.
 *   3. Write to the store (Edge Config in production).
 *   4. Invalidate. `revalidateTag` drops the cached config read, and
 *      `revalidatePath("/", "layout")` invalidates every prerendered page under
 *      the root layout. Both are needed: the tag alone refreshes the data, the
 *      path sweep guarantees no already-rendered HTML survives with the old name.
 *   5. Re-warm. Invalidation is cheap, but the FIRST visitor to each route then
 *      pays for its regeneration. On a sales call that reads as "the site is
 *      slow": you save, click through three pages, and each one stalls once.
 *      So after the response is sent we fetch every route ourselves, which
 *      rebuilds them in the background. By the time the prospect opens the
 *      link, every page is already warm.
 */

import { revalidatePath, revalidateTag } from "next/cache";
import { after } from "next/server";
import { headers } from "next/headers";
import { z } from "zod";
import { isValidOpsKey } from "@/lib/opsAuth";
import { siteDefaults, navLinks } from "@/lib/site";
import type { SaveState } from "@/app/ops/saveState";
import {
  SITE_CONFIG_TAG,
  writeOverrides,
  type SiteOverrides,
} from "@/lib/siteStore";

/**
 * Rebuild every public route in the background. Runs via `after()`, so it does
 * not delay the panel's response — the save reports success immediately and the
 * warming happens afterwards.
 */
async function warmRoutes(origin: string): Promise<void> {
  const paths = [...new Set([...navLinks.map((l) => l.href), "/contact"])];

  await Promise.allSettled(
    paths.map((p) =>
      fetch(`${origin}${p}`, {
        cache: "no-store",
        headers: { "user-agent": "site-config-warmer" },
      }),
    ),
  );
}

/** An optional single-line field: blank clears the override. */
const optionalLine = (max: number, label: string) =>
  z
    .string()
    .trim()
    .max(max, `${label} is too long (max ${max} characters).`)
    .transform((v) => (v === "" ? undefined : v));

const formSchema = z.object({
  name: optionalLine(60, "Company name").refine(
    (v) => v === undefined || v.length >= 2,
    "Company name needs at least 2 characters.",
  ),

  phone: optionalLine(24, "Phone number").refine(
    (v) => v === undefined || (v.match(/\d/g)?.length ?? 0) >= 7,
    "That phone number needs at least 7 digits.",
  ),

  // z.email() is the v4-idiomatic check; the chained .email() is deprecated.
  email: optionalLine(80, "Email").refine(
    (v) => v === undefined || z.email().safeParse(v).success,
    "That email address doesn't look right.",
  ),

  region: optionalLine(40, "Region"),

  regionShort: optionalLine(8, "Region code"),

  /**
   * Free text: one town per line, or comma-separated, or both. The first town
   * becomes the home base.
   */
  serviceAreas: z
    .string()
    .max(1200, "That's a lot of towns — please trim the list.")
    .transform((raw) =>
      raw
        .split(/[\n,]/)
        .map((s) => s.trim())
        .filter(Boolean),
    )
    .refine((list) => list.length <= 24, "Please list at most 24 towns.")
    .refine(
      (list) => list.every((t) => t.length >= 2 && t.length <= 40),
      "Each town needs to be between 2 and 40 characters.",
    )
    .transform((list) => (list.length === 0 ? undefined : list)),
});

export async function saveSiteConfig(
  _prev: SaveState,
  formData: FormData,
): Promise<SaveState> {
  // --- 1. Authorise ---------------------------------------------------------
  if (!isValidOpsKey(String(formData.get("key") ?? ""))) {
    return { status: "error", message: "Not authorised." };
  }

  // --- 2. Validate ----------------------------------------------------------
  const parsed = formSchema.safeParse({
    name: String(formData.get("name") ?? ""),
    phone: String(formData.get("phone") ?? ""),
    email: String(formData.get("email") ?? ""),
    region: String(formData.get("region") ?? ""),
    regionShort: String(formData.get("regionShort") ?? ""),
    serviceAreas: String(formData.get("serviceAreas") ?? ""),
  });

  if (!parsed.success) {
    const fieldErrors: Record<string, string> = {};
    for (const issue of parsed.error.issues) {
      const field = String(issue.path[0] ?? "");
      if (field && !fieldErrors[field]) fieldErrors[field] = issue.message;
    }
    return {
      status: "error",
      message: "Please fix the highlighted fields.",
      fieldErrors,
    };
  }

  const savedAt = new Date().toISOString();
  const next: SiteOverrides = { ...parsed.data, updatedAt: savedAt };

  // Phase timing, logged server-side. The panel feeling slow is the whole point
  // of this feature failing, so it is worth knowing exactly which step costs
  // what rather than guessing from a laptop's view of the API.
  const t0 = Date.now();
  let tWrite = 0;
  let tRevalidate = 0;

  // --- 3. Persist -----------------------------------------------------------
  try {
    await writeOverrides(next);
    tWrite = Date.now() - t0;
  } catch (err) {
    console.error("[ops] save failed:", err);
    return {
      status: "error",
      message:
        err instanceof Error
          ? `Save failed — nothing changed. ${err.message}`
          : "Save failed — nothing changed.",
    };
  }

  // --- 4. Go live -----------------------------------------------------------
  // `{ expire: 0 }` rather than the recommended "max" profile ON PURPOSE. "max"
  // is stale-while-revalidate: the first visitor after a save would still be
  // served the OLD company name while fresh content built in the background.
  // That is exactly the visitor who matters here — the person being told to open
  // the link right now — so we expire immediately and let their request block
  // for the few milliseconds a re-render costs.
  const tR0 = Date.now();
  revalidateTag(SITE_CONFIG_TAG, { expire: 0 });
  revalidatePath("/", "layout");
  tRevalidate = Date.now() - tR0;

  // Rebuild every route in the background so no visitor pays the regeneration
  // cost. `after()` runs once the response has been sent, so the panel still
  // reports "live" the moment the write lands.
  try {
    const h = await headers();
    const host = h.get("x-forwarded-host") ?? h.get("host");
    const proto = h.get("x-forwarded-proto") ?? "https";
    if (host) after(() => warmRoutes(`${proto}://${host}`));
  } catch {
    // Warming is an optimisation, never a reason to report a failed save.
  }

  const liveName = parsed.data.name ?? siteDefaults.name;
  const total = Date.now() - t0;
  console.info(
    `[ops:timing] store-write=${tWrite}ms revalidate=${tRevalidate}ms action-total=${total}ms`,
  );

  return {
    status: "saved",
    message: `Live now as ${liveName}.`,
    savedAt,
    timingMs: total,
  };
}

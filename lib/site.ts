/**
 * Site-wide facts for the roofing site.
 *
 * `siteDefaults` below is the compiled-in source of truth — the real Above All
 * Roofing details. A small subset of it (company name, phone, email, service
 * areas + region) can be overridden at runtime from the private control panel;
 * see lib/siteStore.ts. Everything else is a constant.
 *
 * READ IT WITH `await getSite()` from lib/liveConfig, never by importing
 * `siteDefaults` directly — the defaults do not reflect what is currently live.
 * Server components can call `getSite()` directly (it is cached); client
 * components should receive the values they need as props from a server parent.
 *
 * THIS MODULE IS PURE — data, types and derivation only, no I/O. That is what
 * lets client components import `navLinks`, `splitBrand` and the `Site` type
 * without dragging the config store (and node:fs) into the browser bundle. The
 * store lives behind lib/liveConfig; keep it that way.
 *
 * OWNER NOTE: items marked "EDIT BEFORE LAUNCH" are honest placeholders the
 * business owner should confirm or replace (email, social handles, hours).
 * The phone number is REAL and is used for click-to-call everywhere.
 */

import type { SiteOverrides } from "@/lib/siteStore";

export const siteDefaults = {
  name: "Above All Roofing",
  shortName: "Above All",
  legalName: "Above All Roofing",
  tagline: "Roofing done right, the first time.",
  /** One-line description used for SEO + OpenGraph defaults. */
  description:
    "Above All Roofing is a locally owned roofing company serving Stoney Creek, Hamilton and the Niagara region. Asphalt shingle replacement, repairs, flat roofing, eavestrough and emergency roof service — licensed, insured and backed by a written workmanship warranty. Free, no-obligation estimates.",

  // --- Contact -----------------------------------------------------------
  phone: {
    display: "905-399-5670", // REAL number — do not change.
    href: "tel:+19053995670",
    e164: "+19053995670",
  },
  /** EDIT BEFORE LAUNCH — placeholder inbox until the owner provides one. */
  email: {
    display: "info@aboveallroofing.ca",
    href: "mailto:info@aboveallroofing.ca",
  },

  // --- Location / service region ----------------------------------------
  // No fabricated street address. We present a service region, not a storefront.
  primaryCity: "Stoney Creek",
  region: "Ontario",
  regionShort: "ON",
  country: "Canada",
  /** Used in copy like "the {serviceRegion}". */
  serviceRegion: "Greater Hamilton & Niagara region",
  geo: {
    // Stoney Creek, ON — used for LocalBusiness structured data only.
    latitude: 43.2168,
    longitude: -79.7624,
  },

  // --- Hours (EDIT BEFORE LAUNCH — typical local-trade hours) -----------
  hours: [
    { day: "Monday – Friday", time: "7:00 AM – 6:00 PM" },
    { day: "Saturday", time: "8:00 AM – 2:00 PM" },
    { day: "Sunday", time: "Closed" },
  ] as ReadonlyArray<{ day: string; time: string }>,
  /** Shown near the phone CTA. */
  emergencyNote: "24/7 emergency tarping & leak response",

  // --- Social (EDIT BEFORE LAUNCH — placeholders) -----------------------
  social: {
    facebook: "https://facebook.com/aboveallroofing",
    instagram: "https://instagram.com/aboveallroofing",
    google: "https://www.google.com/search?q=Above+All+Roofing+Stoney+Creek",
  } as Record<string, string>,

  // --- SEO ---------------------------------------------------------------
  // Used as metadataBase. EDIT BEFORE LAUNCH to the real production domain.
  url: "https://www.aboveallroofing.ca",
  ogImage: "/images/og/above-all-roofing-og.jpg",
};

/** The resolved shape every component consumes. */
export type Site = Omit<
  typeof siteDefaults,
  "name" | "shortName" | "legalName" | "phone" | "email" | "description"
> & {
  name: string;
  shortName: string;
  legalName: string;
  phone: { display: string; href: string; e164: string };
  email: { display: string; href: string };
  primaryCity: string;
  region: string;
  regionShort: string;
  serviceRegion: string;
  /** One-line description used for SEO + OpenGraph defaults. */
  description: string;
  /** True when the control panel has changed anything from the defaults. */
  isOverridden: boolean;
};

/* -------------------------------------------------------------------------- */
/* Derivation                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * Trade words the logo splits a company name on, so "Kestrel Roofing" renders
 * as a "KESTREL" wordmark over a spaced "ROOFING" label — the same two-line
 * lockup the default brand uses. Longest first so "Roofing & Exteriors" wins
 * over "Roofing".
 */
const TRADE_WORDS = [
  "Roofing & Exteriors",
  "Roofing and Exteriors",
  "Roofing & Siding",
  "Roofing Co.",
  "Roofing Company",
  "Contracting",
  "Construction",
  "Exteriors",
  "Roofing",
  "Roofers",
  "Roofs",
  "Roof",
];

/**
 * Split a company name into the logo's two lines. Returns a `label` of null
 * when the name has no recognisable trade word, in which case the logo shows a
 * single-line wordmark rather than inventing a second line.
 */
export function splitBrand(name: string): { word: string; label: string | null } {
  const trimmed = name.trim();

  for (const trade of TRADE_WORDS) {
    // Match the trade word only at the END of the name, case-insensitively.
    const idx = trimmed.toLowerCase().lastIndexOf(trade.toLowerCase());
    if (idx > 0 && idx + trade.length === trimmed.length) {
      const word = trimmed.slice(0, idx).replace(/[\s,&-]+$/, "").trim();
      if (word) return { word, label: trimmed.slice(idx).trim() };
    }
  }

  return { word: trimmed, label: null };
}

/**
 * Build display/href/e164 from a phone number typed however the user likes:
 * "(512) 555-0142", "512.555.0142" and "+44 20 7946 0958" all work.
 *
 * A bare 10-digit number is assumed to be North American (+1) — the site's
 * market. 11 digits starting with 1 is treated the same. Anything else is
 * passed through as an international number so we never mangle a valid one.
 */
export function derivePhone(input: string): Site["phone"] {
  const display = input.trim();
  const digits = display.replace(/\D/g, "");

  let e164: string;
  if (display.startsWith("+")) {
    e164 = `+${digits}`;
  } else if (digits.length === 10) {
    e164 = `+1${digits}`;
  } else if (digits.length === 11 && digits.startsWith("1")) {
    e164 = `+${digits}`;
  } else {
    e164 = `+${digits}`;
  }

  return { display, href: `tel:${e164}`, e164 };
}

/**
 * "the {serviceRegion}" has to read correctly for any town, so we build it from
 * the home base: "Greater Austin area". Only used when the panel has actually
 * changed the service areas — otherwise the hand-written regional phrase from
 * `siteDefaults` is kept.
 *
 * Some entries are already region names ("Greater Toronto Area", "Niagara
 * Region", "Orange County"). Wrapping those a second time produces "Greater
 * Greater Toronto Area area", so they are passed through unchanged.
 */
function deriveServiceRegion(primaryCity: string): string {
  if (/\b(greater|region|area|county|metro|valley|coast)\b/i.test(primaryCity)) {
    return primaryCity;
  }
  return `Greater ${primaryCity} area`;
}

/** Rebuild the SEO description around whatever company/area is live. */
function deriveDescription(
  name: string,
  primaryCity: string,
  serviceRegion: string,
): string {
  return (
    `${name} is a locally owned roofing company serving ${primaryCity} and the ` +
    `${serviceRegion}. Asphalt shingle replacement, repairs, flat roofing, ` +
    `eavestrough and emergency roof service — licensed, insured and backed by a ` +
    `written workmanship warranty. Free, no-obligation estimates.`
  );
}

/** Ambient facts the caller supplies, because this module does no I/O itself. */
export type ResolveOptions = {
  /**
   * The origin this deployment is actually served from, e.g.
   * "https://roofing-demo.vercel.app". Used as the canonical/OpenGraph URL once
   * the site has been rebranded, so a demo never points search engines and link
   * previews at the real Above All Roofing domain. Supplied by lib/liveConfig.
   */
  deployUrl?: string;
};

/**
 * Merge stored overrides over the defaults and derive everything that follows
 * from them. Pure and synchronous so it can be unit-reasoned about and reused
 * by the control panel's preview.
 */
export function resolveSite(
  overrides: SiteOverrides,
  opts: ResolveOptions = {},
): Site {
  const name = overrides.name?.trim() || siteDefaults.name;
  const areas = (overrides.serviceAreas ?? [])
    .map((a) => a.trim())
    .filter(Boolean);
  const areasOverridden = areas.length > 0;

  const primaryCity = areasOverridden ? areas[0] : siteDefaults.primaryCity;
  const serviceRegion = areasOverridden
    ? deriveServiceRegion(primaryCity)
    : siteDefaults.serviceRegion;

  const region = overrides.region?.trim() || siteDefaults.region;
  const regionShort = overrides.regionShort?.trim() || siteDefaults.regionShort;

  const emailDisplay = overrides.email?.trim() || siteDefaults.email.display;

  const isOverridden = Boolean(
    overrides.name?.trim() ||
      overrides.phone?.trim() ||
      overrides.email?.trim() ||
      areasOverridden ||
      overrides.region?.trim() ||
      overrides.regionShort?.trim(),
  );

  const { word } = splitBrand(name);

  return {
    ...siteDefaults,
    name,
    shortName: word || name,
    legalName: name,
    phone: overrides.phone?.trim()
      ? derivePhone(overrides.phone)
      : siteDefaults.phone,
    email: {
      display: emailDisplay,
      href: `mailto:${emailDisplay}`,
    },
    primaryCity,
    region,
    regionShort,
    serviceRegion,
    description: isOverridden
      ? deriveDescription(name, primaryCity, serviceRegion)
      : siteDefaults.description,
    // Facebook/Instagram are real handles we cannot invent for another company,
    // so they are dropped on a rebrand and the Footer hides those icons. The
    // Google entry is only ever a search URL — never a claimed profile — so it
    // is safe to rebuild for whatever name and city are live.
    social: {
      ...(isOverridden
        ? {}
        : {
            facebook: siteDefaults.social.facebook,
            instagram: siteDefaults.social.instagram,
          }),
      google: `https://www.google.com/search?q=${encodeURIComponent(`${name} ${primaryCity}`)}`,
    },
    // A rebranded site must not keep declaring aboveallroofing.ca as its
    // canonical home; fall back to the default only when nothing is overridden.
    url: isOverridden && opts.deployUrl ? opts.deployUrl : siteDefaults.url,
    isOverridden,
  };
}

/** Primary navigation — consumed by Header and Footer. */
export const navLinks = [
  { label: "Home", href: "/" },
  { label: "Services", href: "/services" },
  { label: "About", href: "/about" },
  { label: "Gallery", href: "/gallery" },
  { label: "Reviews", href: "/reviews" },
  { label: "Service Areas", href: "/service-areas" },
  { label: "FAQ", href: "/faq" },
] as const;

/** Secondary/legal links for the footer. */
export const footerLegalLinks = [
  { label: "Contact", href: "/contact" },
  { label: "FAQ", href: "/faq" },
] as const;

export type NavLink = (typeof navLinks)[number];

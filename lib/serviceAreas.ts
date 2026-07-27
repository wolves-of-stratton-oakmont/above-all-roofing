/**
 * Service areas — the towns the crew covers.
 *
 * `areaDefaults` is the real Above All Roofing coverage: southern Ontario /
 * Greater Golden Horseshoe (area code 905), with hand-written, genuinely local
 * blurbs. Those blurbs name real geography ("the Niagara bench", "the
 * escarpment"), so they are only used while the control panel has NOT replaced
 * the area list.
 *
 * When the panel supplies its own towns, blurbs are generated from
 * `GENERIC_BLURBS` instead — deliberately location-agnostic sentences that read
 * correctly for any town in any country, rotated by position so the grid never
 * looks like the same sentence twelve times.
 *
 * READ IT WITH `await getServiceAreas()` from lib/liveConfig. Like lib/site.ts
 * this module is pure — no I/O — so it stays safe to import from anywhere.
 */

export type ServiceArea = {
  name: string;
  /** True for the primary/home base city. */
  primary?: boolean;
  /** Short, location-specific line for the service-areas page. */
  blurb: string;
};

export const areaDefaults: ServiceArea[] = [
  {
    name: "Stoney Creek",
    primary: true,
    blurb:
      "Our home base. From the lakeshore to the escarpment, we know the housing stock and the weather that beats on it.",
  },
  {
    name: "Hamilton",
    blurb:
      "Century homes, post-war bungalows and new builds across the mountain and the lower city — we roof them all.",
  },
  {
    name: "Burlington",
    blurb:
      "Full-service roofing for Burlington homes, from Aldershot to Alton, built for lakeside wind and weather.",
  },
  {
    name: "Grimsby",
    blurb:
      "Roofing and eavestrough along the Niagara bench, where escarpment wind makes proper installation matter.",
  },
  {
    name: "Beamsville",
    blurb:
      "Shingle, flat-roof and repair service throughout Beamsville and the surrounding Lincoln communities.",
  },
  {
    name: "Ancaster",
    blurb:
      "Premium roof replacements and repairs for Ancaster's established neighbourhoods and rural properties.",
  },
  {
    name: "Dundas",
    blurb:
      "Careful roofing for the valley town's older homes — including the steep pitches and detailed rooflines.",
  },
  {
    name: "Waterdown",
    blurb:
      "Roof installation, repair and eavestrough for Waterdown and Flamborough homes, old and new.",
  },
  {
    name: "Oakville",
    blurb:
      "Quality-first roofing for Oakville, with the detailing and clean-up these homes and homeowners expect.",
  },
  {
    name: "Lincoln",
    blurb:
      "Serving the Town of Lincoln across Vineland, Jordan and the wider bench and lakeshore.",
  },
  {
    name: "Smithville",
    blurb:
      "Reliable roofing and storm response for Smithville and the West Lincoln countryside.",
  },
  {
    name: "Vineland",
    blurb:
      "Shingle replacement, flat roofing and repairs across Vineland and the Niagara wine country.",
  },
];

/** Blurb for the home base — the one town that gets a "we live here" line. */
const PRIMARY_BLURB = (city: string) =>
  `Our home base. We know ${city}'s housing stock and the weather that beats on it, because we live and work here too.`;

/**
 * Location-agnostic blurbs for generated areas. Every sentence has to read
 * naturally with ANY town name substituted, so none of them reference
 * geography, climate or regional landmarks.
 */
const GENERIC_BLURBS = [
  (city: string) =>
    `Full roof replacement, repair and eavestrough service throughout ${city} and the surrounding area.`,
  (city: string) =>
    `Shingle, flat-roof and repair work for ${city} homes — same crew, same standards.`,
  (city: string) =>
    `Roofing and eavestrough across ${city}, from the first inspection to the final clean-up.`,
  (city: string) =>
    `Storm damage response, repairs and complete replacements for ${city} homeowners.`,
  (city: string) =>
    `Careful roofing for ${city} homes old and new — steep pitches, flat sections and everything between.`,
  (city: string) =>
    `Licensed, insured roofing throughout ${city} and the neighbourhoods around it.`,
];

/** Turn a plain list of town names into full ServiceArea records. */
export function buildServiceAreas(names: string[]): ServiceArea[] {
  return names.map((name, i) => ({
    name,
    primary: i === 0,
    blurb:
      i === 0
        ? PRIMARY_BLURB(name)
        : GENERIC_BLURBS[(i - 1) % GENERIC_BLURBS.length](name),
  }));
}

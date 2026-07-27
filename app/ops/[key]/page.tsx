import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { isValidOpsKey } from "@/lib/opsAuth";
import { readOverridesFresh, storeStatus } from "@/lib/siteStore";
import { getSiteFresh } from "@/lib/liveConfig";
import { OpsPanel } from "@/components/ops/OpsPanel";

/**
 * The private control panel — /ops/<SITE_OPS_KEY>.
 *
 * DISCOVERABILITY. Three independent things keep this page unfindable:
 *   • The path's secret segment is a 96-bit+ random key that lives only in the
 *     environment, never in the repository. `/ops` on its own has no page, so it
 *     404s like any other unmatched URL, and a wrong key 404s identically —
 *     there is no "wrong password" response to probe against.
 *   • `noindex, nofollow, noarchive, nosnippet` is sent both as a meta tag (here)
 *     and as an `X-Robots-Tag` response header (next.config.ts), so a crawler
 *     that somehow reaches the URL is told twice not to index it. It is
 *     deliberately NOT listed in robots.txt: that file is public, so a Disallow
 *     rule would advertise the path's existence while a crawler blocked from
 *     fetching the page could never even read the noindex directive.
 *   • `referrer: "no-referrer"` stops the secret URL leaking through the
 *     Referer header when anything is clicked from this page.
 *
 * Rendered dynamically and never cached — the form must always show what is
 * genuinely stored right now, not a snapshot from build time.
 */

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  return {
    title: "Site control",
    referrer: "no-referrer",
    robots: {
      index: false,
      follow: false,
      nocache: true,
      googleBot: { index: false, follow: false, noimageindex: true },
    },
  };
}

export default async function OpsPage({
  params,
}: {
  params: Promise<{ key: string }>;
}) {
  const { key } = await params;

  // Wrong key, or no key configured at all — indistinguishable from any 404.
  if (!isValidOpsKey(key)) notFound();

  const [overrides, live] = await Promise.all([
    readOverridesFresh(),
    getSiteFresh(),
  ]);

  return (
    <OpsPanel
      opsKey={key}
      overrides={overrides}
      status={storeStatus()}
      live={live}
    />
  );
}

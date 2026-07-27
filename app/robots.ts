import type { MetadataRoute } from "next";
import { getSite } from "@/lib/liveConfig";

/**
 * robots.txt — let search engines crawl the whole public site and point them at
 * the sitemap. We disallow /api/ (the contact endpoint is a POST action, not a
 * page worth indexing). The sitemap + host use the production domain (site.url).
 */

export default async function robots(): Promise<MetadataRoute.Robots> {
  const site = await getSite();
  const base = site.url.replace(/\/$/, "");

  return {
    rules: {
      userAgent: "*",
      allow: "/",
      disallow: "/api/",
    },
    sitemap: `${base}/sitemap.xml`,
    host: base,
  };
}

import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  images: {
    // All site imagery is downloaded by Beacon into /public/images/** and
    // referenced as local string paths (e.g. "/images/hero/main.jpg").
    // No remotePatterns are needed because we never optimise remote URLs.
    formats: ["image/avif", "image/webp"],
  },

  // There is a stray package-lock.json in a parent directory; without this,
  // Turbopack picks that one and infers the wrong project root.
  turbopack: {
    root: __dirname,
  },

  async headers() {
    return [
      {
        // Belt-and-braces with the `robots` metadata on the panel page itself.
        // A header covers every response under /ops — including redirects and
        // error responses, which carry no HTML <head> to put a meta tag in.
        source: "/ops/:path*",
        headers: [
          {
            key: "X-Robots-Tag",
            value: "noindex, nofollow, noarchive, nosnippet, noimageindex",
          },
          // The panel must never be held in a shared/CDN cache.
          {
            key: "Cache-Control",
            value: "no-store, max-age=0, must-revalidate",
          },
        ],
      },
    ];
  },
};

export default nextConfig;

import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  typedRoutes: true,
  // `.next` unless overridden, so a second build or dev server can run beside one
  // already serving this checkout without the two overwriting each other's output.
  distDir: process.env.NEXT_DIST_DIR ?? ".next",
  // /balance/import reads the committed sheet export at request time. It is not an
  // import Next can trace, so the file has to be named for the serverless bundle
  // to carry it — otherwise the route works locally and 404s the export on Vercel.
  outputFileTracingIncludes: {
    "/balance/import": ["./docs/source/**"],
  },
  // The first מיפוי — Snapshots and its separate accounts page — retired in favour
  // of Where Is The Money (ADR 0007). Old links and bookmarks land on the new page.
  // Its tables stay in the database, untouched.
  async redirects() {
    return [
      { source: "/snapshots", destination: "/where-is-the-money", permanent: false },
      { source: "/snapshots/:path*", destination: "/where-is-the-money", permanent: false },
      { source: "/accounts", destination: "/where-is-the-money", permanent: false },
      { source: "/accounts/:path*", destination: "/where-is-the-money", permanent: false },
      // The old לוח תכנון — scenarios, funding plans, the comparison — gave way to
      // חסכונות. Its tables were dropped with their data.
      { source: "/planning", destination: "/savings", permanent: false },
      { source: "/planning/:path*", destination: "/savings", permanent: false },
    ];
  },
};

export default nextConfig;

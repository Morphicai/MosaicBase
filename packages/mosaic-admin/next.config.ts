import type { NextConfig } from "next";
// Gateway roots end in /: removing it breaks scoped cookies and relative assets.
const config: NextConfig = { reactStrictMode: true, output: "standalone", poweredByHeader: false, skipTrailingSlashRedirect: true,
  distDir: process.env.MOSAIC_ADMIN_OUTPUT_DIR || ".next", ...(process.env.MOSAIC_ADMIN_PAYLOAD_PILOT === "1" ? { devIndicators: false } : {}) };
export default config;

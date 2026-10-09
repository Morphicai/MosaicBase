import type { NextConfig } from "next";
const config: NextConfig = { reactStrictMode: true, poweredByHeader: false, distDir: process.env.MOSAIC_ADMIN_OUTPUT_DIR || ".next" };
export default config;

import type { NextConfig } from "next";
const config: NextConfig = {
    reactStrictMode: true,
    transpilePackages: ["@optimus/design-system", "@optimus/permission"],
};
export default config;

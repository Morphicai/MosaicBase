export default {
  reactStrictMode: true,
  ...(process.env.MOSAIC_SHELL_OUTPUT_DIR ? { distDir: process.env.MOSAIC_SHELL_OUTPUT_DIR } : {}),
  // Node MF uses native CommonJS/vm loading, outside Next's RSC bundling.
  serverExternalPackages: ['@mosaic-base/shell', '@module-federation/enhanced', '@module-federation/node'],
};

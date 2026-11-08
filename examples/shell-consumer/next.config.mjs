export default {
  reactStrictMode: true,
  // Node MF uses native CommonJS/vm loading, outside Next's RSC bundling.
  serverExternalPackages: ['@mosaic-base/shell', '@module-federation/enhanced', '@module-federation/node'],
};

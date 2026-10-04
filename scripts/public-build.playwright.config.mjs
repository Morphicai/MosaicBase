import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir: '.', testMatch: 'public-build-design.spec.mjs',
  fullyParallel:false, workers:1, retries:0, timeout:30000,
  outputDir:'../.dev/public-build/browser-results',
  reporter:'list',
  use:{baseURL:process.env.PUBLIC_BUILD_PREVIEW_URL||'http://localhost:18088',channel:'chrome',colorScheme:'light',viewport:{width:1440,height:1100},trace:'retain-on-failure'},
});

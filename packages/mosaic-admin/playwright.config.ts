import { defineConfig } from "@playwright/test";
import { baseURL, chromePath } from "./e2e/harness.cjs";
export default defineConfig({
 testDir: "./e2e", testMatch: "**/*.spec.ts", workers: 1, fullyParallel: false, timeout: 180000,
 use: { baseURL, viewport: { width:1440,height:1000 }, browserName:"chromium", launchOptions:{executablePath:chromePath()}, screenshot:"only-on-failure" },
 reporter: [["list"]]
});

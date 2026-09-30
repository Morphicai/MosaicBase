#!/usr/bin/env node
/**
 * Keeps removed client-user auth endpoints from spreading while the known
 * Portal/auth-ui consumers are migrated by portal-auth-consumption.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const removedEndpoint = /\/client-user\/(?:login|register|refresh|logout)\b/g;
const deferredConsumers = new Set([
  "packages/auth-ui/src/LoginModal.tsx",
  "packages/optimus-next/src/components/auth/AuthProvider.tsx",
  "packages/optimus-next/src/services/ApiService.ts",
  "packages/optimus-next/src/lib/universal-api.ts",
  "packages/optimus-next/src/components/docs/api/sampleData.ts",
  "packages/optimus-next/src/components/docs/search/sampleData.ts",
  "packages/optimus-next/src/app/docs/api/auth/page.tsx",
]);
const boundaryDocumentation = [
  "docs/AUTH_ARCHITECTURE.html",
  "docs/AUTH_ARCHITECTURE.md",
  "packages/optimus-next/docs/AUTH_USAGE.md",
  "openspec/specs/native-password-provider/spec.md",
  "openspec/changes/unify-local-password-provider/",
  "openspec/changes/portal-auth-consumption/",
];
const ignoredPrefixes = ["docs/history/", "openspec/changes/archive/", "packages/optimus-api/logs/", ".birdview/"];

const files = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard", "-z"], { encoding: "utf8" })
  .split("\0")
  .filter(Boolean);
const findings = [];
for (const file of files) {
  if (file === "scripts/check-legacy-client-auth-references.mjs" || ignoredPrefixes.some((prefix) => file.startsWith(prefix))) continue;
  let source;
  try { source = readFileSync(file, "utf8"); } catch { continue; }
  const matches = [...source.matchAll(removedEndpoint)];
  if (!matches.length) continue;
  const allowed = deferredConsumers.has(file) || boundaryDocumentation.some((entry) => file === entry || file.startsWith(entry));
  findings.push({ file, count: matches.length, allowed, kind: deferredConsumers.has(file) ? "deferred-consumer" : "boundary-documentation" });
}

const unexpected = findings.filter((item) => !item.allowed);
if (unexpected.length) {
  console.error("Removed client-user auth endpoints escaped the audited debt boundary:");
  for (const item of unexpected) console.error(`  ${item.file} (${item.count})`);
  process.exitCode = 1;
} else {
  const consumers = findings.filter((item) => item.kind === "deferred-consumer");
  console.log(JSON.stringify({ ok: true, deferredConsumerFiles: consumers.length, deferredReferences: consumers.reduce((sum, item) => sum + item.count, 0) }));
}

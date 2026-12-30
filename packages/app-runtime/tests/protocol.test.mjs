import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { applicationFingerprints, parseApplicationDeclaration, parseMfRelease, verifyReleaseFiles } from "../protocol.mjs";

const examples = new URL("../../../examples/application-declarations/", import.meta.url);
const load = path => JSON.parse(readFileSync(new URL(path, examples), "utf8"));
const site = load("site/.well-known/mosaic-manifest");
const notes = load("notes/.well-known/mosaic-manifest");
const release = load("notes" + notes.mfReleases[0]);

test("handwritten site and Notes share the application protocol; an SDK is optional", () => {
  assert.equal(parseApplicationDeclaration(site).mfReleases, undefined);
  assert.equal(parseApplicationDeclaration(notes).entries.length, 3);
  assert.equal(parseMfRelease(release, notes.mfReleases[0]).producer, "app.mosaic-notes.sdk");
  assert.throws(() => parseMfRelease(release, notes.mfReleases[0].replace("1.0.0", "1.0.1")), /REFERENCE_MISMATCH/);
});

test("reject application authority, invalid relative paths and duplicate entry IDs", () => {
  for (const input of [
    { ...site, grants: ["auth:introspect"] },
    { ...site, manifestVersion: undefined },
    { ...site, appKey: undefined },
    { ...site, appKey: "Wrong/Format" },
    { ...site, healthPath: "//other-site.test/health" },
    { ...site, healthPath: "/good/../health" },
    { ...site, healthPath: "/good/%2e%2e/health" },
    { ...site, healthPath: "/health?env=testing" },
    { ...site, healthPath: "/health\n" },
    { ...notes, mfReleases: ["https://other-site.test" + notes.mfReleases[0]] },
    { ...notes, mfReleases: [notes.mfReleases[0].replace("sdk/", "../sdk/")] },
    { ...notes, entries: [{ ...notes.entries[1], basePath: "/bad\\path" }] },
    { ...notes, entries: [...notes.entries, notes.entries[0]] },
    { ...notes, requests: [...notes.requests, { ...notes.requests[0], reason: "Another reason" }] },
  ]) assert.throws(() => parseApplicationDeclaration(input), TypeError);
});

test("SDK version changes discovery, while an authorization change invalidates integration approval", () => {
  const current = applicationFingerprints(notes);
  const newSdk = applicationFingerprints({ ...notes, mfReleases: [notes.mfReleases[0].replace("1.0.0", "1.0.1")] });
  assert.notEqual(current.discovery, newSdk.discovery);
  assert.equal(current.integration, newSdk.integration);
  const newDescription = applicationFingerprints({ ...notes, description: "Updated application description" });
  assert.notEqual(current.discovery, newDescription.discovery);
  assert.equal(current.integration, newDescription.integration);
  assert.notEqual(current.integration, applicationFingerprints({ ...notes, requests: [] }).integration);
  assert.notEqual(current.integration, applicationFingerprints({ ...notes, appKey: "different-app" }).integration);
  assert.deepEqual(current, applicationFingerprints({ ...notes, entries: [...notes.entries].reverse(), permissions: { notes: ["write", "read"] } }));
});

test("SDK requirements are discovery metadata rather than an authorization change", () => {
  const sdkRequirements = [
    { id: "mosaic.auth", target: "node", major: 1 },
    { id: "app.mosaic-notes.personal", target: "browser", major: 1 },
  ];
  const current = applicationFingerprints(notes);
  const withRequirements = applicationFingerprints({ ...notes, sdkRequirements });
  assert.equal(withRequirements.integration, current.integration);
  assert.notEqual(withRequirements.discovery, current.discovery);
  assert.deepEqual(withRequirements, applicationFingerprints({ ...notes, sdkRequirements: [...sdkRequirements].reverse() }));
  assert.throws(() => parseApplicationDeclaration({ ...notes, sdkRequirements: [...sdkRequirements, sdkRequirements[0]] }),
    /APP_DUPLICATE_SDK_REQUIREMENT/);
});
test("reject release indexes with missing manifests, foreign capability IDs, or invalid files", () => {
  for (const mutate of [
    value => { delete value.targets.node; },
    value => { delete value.targets.node.files["mf-manifest.json"]; },
    value => { value.targets.browser.files["../remoteEntry.js"] = "a".repeat(64); },
    value => { value.targets.browser.files["remoteEntry.js"] = "a".repeat(64); },
    value => { value.capabilities[0].id = "app.other.personal"; },
    value => { value.capabilities.push(value.capabilities[0]); },
  ]) {
    const modified = structuredClone(release);
    mutate(modified);
    assert.throws(() => parseMfRelease(modified), TypeError);
  }
});

test("a valid manifest cannot substitute for missing or changed bytes", () => {
  const files = new Map([["remoteEntry.js", Buffer.from("legitimate")], ["mf-manifest.json", Buffer.from("{}")]]);
  const index = { files: Object.fromEntries([...files].map(([name, body]) => [name, createHash("sha256").update(body).digest("hex")])) };
  verifyReleaseFiles(index, files);
  assert.throws(() => verifyReleaseFiles(index, new Map(files).set("remoteEntry.js", Buffer.from("modified"))), /DIGEST_MISMATCH/);
  assert.throws(() => verifyReleaseFiles(index, new Map(files).set("extra.js", Buffer.from(""))), /FILE_SET_MISMATCH/);
  const wrongName = new Map(files);
  wrongName.delete("remoteEntry.js");
  wrongName.set("extra.js", Buffer.from(""));
  assert.throws(() => verifyReleaseFiles(index, wrongName), /FILE_MISSING/);
});

import assert from "node:assert/strict";
import { test } from "node:test";
import { readRegisterDraft, saveRegisterDraft, targetDeployments } from "../src/lib/delivery-workspace";
import type { DeploymentRow } from "../src/lib/deploy-management";

const repository = "168b9320-fca4-4b4c-af20-b104af10aa47";

function row(overrides: Partial<DeploymentRow> & Pick<DeploymentRow, "deploymentId" | "appId" | "targetId" | "envName" | "attemptPhase">): DeploymentRow {
  return {
    supplierAppId: null, supplierDeploymentRef: null, sourceRevision: null, manifestDigest: null, supplierConsoleUrl: null,
    failureSummary: null, resolvedUrl: null, state: "unknown", stateRaw: null, checkedAt: null, isStale: false,
    isDeploying: false, startedBy: null, createdAt: "2026-12-14T00:00:00.000Z", ...overrides,
  };
}

test("targetDeployments scopes history to appId + env + selected target and never crosses targets", () => {
  const rows: DeploymentRow[] = [
    row({ deploymentId: "30", appId: "7", targetId: "2", envName: "prod", attemptPhase: "healthy", sourceRevision: "c".repeat(40) }),
    row({ deploymentId: "29", appId: "7", targetId: "1", envName: "prod", attemptPhase: "healthy", sourceRevision: "b".repeat(40) }),
    row({ deploymentId: "28", appId: "7", targetId: "1", envName: "staging", attemptPhase: "healthy", sourceRevision: "a".repeat(40) }),
    row({ deploymentId: "27", appId: "8", targetId: "1", envName: "prod", attemptPhase: "healthy", sourceRevision: "d".repeat(40) }),
  ];
  const target1 = targetDeployments("7", "prod", "1", rows);
  assert.equal(target1.latest?.deploymentId, "29");
  assert.equal(target1.lastHealthy?.sourceRevision, "b".repeat(40));
  assert.deepEqual(target1.history.map(item => item.deploymentId), ["29"]);
  assert.equal(targetDeployments("7", "prod", "2", rows).lastHealthy?.sourceRevision, "c".repeat(40));
});

test("targetDeployments reports no record for a never-deployed target even when a sibling target is healthy", () => {
  const rows: DeploymentRow[] = [
    row({ deploymentId: "30", appId: "7", targetId: "1", envName: "prod", attemptPhase: "healthy", sourceRevision: "b".repeat(40) }),
  ];
  const fresh = targetDeployments("7", "prod", "2", rows);
  assert.equal(fresh.latest, undefined);
  assert.equal(fresh.lastHealthy, undefined);
  assert.equal(fresh.history.length, 0);
  // Regression for the reported bug: the sibling target SHA never surfaces for target 2.
  assert.equal(fresh.lastHealthy?.sourceRevision, undefined);
});

test("targetDeployments keeps lastHealthy as a historical record while latest reflects the newest attempt", () => {
  const rows: DeploymentRow[] = [
    row({ deploymentId: "32", appId: "7", targetId: "1", envName: "prod", attemptPhase: "unknown", sourceRevision: "e".repeat(40) }),
    row({ deploymentId: "31", appId: "7", targetId: "1", envName: "prod", attemptPhase: "healthy", state: "stopped", sourceRevision: "f".repeat(40) }),
    row({ deploymentId: "30", appId: "7", targetId: "1", envName: "prod", attemptPhase: "failed", sourceRevision: "9".repeat(40) }),
    row({ deploymentId: "29", appId: "7", targetId: "1", envName: "prod", attemptPhase: "healthy", sourceRevision: "8".repeat(40) }),
  ];
  const history = targetDeployments("7", "prod", "1", rows);
  assert.equal(history.latest?.deploymentId, "32");
  assert.equal(history.lastHealthy?.deploymentId, "31");
  // State is preserved so the caller labels it as the last healthy commit rather than as currently running.
  assert.equal(history.lastHealthy?.state, "stopped");
  assert.deepEqual(history.history.map(item => item.deploymentId), ["32", "31", "30", "29"]);
});

test("a register draft keeps only repository and branch, never the declaration", () => {
  const store = new Map<string, string>();
  const storage = { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => { store.set(key, value); }, removeItem: (key: string) => { store.delete(key); } };
  saveRegisterDraft({ repositoryId: repository, branch: "release" }, storage);
  const restored = readRegisterDraft(storage);
  assert.deepEqual(restored, { repositoryId: repository, branch: "release" });
  const raw = [...store.values()][0];
  for (const forbidden of ["manifest", "commitSha", "manifestDigest", "repoPreview"]) assert.equal(raw.includes(forbidden), false, forbidden);
  // A non-default branch round-trips, so returning to registration restores the selection without resetting it.
  assert.equal(restored?.branch, "release");
});

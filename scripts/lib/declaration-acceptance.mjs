import assert from 'node:assert/strict';

export const declarations = 'application-declarations';
export const baseline = status => ({ expectedServiceId: status.serviceId, expectedRevision: status.serviceRevision });
export const approval = (status, grants) => ({
  ...baseline(status), expectedSourceRevision: status.sourceRevision,
  expectedDeploymentAttempt: status.deploymentAttempt,
  expectedFingerprint: status.candidate.integrationFingerprint, grants,
});
export async function waitForRelease(request, producer, version, timeoutMs = 95_000) {
  const deadline = Date.now() + timeoutMs;
  do {
    const registry = await request('mf/registry');
    const release = registry.producers.find(row => row.key === producer)?.releases.find(row => row.version === version);
    if (release) return { registry, release };
    await new Promise(resolve => setTimeout(resolve, 500));
  } while (Date.now() < deadline);
  throw new Error(producer + ' ' + version + ' was not automatically discovered');
}
export const credential = (request, key, status, nodeCapabilities) => request('mf/identities', 'POST', {
  serviceKey: key, expectedServiceId: status.serviceId, nodeCapabilities,
});
export const refresh = (request, key, status, origin) => request(declarations + '/' + key + '/source', 'POST', {
  ...baseline(status), origin,
});
export async function integrate(request, key, origin, grants) {
  const pending = await request(declarations, 'POST', { origin });
  assert.equal(pending.key, key);
  assert.equal(pending.state, 'pending', JSON.stringify(pending));
  const active = await request(declarations + '/' + key + '/approve', 'POST', approval(pending, grants));
  assert.equal(active.state, 'active');
  return active;
}
export async function activate(request, producer, version) {
  const { registry, release } = await waitForRelease(request, producer, version);
  const selected = await request('mf/selection', 'POST', { producer, version, expectedRevision: registry.revision });
  return { revision: selected.revision, version, digests: Object.fromEntries(Object.entries(release.declaration.targets).map(([target, index]) => [target, index.digest])) };
}

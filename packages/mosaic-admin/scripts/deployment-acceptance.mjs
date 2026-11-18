import { createServer } from 'node:http';
import { join } from 'node:path';
import assert from 'node:assert/strict';

// Selectors taken from the zh-CN deployment page and dialogs inspected on 2026-11-18.
export async function runDeploymentAcceptance({ page, browser, origin, apiPort, password, command, check, artifacts }) {
  const backend = createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ revision: 'browser-fixture-1' }));
  });
  await new Promise(resolve => backend.listen(0, '127.0.0.1', resolve));
  const appUrl = `http://127.0.0.1:${backend.address().port}`;
  const core = `http://127.0.0.1:${apiPort}`;
  const scopedContext = await browser.newContext();
  const operator = await scopedContext.newPage();
  const request = (actor, method, path, data) => actor.request.fetch(origin + '/api/deploy/' + path, {
    method, headers: { Origin: origin }, ...(data === undefined ? {} : { data }),
  });
  const create = async (path, data) => {
    const response = await request(page, 'POST', path, data);
    assert.equal(response.status(), 200, `Fixture creation failed: ${path}`);
    return response.json();
  };
  const manifest = (name, { broken = false, addCache = false } = {}) => [
    `name: ${name}`, 'domains:', `  prod: ${name}.example.test`, 'services:',
    '  - key: web', '    source: { type: git, url: "https://git.example.test/release-demo.git" }',
    '    build: { pack: dockerfile }', '    healthCheck: /healthz',
    'grants:', '  - { code: "auth:introspect", reason: "Identify fixture callers" }',
    ...(addCache ? ['  - { code: "cache:read", reason: "Read fixture cache" }'] : []),
    ...(broken ? ['env:', '  FAKE_FAIL_BUILD: { kind: value, default: "1" }'] : []), '',
  ].join('\n');
  async function trigger() {
    await operator.getByRole('button', { name: '部署', exact: true }).click();
    const button = operator.getByRole('dialog').getByRole('button', { name: '触发部署', exact: true });
    const [response] = await Promise.all([
      operator.waitForResponse(r => r.request().method() === 'POST' && /\/deploy$/.test(r.url())),
      button.click(),
    ]);
    assert.equal(response.status(), 200);
    return response.json();
  }
  try {
    await command({ action: 'deploy-fixture-url', url: appUrl });
    const target = await create('targets', { name: 'browser-target', driverKey: 'fake', baseUrl: 'fake://browser', credentialToken: 'fixture-only' });
    const source = await create('code-sources', { name: 'browser-source', kind: 'git-url' });
    const app = await create('apps', { codeSourceId: source.codeSourceId, repoRef: 'fixture/release', manifestYaml: manifest('release-demo'), serviceScope: 'release-browser' });
    const other = await create('apps', { codeSourceId: source.codeSourceId, repoRef: 'fixture/other', manifestYaml: manifest('other-demo') });
    const { editorAccount } = await command({ action: 'prepare' });
    await command({ action: 'permissions', perms: ['platform:deploy:read', 'deploy:prod:release-demo'] });
    await operator.goto(origin + '/login');
    await operator.locator('input[name="account"]').fill(editorAccount);
    await operator.locator('input[name="password"]').fill(password);
    await operator.getByRole('button', { name: '登录', exact: true }).click();
    await operator.waitForURL(origin + '/');
    await operator.goto(origin + '/deployments');
    await operator.getByRole('heading', { name: '应用与部署' }).waitFor();

    let first;
    await check('scoped deployment operator can publish only the authorized app', async () => {
      assert.equal(await operator.getByRole('button', { name: '部署', exact: true }).count(), 1);
      assert.equal(await operator.getByRole('button', { name: '注册应用', exact: true }).count(), 0);
      assert.equal((await request(operator, 'POST', `apps/${other.appId}/deploy`, { envName: 'prod', targetId: target.targetId })).status(), 403);
      first = await trigger();
      assert.equal(first.deployment.attemptPhase, 'healthy');
      assert.equal(first.integration.approvalDeploymentId, first.deployment.deploymentId);
      assert.equal((await request(operator, 'POST', `apps/${app.appId}/integration/approve`, { envName: 'prod', deploymentId: first.deployment.deploymentId })).status(), 403);
    });
    const { token } = await command({ action: 'deploy-fixture-service-token' });
    const serviceCall = (path, data) => fetch(core + '/api/' + path, {
      method: 'POST', headers: { Authorization: 'Bearer ' + token, 'content-type': 'application/json' }, body: JSON.stringify(data),
    });
    const protectedCall = () => serviceCall('auth/internal-introspect', { token: 'fixture-nonexistent-session', type: 'admin' });
    await check('browser approval opens the Gateway and the approved service grant', async () => {
      assert.equal((await fetch(appUrl + '/healthz')).status, 200);
      assert.equal((await fetch(core + '/api/release-browser/healthz')).ok, false);
      assert([401, 403].includes((await protectedCall()).status));
      await page.goto(origin + '/deployments');
      await page.getByRole('row').filter({ hasText: 'fixture/release' }).getByRole('button', { name: '集成闸' }).click();
      const approve = page.getByRole('dialog').getByRole('button', { name: '批准', exact: true });
      const [response] = await Promise.all([
        page.waitForResponse(r => r.request().method() === 'POST' && /\/approve$/.test(r.url())), approve.click(),
      ]);
      assert.equal(response.status(), 200);
      assert.equal(response.request().postDataJSON().deploymentId, first.deployment.deploymentId);
      await page.getByRole('dialog').getByText('已批准', { exact: true }).waitFor();
      const forwarded = await fetch(core + '/api/release-browser/healthz');
      assert.equal(forwarded.status, 200);
      assert.equal((await forwarded.json()).revision, 'browser-fixture-1');
      assert.equal((await protectedCall()).ok, true);
      await page.screenshot({ path: join(artifacts, 'deployment-approved.png') });
    });

    await check('failed attempt remains visible after reload without breaking the prior route', async () => {
      assert.equal((await request(page, 'PUT', `apps/${app.appId}/manifest`, { manifestYaml: manifest('release-demo', { broken: true }) })).status(), 200);
      const failed = await trigger();
      assert.equal(failed.deployment.attemptPhase, 'failed');
      assert.notEqual(failed.deployment.deploymentId, first.deployment.deploymentId);
      await operator.reload();
      await operator.getByText('失败摘要', { exact: true }).click();
      await operator.getByText(/Failed at the install stage/).waitFor();
      assert.equal((await fetch(core + '/api/release-browser/healthz')).status, 200);
    });

    await check('a pending grant keeps the approved capability active and the new capability denied', async () => {
      assert.equal((await request(page, 'PUT', `apps/${app.appId}/manifest`, { manifestYaml: manifest('release-demo', { addCache: true }) })).status(), 200);
      const pending = await trigger();
      assert.equal(pending.integration.state, 'pending');
      assert.deepEqual(pending.integration.effectiveGrants, ['auth:introspect']);
      assert.equal((await protectedCall()).ok, true);
      const readCache = () => serviceCall('service/cache/has', { namespace: 'fixture', key: 'demo' });
      assert.equal((await readCache()).status, 403);
      const stale = await request(page, 'POST', `apps/${app.appId}/integration/approve`, { envName: 'prod', deploymentId: first.deployment.deploymentId });
      assert.equal(stale.status(), 409);
      const decision = await request(page, 'POST', `apps/${app.appId}/integration/approve`, { envName: 'prod', deploymentId: pending.deployment.deploymentId });
      assert.equal(decision.status(), 200);
      assert.equal((await readCache()).ok, true);
    });
  } finally {
    await scopedContext.close();
    await new Promise(resolve => backend.close(resolve));
  }
}

import { createServer } from 'node:http';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { expect } from '@playwright/test';

export async function runDeploymentAcceptance({ page, browser, origin, password, command, check, artifacts }) {
  const previewSha = 'a'.repeat(40), builtSha = 'b'.repeat(40), alternateSha = 'c'.repeat(40);
  let releaseHead = previewSha;
  let alternateAvailable = true;
  const keys = [];
  const provider = async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const respond = (data, status = 200) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(data));
    if (!url.pathname.startsWith('/api/v1/')) return respond({ revision: 'browser-fixture-1' });
    switch (url.pathname.slice(7)) {
      case '/teams/current': return respond({ id: 1 });
      case '/user': return respond({ id: 1, login: 'fixture-admin' });
      case '/orgs/fixture': return respond({ id: 2, name: 'fixture' });
      case '/repositories/3': return respond({ id: 3, name: 'managed', owner: { id: 2, login: 'fixture' }, full_name: 'fixture/managed',
        private: true, archived: false, default_branch: 'release', ssh_url: 'git@git.example.test:fixture/managed.git', html_url: 'https://git.example.test/fixture/managed' });
      case '/repositories/5': return respond({ id: 5, name: 'empty', owner: { id: 2, login: 'fixture' }, full_name: 'fixture/empty',
        private: true, archived: false, empty: true, default_branch: '', ssh_url: 'git@git.example.test:fixture/empty.git', html_url: 'https://git.example.test/fixture/empty' });
      case '/repos/fixture/managed/branches': return respond([{ name: 'release', commit: { id: releaseHead } },
        ...(alternateAvailable ? [{ name: 'alternate', commit: { id: alternateSha } }] : [])]);
      case '/repos/fixture/managed/contents/mosaic.app.yaml': {
        const sha = url.searchParams.get('ref');
        if (![previewSha, builtSha, alternateSha].includes(sha)) return respond({}, 404);
        const yaml = manifest(sha === alternateSha ? 'managed-alternate' : 'managed-demo', { twoEnvs: true }).replace('type: git, branch: main', 'type: git-deploykey');
        return respond({ type: 'file', path: 'mosaic.app.yaml', encoding: 'base64', content: Buffer.from(yaml).toString('base64') });
      }
      case '/repos/fixture/managed/keys': {
        if (req.method === 'GET') return respond(keys);
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        const key = JSON.parse(Buffer.concat(chunks).toString());
        if (key.read_only !== true) return respond({}, 400);
        keys.push({ id: 4, ...key });
        return respond(keys[0], 201);
      }
      case '/repos/fixture/managed/keys/4': return respond(keys[0]);
      default: return respond({}, 404);
    }
  };
  const backend = createServer(provider);
  const alternateHost = createServer(provider);
  await new Promise(resolve => backend.listen(0, '127.0.0.1', resolve));
  await new Promise(resolve => alternateHost.listen(0, '127.0.0.1', resolve));
  const managedRuntime = createServer((_req, res) => res.writeHead(200).end('managed-fixture'));
  await new Promise(resolve => managedRuntime.listen(0, '127.0.0.1', resolve));
  const stagingRuntime = createServer((_req, res) => res.writeHead(200).end('staging-fixture'));
  await new Promise(resolve => stagingRuntime.listen(0, '127.0.0.1', resolve));
  const appUrl = `http://127.0.0.1:${backend.address().port}`;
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
  const repo = "https://git.example.test/org/release-demo.git";
  const manifest = (name, { broken = false, twoEnvs = false, extraProd = false, unconfirmed = false } = {}) => [
    `name: ${name}`, 'domains:', `  prod: [${name}.example.test${extraProd ? `, new-${name}.example.test` : ''}]`,
    ...(twoEnvs ? [`  staging: staging-${name}.example.test`] : []),
    ...(unconfirmed ? [`  constructor: first-${name}.example.test`] : []), 'services:',
    '  - key: web', '    source: { type: git, branch: main }',
    '    build: { pack: dockerfile }', '    healthCheck: /healthz',
    ...(broken ? ['env:', '  FAKE_FAIL_BUILD: { kind: value, default: "1" }'] : []), '',
  ].join('\n');
  const button = (actor, name) => actor.getByRole('button', { name, exact: true });
  const dialog = (actor) => actor.getByRole('dialog');
  const navigate = (actor, path) => actor.goto(origin + path);
  async function registerManual(sourceName, manifestYaml) {
    await navigate(page, '/deployments');
    await button(page, '注册应用').click();
    await button(dialog(page), '使用 Git 地址或镜像').click();
    await dialog(page).locator('#a-source').click();
    await page.getByRole('option', { name: sourceName, exact: true }).click();
    await dialog(page).getByLabel('Manifest（YAML）').fill(manifestYaml);
    const pending = page.waitForResponse(r => r.request().method() === 'POST' && r.url().endsWith('/apps'));
    await button(dialog(page), '确认注册').click();
    const response = await pending;
    assert.equal(response.status(), 200);
    const app = await response.json();
    await page.waitForURL(`**/deployments?app=${app.appId}`);
    await expect(dialog(page)).toHaveCount(0);
    return app;
  }
  async function trigger(actor) {
    const [response] = await Promise.all([
      actor.waitForResponse(r => r.request().method() === 'POST' && /\/deploy$/.test(r.url())),
      button(dialog(actor), '触发部署').click(),
    ]);
    assert.equal(response.status(), 200);
    return response.json();
  }
  try {
    await command({ action: 'deploy-fixture-url', url: appUrl, managedUrl: `http://127.0.0.1:${managedRuntime.address().port}`,
      stagingUrl: `http://127.0.0.1:${stagingRuntime.address().port}`, sourceRevision: builtSha,
      unconfirmedAppId: 'fake-release-demo-constructor' });
    await check('delivery offers repository registration before a target exists', async () => {
      await navigate(page, '/deployments');
      const nav = page.getByRole('navigation').filter({ visible: true }).getByRole('region', { name: '交付' });
      await expect(nav.getByRole('link', { name: '仓库', exact: true })).toBeVisible();
      await expect(page.getByText('还没有已启用且可连接的部署目标。', { exact: true })).toBeVisible();
      await expect(button(page, '注册应用')).toBeEnabled();
      await button(page, '注册应用').click();
      await button(dialog(page), '使用 Git 地址或镜像').click();
      await dialog(page).getByRole('link', { name: '添加发布来源', exact: true }).click();
      await expect(dialog(page).getByRole('heading', { name: '添加发布来源', exact: true })).toBeVisible();
    });

    let managed, bound;
    await check('a bound repository is registered in the browser without a release source or target', async () => {
      const connection = await create('repositories/connections', {
        name: 'fixture', provider: 'gitea', baseUrl: appUrl, credentialToken: 'fixture-only', namespaces: ['fixture'],
      });
      bound = await create(`repositories/connections/${connection.id}/bind`, { remoteId: '3' });
      await create(`repositories/connections/${connection.id}/bind`, { remoteId: '5' });
      const mirror = await create('repositories/connections', {
        name: 'mirror', provider: 'gitea', baseUrl: `http://127.0.0.1:${alternateHost.address().port}`, credentialToken: 'fixture-only', namespaces: ['fixture'],
      });
      const mirrorRepo = await create(`repositories/connections/${mirror.id}/bind`, { remoteId: '3' });
      assert.deepEqual((await (await request(page, 'GET', 'code-sources')).json()), []);
      const wrongOrigin = await page.request.post(origin + '/api/deploy/apps/from-repository/preview', {
        headers: { Origin: 'https://other.example.test' }, data: { repositoryId: bound.id, branch: 'release' },
      });
      assert.equal(wrongOrigin.status(), 403);
      await navigate(page, '/repositories');
      await button(page, 'fixture / fixture/empty').click();
      await expect(page.getByText(/空仓，等待首次提交/)).toBeVisible();
      await expect(page.getByRole('link', { name: '注册应用', exact: true })).toHaveCount(0);
      await button(page, 'fixture / fixture/managed').click();
      await page.getByRole('link', { name: '注册应用', exact: true }).click();
      await expect(dialog(page).locator('#a-repo')).toHaveText('fixture / fixture/managed');
      await dialog(page).locator('#a-repo').click();
      await expect(page.getByRole('option', { name: 'fixture / fixture/managed', exact: true })).toBeVisible();
      await expect(page.getByRole('option', { name: 'fixture / fixture/empty', exact: true })).toHaveCount(0);
      await page.getByRole('option', { name: 'mirror / fixture/managed', exact: true }).click();
      await expect(dialog(page).locator('#a-branch')).toHaveText('release');
      await button(dialog(page), '读取部署声明').click();
      await expect(dialog(page).getByRole('definition').filter({ hasText: 'mirror / fixture/managed' })).toBeVisible();
      assert.equal((await request(page, 'PATCH', 'repositories/connections/' + mirror.id, { enabled: false })).status(), 200);
      const disabled = page.waitForResponse(r => r.request().method() === 'POST' && r.url().endsWith('/apps/from-repository'));
      await button(dialog(page), '确认注册').click();
      assert.equal((await disabled).status(), 400);
      await expect(button(dialog(page), '确认注册')).toBeDisabled();
      await expect(dialog(page).getByText('此仓库连接已停用。', { exact: true })).toBeVisible();
      await dialog(page).locator('#a-repo').click();
      await expect(page.getByRole('option', { name: 'mirror / fixture/managed', exact: true })).toHaveCount(0);
      await page.getByRole('option', { name: 'fixture / fixture/managed', exact: true }).click();
      assert.notEqual(bound.id, mirrorRepo.id);
      await expect(dialog(page).locator('#a-branch')).toHaveText('release');
      await button(dialog(page), '读取部署声明').click();
      await expect(dialog(page).getByText('managed-demo', { exact: true })).toBeVisible();
      await expect(dialog(page).getByText(previewSha, { exact: false })).toBeHidden();
      await dialog(page).getByText('部署声明与提交 SHA', { exact: true }).click();
      await expect(dialog(page).getByText(`SHA: ${previewSha}`, { exact: true })).toBeVisible();
      await expect(dialog(page).locator('pre')).toContainText('name: managed-demo');
      await dialog(page).locator('#a-branch').click();
      await page.getByRole('option', { name: 'alternate', exact: true }).click();
      await expect(button(dialog(page), '确认注册')).toBeDisabled();
      await button(dialog(page), '读取部署声明').click();
      await expect(button(dialog(page), '确认注册')).toBeEnabled();
      alternateAvailable = false;
      const missing = page.waitForResponse(r => r.request().method() === 'POST' && r.url().endsWith('/apps/from-repository'));
      await button(dialog(page), '确认注册').click();
      assert.equal((await missing).status(), 404);
      await expect(dialog(page).getByText('所选分支已不存在。', { exact: true })).toBeVisible();
      await expect(dialog(page).locator('#a-branch')).toHaveText('release');
      await expect(button(dialog(page), '确认注册')).toBeDisabled();
      await dialog(page).locator('#a-branch').click();
      await expect(page.getByRole('option', { name: 'alternate', exact: true })).toHaveCount(0);
      await page.getByRole('option', { name: 'release', exact: true }).click();
      await button(dialog(page), '读取部署声明').click();
      await expect(button(dialog(page), '确认注册')).toBeEnabled();
      releaseHead = builtSha;
      const expired = page.waitForResponse(r => r.request().method() === 'POST' && r.url().endsWith('/apps/from-repository'));
      await button(dialog(page), '确认注册').click();
      assert.equal((await expired).status(), 409);
      await expect(button(dialog(page), '读取部署声明')).toBeEnabled();
      await expect(button(dialog(page), '确认注册')).toBeDisabled();
      releaseHead = previewSha;
      await button(dialog(page), '读取部署声明').click();
      const stale = await request(page, 'POST', 'apps/from-repository', { repositoryId: bound.id, branch: 'release', expectedCommitSha: alternateSha });
      assert.equal(stale.status(), 409);
      assert.deepEqual((await (await request(page, 'GET', 'apps')).json()), []);
      const registering = page.waitForResponse(response => response.request().method() === 'POST' && response.url().endsWith('/apps/from-repository'));
      await button(dialog(page), '确认注册').click();
      const result = await registering;
      assert.equal(result.status(), 200);
      managed = await result.json();
      assert.equal(managed.manifest.services[0].source.branch, 'release');
      await page.waitForURL(`**/deployments?app=${managed.appId}`);
      await expect(dialog(page)).toHaveCount(0);
      await expect(page.getByRole('link', { name: '连接部署目标', exact: true })).toBeVisible();
      await expect(page.getByText('fixture / fixture/managed · release', { exact: true })).toBeVisible();
      alternateAvailable = true;
      const otherBranch = await create('apps/from-repository', { repositoryId: bound.id, branch: 'alternate', expectedCommitSha: alternateSha });
      await navigate(page, `/deployments?app=${otherBranch.appId}`);
      await expect(page.getByText('fixture / fixture/managed · alternate', { exact: true })).toBeVisible();
      assert.equal(otherBranch.codeSourceId, managed.codeSourceId);
    });

    let source;
    await check('add a reusable repository in the Sources page; no target still blocks first deployment', async () => {
      await navigate(page, '/deploy-sources?view=connections');
      await page.waitForURL('**/repositories');
      await navigate(page, '/deploy-sources');
      await button(page, '添加发布来源').click();
      await page.getByLabel('来源标识').fill('release-demo-source');
      await page.getByLabel('地址', { exact: true }).fill(repo);
      const [response] = await Promise.all([
        page.waitForResponse(r => r.request().method() === 'POST' && /\/code-sources$/.test(r.url())),
        button(dialog(page), '确认').click(),
      ]);
      assert.equal(response.status(), 200);
      source = await response.json();
      await expect(page.getByRole('heading', { name: 'release-demo-source', exact: true })).toBeVisible();
      await expect(page.getByRole('link', { name: repo, exact: true })).toBeVisible();
      await navigate(page, '/deployments');
      await expect(page.getByText('还没有已启用且可连接的部署目标。', { exact: true })).toBeVisible();
      await expect(button(page, '注册应用').first()).toBeEnabled();
    });

    await check('the target form shows the selected Coolify project and server after connection', async () => {
      await navigate(page, '/deploy-targets');
      await button(page, '连接部署目标').click();
      await page.getByLabel('目标标识').fill('coolify-fixture');
      await page.getByLabel('供应商地址').fill(appUrl);
      await page.getByLabel('凭据令牌').fill('fixture-only');
      await page.getByLabel('项目 UUID').fill('project-fixture');
      await page.getByLabel('服务器 UUID').fill('server-fixture');
      const [created] = await Promise.all([
        page.waitForResponse(r => r.request().method() === 'POST' && /\/targets$/.test(r.url())),
        button(dialog(page), '确认').click(),
      ]);
      assert.equal(created.status(), 200);
      const target = await created.json();
      await expect(page.getByText('project-fixture', { exact: true })).toBeVisible();
      await expect(page.getByText('server-fixture', { exact: true })).toBeVisible();
      const removed = await request(page, 'DELETE', 'targets/' + target.targetId);
      assert.equal(removed.status(), 200);
    });

    const target = await create('targets', { name: 'browser-target', driverKey: 'fake', baseUrl: 'fake://browser', credentialToken: 'fixture-only' });
    await check('authorize the selected target, publish, and record the supplier revision', async () => {
      await navigate(page, `/deployments?app=${managed.appId}`);
      await button(page, '部署').first().click();
      await expect(dialog(page).getByText('未授权', { exact: true })).toBeVisible();
      await expect(button(dialog(page), '触发部署')).toBeDisabled();
      await button(dialog(page), '授予只读访问').click();
      await expect(dialog(page).getByText('已登记，可以发布', { exact: true })).toBeVisible();
      await page.screenshot({ path: join(artifacts, 'managed-repository-pull-access.png') });
      const release = await trigger(page);
      assert.equal(release.deployment.attemptPhase, 'healthy');
      assert.equal(release.deployment.sourceRevision, builtSha);
      const details = await (await request(page, 'GET', 'repositories/' + bound.id)).json();
      assert.ok(details.applications.some(item => String(item.appId) === managed.appId));
      assert.equal(details.sources.length, 1);
      assert.equal(details.grants[0].state, 'verified');
      await navigate(page, '/repositories');
      await button(page, 'fixture / fixture/managed').click();
      await expect(page.getByRole('link', { name: 'managed-demo', exact: true })).toHaveAttribute('href', `/deployments?app=${managed.appId}`);
      await expect(page.getByText(/^repo-[a-f0-9-]+$/)).toHaveCount(0);
      await navigate(page, `/deployments?app=${managed.appId}&view=history`);
      await expect(page.getByRole('row').filter({ hasText: '#' + release.deployment.deploymentId })).toBeVisible();
    });
    let app, first;
    await check('import the manifest, review effective release parameters, and deploy', async () => {
      await navigate(page, '/deployments');
      await button(page, '注册应用').first().click();
      await button(dialog(page), '使用 Git 地址或镜像').click();
      await page.getByLabel('导入 mosaic.app.yaml', { exact: true }).setInputFiles({
        name: 'mosaic.app.yaml', mimeType: 'application/yaml', buffer: Buffer.from(manifest('release-demo')),
      });
      await expect(page.getByLabel('Manifest（YAML）')).toHaveValue(/name: release-demo/);
      const [registered] = await Promise.all([
        page.waitForResponse(r => r.request().method() === 'POST' && /\/apps$/.test(r.url())),
        button(dialog(page), '确认注册').click(),
      ]);
      assert.equal(registered.status(), 200);
      app = await registered.json();
      assert.equal(app.repoRef, repo);
      await page.waitForURL(`**/deployments?app=${app.appId}`);
      await expect(dialog(page)).toHaveCount(0);
      assert.equal((await (await request(page, 'GET', 'deployments')).json()).some(row => row.appId === app.appId), false);
      await button(page, '部署').click();
      await expect(dialog(page).getByText(repo, { exact: true })).toBeVisible();
      await expect(dialog(page).getByText('release-demo.example.test', { exact: true })).toBeVisible();
      await expect(dialog(page).getByText('browser-target', { exact: true })).toBeVisible();
      first = await trigger(page);
      assert.equal(first.deployment.attemptPhase, 'healthy');
      await page.waitForURL(`**/deployments?app=${app.appId}`);
      await expect(page.getByText('最近一次验证健康', { exact: true })).toBeVisible();
      await expect(page.getByText('Mosaic 接入', { exact: true })).toBeVisible();
      await expect(page.getByText('已接入', { exact: true })).toHaveCount(0);
      await page.screenshot({ path: join(artifacts, 'application-deployment.png') });
    });

    await check('source and target link back to the consuming application and its environment', async () => {
      await navigate(page, '/deploy-sources?source=' + source.codeSourceId);
      await expect(page.getByRole('link', { name: 'release-demo', exact: true })).toHaveAttribute('href', `/deployments?app=${app.appId}`);
      await navigate(page, '/deploy-targets?target=' + target.targetId);
      await expect(page.getByRole('link', { name: 'release-demo', exact: true })).toHaveAttribute('href', `/deployments?view=history&app=${app.appId}&env=prod&target=${target.targetId}`);
      await button(page, '停用').click();
      await expect(dialog(page).getByText('停用后不能在此目标发起新部署。已运行的应用不受影响。')).toBeVisible();
      await expect(dialog(page).getByText('prod', { exact: true })).toHaveCount(2);
      await button(dialog(page), '取消').click();
      await button(page, '移除').click();
      await expect(dialog(page).getByText('同时拆除供应商资源')).toBeVisible();
      await expect(dialog(page).getByRole('checkbox')).not.toBeChecked();
      await button(dialog(page), '取消').click();
    });

    await check('a failed release is separate from the last healthy version and stays in filtered history', async () => {
      assert.equal((await request(page, 'PUT', `apps/${app.appId}/manifest`, { manifestYaml: manifest('release-demo', { broken: true }) })).status(), 200);
      await navigate(page, `/deployments?app=${app.appId}`);
      await button(page, '部署').first().click();
      await expect(dialog(page).getByText('browser-target', { exact: true })).toBeVisible();
      const failed = await trigger(page);
      assert.equal(failed.deployment.attemptPhase, 'failed');
      await page.reload();
      await expect(page.getByText(`#${first.deployment.deploymentId} · ${builtSha.slice(0, 12)} · browser-target`, { exact: true })).toBeVisible();
      await page.getByText('失败摘要', { exact: true }).click();
      await expect(page.getByText(/Failed at the install stage/)).toBeVisible();
      await navigate(page, `/deployments?app=${app.appId}&env=prod&view=history`);
      await page.getByRole('combobox', { name: '发布结果' }).click();
      await page.getByRole('option', { name: '构建失败', exact: true }).click();
      await expect(page.getByRole('row').filter({ hasText: '#' + failed.deployment.deploymentId })).toHaveCount(1);
      await expect(page.getByRole('row').filter({ hasText: '#' + first.deployment.deploymentId })).toHaveCount(0);
      await page.screenshot({ path: join(artifacts, 'filtered-release-history.png') });
    });

    await check('target history keeps its scope and each environment reports its own latest problem', async () => {
      const second = await create('targets', { name: 'browser-second', driverKey: 'fake', baseUrl: 'fake://browser-second', credentialToken: 'fixture-only' });
      const deploy = (envName, targetId) => create(`apps/${app.appId}/deploy`, { envName, targetId });
      const update = yaml => request(page, 'PUT', `apps/${app.appId}/manifest`, { manifestYaml: yaml });
      assert.equal((await update(manifest('release-demo', { twoEnvs: true }))).status(), 200);
      const onSecond = await deploy('prod', second.targetId);
      assert.equal(onSecond.deployment.attemptPhase, 'healthy');
      assert.equal((await update(manifest('release-demo', { twoEnvs: true, broken: true }))).status(), 200);
      const failed = await deploy('prod', target.targetId);
      assert.equal(failed.deployment.attemptPhase, 'failed');
      assert.equal((await update(manifest('release-demo', { twoEnvs: true, extraProd: true, unconfirmed: true }))).status(), 200);
      const unconfirmed = await deploy('constructor', target.targetId);
      assert.equal(unconfirmed.deployment.attemptPhase, 'unknown');
      const staging = await deploy('staging', target.targetId);
      assert.equal(staging.deployment.attemptPhase, 'healthy');
      await navigate(page, '/deployments');
      const appRow = page.getByRole('row').filter({ has: page.getByRole('link', { name: 'release-demo', exact: true }) });
      const prodFailure = appRow.getByRole('listitem').filter({ hasText: /prod.*构建失败/ });
      await expect(appRow.getByText('staging · browser-target', { exact: true })).toBeVisible();
      await expect(prodFailure).toBeVisible();
      await expect(appRow.getByRole('listitem').filter({ hasText: /constructor.*结果未确认/ })).toBeVisible();
      await page.getByRole('combobox', { name: '目标', exact: true }).click();
      await page.getByRole('option', { name: 'browser-second', exact: true }).click();
      await expect(appRow.getByText('prod · browser-second', { exact: true })).toBeVisible();
      await expect(prodFailure).toHaveCount(0);
      await page.getByRole('combobox', { name: '环境', exact: true }).click();
      await page.getByRole('option', { name: 'prod', exact: true }).click();
      await page.getByRole('link', { name: '发布历史', exact: true }).click();
      await expect(page.getByText('目标: browser-second', { exact: true })).toBeVisible();
      assert.equal(new URL(page.url()).searchParams.get('env'), 'prod');
      assert.equal(new URL(page.url()).searchParams.get('target'), second.targetId);
      await expect(page.getByRole('row').filter({ hasText: '#' + failed.deployment.deploymentId })).toHaveCount(0);
      await expect(page.getByRole('row').filter({ hasText: '#' + onSecond.deployment.deploymentId })).toBeVisible();
      await navigate(page, '/deploy-targets?target=' + target.targetId);
      const scopedUrl = `/deployments?view=history&app=${app.appId}&env=prod&target=${target.targetId}`;
      await page.locator(`a[href="${scopedUrl}"]`).click();
      await page.waitForURL('**' + scopedUrl);
      await expect(page.getByRole('row').filter({ hasText: '#' + failed.deployment.deploymentId })).toBeVisible();
      const copied = await page.context().newPage();
      try {
        await copied.goto(page.url(), { waitUntil: 'domcontentloaded' });
        await expect(copied.getByRole('row').filter({ hasText: '#' + failed.deployment.deploymentId })).toBeVisible();
        await expect(copied.getByRole('row').filter({ hasText: '#' + onSecond.deployment.deploymentId })).toHaveCount(0);
      } finally { await copied.close(); }
      await page.reload({ waitUntil: 'domcontentloaded' });
      await expect(page.getByRole('row').filter({ hasText: '#' + failed.deployment.deploymentId })).toBeVisible();
      await expect(page.getByRole('row').filter({ hasText: '#' + onSecond.deployment.deploymentId })).toHaveCount(0);
      await page.getByRole('combobox', { name: '目标', exact: true }).click();
      await page.getByRole('option', { name: '全部目标', exact: true }).click();
      await expect(page.getByRole('row').filter({ hasText: '#' + onSecond.deployment.deploymentId })).toBeVisible();
      await navigate(page, scopedUrl.replace(/target=\d+$/, 'target=999999'));
      await expect(page.getByText('目标: 999999', { exact: true })).toBeVisible();
      await expect(page.getByRole('row')).toHaveCount(0);
      await navigate(page, scopedUrl.replace(/app=\d+/, 'app=999999'));
      await expect(page.getByText('应用: 999999', { exact: true })).toBeVisible();
      await expect(page.getByRole('row')).toHaveCount(0);
      const recovery = await deploy('prod', target.targetId);
      assert.equal(recovery.deployment.attemptPhase, 'healthy');
      await navigate(page, '/deployments');
      await expect(prodFailure).toHaveCount(0);

      await navigate(page, `/deployments?app=${app.appId}`);
      await button(page, '部署域名审批').click();
      const prod = dialog(page).getByRole('region', { name: 'prod', exact: true });
      const stage = dialog(page).getByRole('region', { name: 'staging', exact: true });
      const pending = dialog(page).getByRole('region', { name: 'constructor', exact: true });
      await expect(pending.getByText('已批域名: 暂无', { exact: true })).toBeVisible();
      await expect(pending.getByText('声明域名: first-release-demo.example.test', { exact: true })).toBeVisible();
      await expect(prod.getByText(/声明域名: release-demo.example.test, new-release-demo.example.test/)).toBeVisible();
      await expect(prod).not.toContainText('staging-release-demo.example.test');
      await expect(stage.getByText('声明域名: staging-release-demo.example.test', { exact: true })).toBeVisible();
      await expect(stage).not.toContainText('new-release-demo.example.test');
      await expect(prod.getByText('待批域名: new-release-demo.example.test', { exact: true })).toBeVisible();
      assert.equal((await request(page, 'POST', `apps/${app.appId}/integration/approve`, { envName: 'prod', deploymentId: onSecond.deployment.deploymentId })).status(), 409);
      const decision = page.waitForResponse(r => r.request().method() === 'POST' && r.url().endsWith('/integration/approve'));
      await button(prod, '批准').click();
      const approved = await decision;
      assert.equal(approved.status(), 200);
      assert.deepEqual(approved.request().postDataJSON(), { envName: 'prod', deploymentId: recovery.deployment.deploymentId });
    });

    await check('an image source requires no Git fields and a private source saves only its public key on read', async () => {
      await navigate(page, '/deploy-sources');
      await button(page, '添加发布来源').click();
      await page.getByLabel('来源标识').fill('image-demo-source');
      await page.getByLabel('类型', { exact: true }).click();
      await page.getByRole('option', { name: '容器镜像', exact: true }).click();
      await page.getByLabel('地址', { exact: true }).fill('registry.example.test/org/image-app:latest');
      let response = page.waitForResponse(r => r.request().method() === 'POST' && /\/code-sources$/.test(r.url()));
      await button(dialog(page), '确认').click();
      const image = await (await response).json();
      assert.equal(image.kind, 'image');
      const imageYaml = manifest('image-demo').replace('type: git, branch: main', 'type: image, image: registry.example.test/org/image-app:v2');
      const imageApp = await registerManual('image-demo-source', imageYaml);
      assert.equal(imageApp.codeSourceId, image.codeSourceId);
      assert.equal(imageApp.manifest.services[0].source.image, 'registry.example.test/org/image-app:v2');

      await navigate(page, '/deployments');
      await button(page, '注册应用').click();
      await button(dialog(page), '使用 Git 地址或镜像').click();
      await dialog(page).getByRole('link', { name: '添加发布来源', exact: true }).click();
      await page.getByLabel('来源标识').fill('private-demo-source');
      await page.getByLabel('类型', { exact: true }).click();
      await page.getByRole('option', { name: '私有 Git 仓库 · Deploy Key', exact: true }).click();
      await page.getByLabel('地址', { exact: true }).fill('git@git.example.test:org/private-app.git');
      await button(dialog(page), '签发 Deploy Key').click();
      await expect(dialog(page).getByRole('textbox', { name: '公钥', exact: true })).toHaveValue(/^ssh-ed25519 /);
      await expect(button(dialog(page), '确认')).toBeDisabled();
      await dialog(page).getByRole('checkbox').check();
      response = page.waitForResponse(r => r.request().method() === 'POST' && /\/code-sources$/.test(r.url()));
      await button(dialog(page), '确认').click();
      const privateSource = await (await response).json();
      assert.equal(privateSource.kind, 'git-deploykey');
      assert.match(privateSource.config.deployKeyPublic, /^ssh-ed25519 /);
      assert.equal(privateSource.config.deployKeyRef, undefined);
      const privateYaml = manifest('private-demo').replace('type: git, branch: main', 'type: git-deploykey, branch: main');
      const privateApp = await registerManual('private-demo-source', privateYaml);
      assert.equal(privateApp.codeSourceId, privateSource.codeSourceId);
      assert.equal(privateApp.hasDeployKey, true);
    });

    const other = await create('apps', { codeSourceId: source.codeSourceId, manifestYaml: manifest('other-demo') });
    const { editorAccount } = await command({ action: 'prepare' });
    await command({ action: 'permissions', perms: ['platform:deploy:read', 'deploy:prod:release-demo'] });
    await navigate(operator, '/login');
    await operator.locator('input[name="account"]').fill(editorAccount);
    await operator.locator('input[name="password"]').fill(password);
    const login = operator.waitForResponse(r => r.request().method() === 'POST' && r.url().endsWith('/api/session'));
    await button(operator, '登录').click();
    assert.equal((await login).status(), 200);
    await expect.poll(async () => (await operator.request.get(origin + '/api/me')).status()).toBe(200);
    await check('scoped deployment operator cannot deploy another app, manage connections, or see protected service status', async () => {
      await navigate(operator, `/deployments?app=${app.appId}`);
      await expect(button(operator, '部署')).toBeVisible();
      await expect(operator.getByRole('region', { name: 'prod', exact: true }).getByText('无应用管理读取权限', { exact: true })).toBeVisible();
      await navigate(operator, `/deployments?app=${other.appId}`);
      await expect(button(operator, '部署')).toHaveCount(0);
      assert.equal((await request(operator, 'POST', `apps/${other.appId}/deploy`, { envName: 'prod', targetId: target.targetId })).status(), 403);
      assert.equal((await request(operator, 'POST', `apps/${app.appId}/integration/approve`, { envName: 'prod', deploymentId: first.deployment.deploymentId })).status(), 403);
      await navigate(operator, `/deployments?app=${managed.appId}`);
      await expect(operator.getByText('git@git.example.test:fixture/managed.git · release', { exact: true })).toBeVisible();
      await expect(operator.getByText('fixture / fixture/managed · release', { exact: true })).toHaveCount(0);
      const sources = await (await request(operator, 'GET', 'code-sources')).json();
      assert.equal(sources.some(source => source.codeSourceId === managed.codeSourceId || source.repository), false);
      await command({ action: 'permissions', perms: ['platform:deploy:read', 'platform:deploy:write'] });
      await navigate(operator, `/deployments?register=${bound.id}`);
      await expect(dialog(operator).getByText('没有可用于注册的仓库。', { exact: false })).toBeVisible();
      await expect(dialog(operator).getByText('fixture/managed', { exact: true })).toHaveCount(0);
      await command({ action: 'permissions', perms: ['platform:deploy:read', 'deploy:prod:release-demo'] });
      await navigate(operator, '/deploy-sources');
      await expect(button(operator, '添加发布来源')).toHaveCount(0);
    });

    if (process.env.GITLAB_ACCEPTANCE_TOKEN && process.env.MOSAIC_ACCEPTANCE_GITLAB_REPO && process.env.MOSAIC_ACCEPTANCE_GITLAB_NAMESPACE) {
      await check('register an actual GitLab.com repository by API without writing to the Git host', async () => {
        const connection = await create('repositories/connections', { name: 'gitlab-live-acceptance', provider: 'gitlab',
          baseUrl: 'https://gitlab.com', credentialToken: process.env.GITLAB_ACCEPTANCE_TOKEN, namespaces: [process.env.MOSAIC_ACCEPTANCE_GITLAB_NAMESPACE] });
        const repository = await create(`repositories/connections/${connection.id}/bind`, { remoteId: process.env.MOSAIC_ACCEPTANCE_GITLAB_REPO });
        const input = { repositoryId: repository.id, branch: repository.defaultBranch };
        const preview = await create('apps/from-repository/preview', input);
        assert.match(preview.commitSha, /^[a-f0-9]{40}$/);
        const app = await create('apps/from-repository', { ...input, expectedCommitSha: preview.commitSha });
        assert.equal(app.manifest.services[0].source.branch, repository.defaultBranch);
        const details = await (await request(page, 'GET', 'repositories/' + repository.id)).json();
        assert.equal(details.sources.length, 1);
        assert.equal(String(details.applications[0].appId), app.appId);
      });
    }
  } finally {
    await scopedContext.close();
    await new Promise(resolve => backend.close(resolve));
    await new Promise(resolve => alternateHost.close(resolve));
    await new Promise(resolve => managedRuntime.close(resolve));
    await new Promise(resolve => stagingRuntime.close(resolve));
  }
}

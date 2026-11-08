import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';

/**
 * 应用运维与工作台在真实生产 Compose 组合上的验收(design.md 决策 5):
 * 显式关联、逐维度聚合、有界诊断、影响预览、多入口隔离、单条目启停、
 * 四类角色 summary 分权,以及保留卷重建后关联配置与 CAS 语义不变。
 */
export async function runApplicationOperationsProductionCases({ browser, origin, request, check, values, notes = false }) {
  const suffix = randomUUID().slice(0, 8);
  const ownerKey = 'ops-owner-' + suffix;
  const entryKey = 'ops-entry-' + suffix;
  const zoneKey = 'ops-zone-' + suffix;
  const zoneScope = 'opsz' + suffix.replace(/-/g, '');
  const moduleKey = 'ops-shell-' + suffix;
  const appId = 'ops-app-' + suffix;
  const contexts = [];
  let stale;
  let notesAppId = null;

  await check('production application operations aggregate explicit relations per dimension with bounded diagnose and impact preview', async () => {
    // 健康目标必须有真实的匿名健康端点:Core 的 /api/health 需要内部凭据(探测器仅对内置 Core 自探例外放行),
    // 不能用登记服务冒充;Portal 的 /api/health 是组合内真实的开放健康面
    await request('services', 'POST', { key: ownerKey, name: 'Ops owner', baseUrl: 'http://portal:8086', healthPath: '/api/health' });
    await request('services', 'POST', { key: entryKey, name: 'Ops entry', baseUrl: 'http://127.0.0.1:9', healthPath: '/health' });
    await request('federation/modules', 'POST', { key: moduleKey, name: 'Ops shell', target: 'browser', entry: 'https://mf.example/' + suffix + '/mf-manifest.json', expose: './sdk', enabled: true });
    const app = await request('federation/applications/' + appId, 'PUT', { name: 'Ops app', enabled: true, ownerServiceKey: ownerKey, entryServiceKeys: [entryKey], expectedRevision: 0, browser: { shell: moduleKey, bindings: {} }, node: null });
    assert.deepEqual(app.entryServiceKeys, [entryKey, ownerKey].sort());

    const operations = await request('service-applications/' + appId + '/operations');
    const byKey = new Map(operations.services.map((service) => [service.key, service]));
    assert.equal(byKey.get(ownerKey).relation, 'owner');
    assert.equal(byKey.get(entryKey).relation, 'entry');
    assert.equal(byKey.get(ownerKey).loading, 'unobserved');
    assert.equal(byKey.get(entryKey).loading, 'unobserved');
    assert(!operations.services.some((service) => service.key === 'optimus-api'));

    const diagnose = await request('service-applications/' + appId + '/diagnose', 'POST');
    assert.equal(diagnose.budgetMs, 15000);
    const stages = new Map(diagnose.services.map((service) => [service.key, service.stages]));
    assert.equal(stages.get(entryKey).health.state, 'failing');
    assert(stages.get(entryKey).health.next);
    assert.equal(stages.get(ownerKey).health.state, 'ok');

    const impact = await request('services/' + entryKey + '/impact');
    assert.deepEqual(impact.referencedBy.applications.map((item) => item.appId), [appId]);
    stale = { expectedServiceId: impact.service.serviceId, expectedRevision: impact.service.configurationRevision };

    const summary = await request('workbench/summary');
    for (const source of ['content', 'i18n', 'storage', 'service']) assert.equal(summary.sources[source].state, 'available', source);
  });

  await check('production multiple entries of one application stay independent; disabling one leaves the others ready', async () => {
    await request('services', 'POST', { key: zoneKey, name: 'Ops zone', baseUrl: 'http://portal:8086', healthPath: '/api/health', entryType: 'zone', scope: zoneScope, pathPattern: '/' + zoneScope + '/*' });
    const app = await request('federation/applications/' + appId);
    await request('federation/applications/' + appId, 'PUT', { name: app.name, enabled: true, ownerServiceKey: ownerKey, entryServiceKeys: [entryKey, zoneKey], expectedRevision: app.rowRevision, browser: app.browser, node: null });
    let operations = await request('service-applications/' + appId + '/operations');
    assert.deepEqual(operations.entryServiceKeys, [entryKey, ownerKey, zoneKey].sort());
    assert.equal(operations.services.find((service) => service.key === zoneKey).configuration, 'ready');

    const zone = (await request('services')).find((row) => row.key === zoneKey);
    await request('services/' + zoneKey, 'PUT', { name: zone.name, baseUrl: zone.baseUrl, healthPath: zone.healthPath, entryType: 'zone', scope: zoneScope, pathPattern: '/' + zoneScope + '/*', enabled: false, expectedServiceId: zone.id, expectedRevision: zone.configurationRevision });
    operations = await request('service-applications/' + appId + '/operations');
    const byKey = new Map(operations.services.map((service) => [service.key, service.configuration]));
    assert.equal(byKey.get(zoneKey), 'disabled');
    assert.equal(byKey.get(ownerKey), 'ready');
    assert.equal(byKey.get(entryKey), 'ready');
  });

  if (notes) await check('production Notes (T17) relations aggregate real zone and admin entries with routed gateway facts', async () => {
    notesAppId = 'ops-notes-' + suffix;
    await request('federation/applications/' + notesAppId, 'PUT', { name: 'Ops notes', enabled: true, ownerServiceKey: 'mosaic-notes', entryServiceKeys: ['mosaic-notes-admin'], expectedRevision: 0, browser: { shell: moduleKey, bindings: {} }, node: null });
    const operations = await request('service-applications/' + notesAppId + '/operations');
    const byKey = new Map(operations.services.map((service) => [service.key, service]));
    assert.equal(byKey.get('mosaic-notes').relation, 'owner');
    assert.equal(byKey.get('mosaic-notes-admin').relation, 'entry');
    assert(byKey.get('mosaic-notes').gateway.some((plane) => plane.plane === 'page' && plane.routed));
    assert(byKey.get('mosaic-notes-admin').gateway.some((plane) => plane.plane === 'admin' && plane.routed && plane.targetServiceKey === 'mosaic-notes'));
    assert.equal(byKey.get('mosaic-notes').loading, 'unobserved');
    const diagnose = await request('service-applications/' + notesAppId + '/diagnose', 'POST');
    const stages = new Map(diagnose.services.map((service) => [service.key, service.stages]));
    assert.equal(stages.get('mosaic-notes').health.state, 'ok');
    assert(stages.get('mosaic-notes-admin').health);
    const impact = await request('services/mosaic-notes/impact');
    assert(impact.referencedBy.applications.some((item) => item.appId === notesAppId && item.relation === 'owner'));
  });

  await check('production single-entry disable follows the captured baseline, rejects stale revisions and leaves other entries routable', async () => {
    const entry = (await request('services')).find((row) => row.key === entryKey);
    const disabled = await request('services/' + entryKey, 'PUT', { name: entry.name, baseUrl: entry.baseUrl, healthPath: entry.healthPath, enabled: false, ...stale });
    assert.equal(disabled.configurationRevision, stale.expectedRevision + 1);
    const conflict = await request('services/' + entryKey, 'PUT', { name: entry.name, baseUrl: entry.baseUrl, healthPath: entry.healthPath, enabled: true, ...stale }, 409);
    assert(conflict.error || conflict.message);
    const operations = await request('service-applications/' + appId + '/operations');
    assert.equal(operations.services.find((service) => service.key === entryKey).configuration, 'disabled');
    assert.equal(operations.services.find((service) => service.key === ownerKey).configuration, 'ready');
  });

  await check('production workbench summary shows each role only its authorized sources and hides the rest', async () => {
    const scoped = async (perms) => {
      const account = 'ops_' + randomBytes(4).toString('hex');
      const password = randomBytes(24).toString('base64url');
      values.push(password);
      // 角色名限长 2~20:取资源段做短名
      const role = await request('roles', 'POST', { name: ('ops-' + perms[0].split(':')[1]).slice(0, 20) });
      await request('roles/' + role.id + '/perms', 'PUT', { menuCodes: perms });
      const user = await request('users', 'POST', { account, password });
      await request('users/' + user.id, 'PUT', { roleIds: [String(role.id)] });
      const context = await browser.newContext({ ignoreHTTPSErrors: true });
      contexts.push(context);
      const login = await context.request.post(origin + '/api/session', { headers: { Origin: origin }, data: { account, password } });
      assert.equal(login.status(), 200);
      const response = await context.request.get(origin + '/api/workbench/summary');
      assert.equal(response.status(), 200);
      return (await response.json()).sources;
    };
    assert.deepEqual(Object.keys(await scoped(['platform:i18n:read'])), ['i18n']);
    assert.deepEqual(Object.keys(await scoped(['platform:service:read'])), ['service']);
    assert.deepEqual(Object.keys(await scoped(['platform:content:read'])), ['content']);
    assert.deepEqual(Object.keys(await scoped(['platform:dictionary:read'])), []);
  });

  return {
    verifyPersistent: async () => {
      const operations = await request('service-applications/' + appId + '/operations');
      const byKey = new Map(operations.services.map((service) => [service.key, service]));
      assert.equal(byKey.get(entryKey).configuration, 'disabled');
      assert.equal(byKey.get(zoneKey).configuration, 'disabled');
      assert.equal(byKey.get(entryKey).configurationRevision, stale.expectedRevision + 1);
      const entry = (await request('services')).find((row) => row.key === entryKey);
      const conflict = await request('services/' + entryKey, 'PUT', { name: entry.name, baseUrl: entry.baseUrl, healthPath: entry.healthPath, enabled: true, ...stale }, 409);
      assert(conflict.error || conflict.message);
      const summary = await request('workbench/summary');
      assert.equal(summary.sources.service.state, 'available');
      if (notesAppId) {
        const notesOperations = await request('service-applications/' + notesAppId + '/operations');
        const related = new Map(notesOperations.services.map((service) => [service.key, service.relation]));
        assert.equal(related.get('mosaic-notes'), 'owner');
        assert.equal(related.get('mosaic-notes-admin'), 'entry');
      }
      for (const context of contexts) await context.close();
    },
  };
}

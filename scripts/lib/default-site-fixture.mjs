import { serveNodeMf } from '../../examples/shell-consumer/scripts/serve-node-mf.mjs';

/** Isolated acceptance setup only; does not read a checkout's environment or credentials. */
export async function provisionDefaultSite({ apiUrl, token, origin, getIdentity, serviceKey = 'mosaic-default-site', baseUrl = origin, browserAssetPrefix = '', nodeMf, upgradeLocale = false, includeLocale = true }) {
  const mf = nodeMf || await serveNodeMf();
  async function call(path, method, body) {
    const response = await fetch(`${apiUrl}/${path}`, { method, headers: { Authorization: token, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const result = await response.json();
    if (!response.ok || result.code !== 200) throw new Error(`Default application fixture rejected ${path}`);
    return result.data;
  }
  await call('system/services', 'POST', { key: serviceKey, name: 'Default application', baseUrl, healthPath: '/api/health', entryType: 'none', grants: ['shell-config:read'], enabled: true });
  const domain = [['site', './site', 'site.config'], ['articles', './articles', 'content.articles'], ['messages', './sdk', 'i18n.messages'], ['dynamic', './dynamic', 'content.dynamic']];
  const selections = {};
  for (const target of ['browser', 'node']) {
    const bindings = {};
    for (const [key, producer, expose, capability] of [
      ['shell', 'shell', './runtime'], ['http', 'shell', './http', 'platform.http'],
      ...(includeLocale ? [['locale', 'shell', './locale', 'platform.locale']] : []),
      ...(target === 'browser' ? [['storage', 'shell', './storage', 'platform.storage']] : []),
      ['auth', 'auth', './sdk', 'auth.client'], ...domain.map(([key, expose, capability]) => [key, 'content', expose, capability]),
    ]) {
      const moduleKey = `${serviceKey}-${key}-${target}`;
      await call('system/federation/modules', 'POST', { key: moduleKey, name: `${key} ${target}`, target,
        entry: target === 'browser' ? `${origin}${browserAssetPrefix}/mf/${producer}/mf-manifest.json` : `${mf.origin}/mf/${producer === 'content' ? 'i18n' : producer}/mf-manifest.json`, expose, enabled: true });
      if (capability && !(upgradeLocale && capability === 'platform.locale')) bindings[capability] = moduleKey;
    }
    selections[target] = { shell: `${serviceKey}-shell-${target}`, bindings };
  }
  const path = `system/federation/applications/${serviceKey}`;
  await call(path, 'PUT', { appId: serviceKey, name: 'Default application', ownerServiceKey: serviceKey, enabled: !upgradeLocale, expectedRevision: 0, ...selections });
  if (upgradeLocale) {
    const { rowRevision, ...existing } = await call(path, 'GET');
    if (existing.enabled || existing.node.bindings['platform.locale'] || existing.browser.bindings['platform.locale']) throw new Error('Expected retained legacy bindings');
    const next = { ...existing };
    for (const target of ['browser', 'node']) {
      next[target] = { ...existing[target], bindings: { ...existing[target].bindings, 'platform.locale': `${serviceKey}-locale-${target}` } };
    }
    const upgraded = await call(path, 'PUT', { ...next, expectedRevision: rowRevision });
    if (upgraded.enabled || upgraded.node.bindings['site.config'] !== existing.node.bindings['site.config'] ||
      upgraded.browser.bindings['auth.client'] !== existing.browser.bindings['auth.client']) throw new Error('Locale upgrade replaced existing app settings');
    // Re-enable explicitly for the remaining acceptance stages. The binding change itself did not do so.
    await call(path, 'PUT', { ...next, enabled: true, expectedRevision: upgraded.rowRevision });
  }
  const identity = await getIdentity(serviceKey);
  return { environment: { MOSAIC_API_URL: apiUrl, MOSAIC_APP_ID: serviceKey, MOSAIC_SERVICE_KEY: serviceKey, MOSAIC_SERVICE_IDENTITY_SECRET: identity.secret },
    mf, close: () => nodeMf ? Promise.resolve() : mf.close() };
}

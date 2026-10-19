import { serveNodeMf } from '../../examples/mosaic-shell/scripts/serve-node-mf.mjs';

/** Isolated acceptance setup only; does not read a checkout's environment or credentials. */
export async function provisionReferenceSite({ apiUrl, token, origin, getIdentity, serviceKey = 'mosaic-site', nodeMf }) {
  const mf = nodeMf || await serveNodeMf();
  async function call(path, method, body) {
    const response = await fetch(`${apiUrl}/${path}`, { method, headers: { Authorization: token, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const result = await response.json();
    if (!response.ok || result.code !== 200) throw new Error(`Reference application fixture rejected ${path}`);
    return result.data;
  }
  await call('system/services', 'POST', { key: serviceKey, name: 'Reference application', baseUrl: origin, entryType: 'none', grants: ['shell-config:read'], enabled: true });
  const domain = [['site', './site', 'site.config'], ['articles', './articles', 'content.articles'], ['messages', './sdk', 'i18n.messages'], ['dynamic', './dynamic', 'content.dynamic']];
  const selections = {};
  for (const target of ['browser', 'node']) {
    const bindings = {};
    for (const [key, producer, expose, capability] of [
      ['shell', 'shell', './runtime'], ['http', 'shell', './http', 'platform.http'],
      ...(target === 'browser' ? [['storage', 'shell', './storage', 'platform.storage']] : []),
      ['auth', 'auth', './sdk', 'auth.client'], ...domain.map(([key, expose, capability]) => [key, 'content', expose, capability]),
    ]) {
      const moduleKey = `${serviceKey}-${key}-${target}`;
      await call('system/federation/modules', 'POST', { key: moduleKey, name: `${key} ${target}`, target,
        entry: target === 'browser' ? `${origin}/mf/${producer}/mf-manifest.json` : `${mf.origin}/mf/${producer === 'content' ? 'i18n' : producer}/mf-manifest.json`, expose, enabled: true });
      if (capability) bindings[capability] = moduleKey;
    }
    selections[target] = { shell: `${serviceKey}-shell-${target}`, bindings };
  }
  await call(`system/federation/applications/${serviceKey}`, 'PUT', { appId: serviceKey, name: 'Reference application', ownerServiceKey: serviceKey, enabled: true, expectedRevision: 0, ...selections });
  const identity = await getIdentity(serviceKey);
  return { environment: { MOSAIC_API_URL: apiUrl, MOSAIC_APP_ID: serviceKey, MOSAIC_SERVICE_KEY: serviceKey, MOSAIC_SERVICE_IDENTITY_SECRET: identity.secret },
    mf, close: () => nodeMf ? Promise.resolve() : mf.close() };
}

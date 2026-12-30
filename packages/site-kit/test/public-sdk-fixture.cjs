// Unit boundary: real SDK factories and HTTP, explicit local test loader instead of MF networking.
Object.assign(globalThis, process.getBuiltinModule('node:vm').runInThisContext('({ structuredClone, AbortSignal, AbortController, fetch, Headers, Response, Request })'));
const { createShell } = require('../../shell/dist/runtime');
const http = require('../../shell/dist/providers/http');
const modules = { http, site: require('../../client-sdk/dist/federation/site'), articles: require('../../client-sdk/dist/federation/articles') };
exports.withPublicSdk = async (capability, read) => {
  const bindings = { 'mosaic.http': 'http', 'mosaic.site.config': 'site', 'mosaic.content.articles': 'articles' };
  const bootstrap = { generation: 'mosaic', appId: 'unit-reader', target: 'node', shell: 'unused', bindings,
    modules: Object.fromEntries(Object.keys(modules).map(key => [key, { key, target: 'node', entry: 'test-only', expose: './sdk', enabled: true }])) };
  const base = process.env.MOSAIC_API_URL;
  const shell = await createShell({ bootstrap, loadModule: async row => modules[row.key], host: { apiBaseUrl: base.replace(/\/$/, '') } });
  try { return await read(await shell.getSdk(capability)); } finally { await shell.dispose(); }
};

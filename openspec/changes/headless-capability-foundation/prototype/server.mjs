import { createServer } from 'node:http';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, resolve, extname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createModuleLoader } from './load-module.mjs';
import { initialConfig, applicationConfig } from './module-definitions.mjs';

const root = dirname(fileURLToPath(import.meta.url));
const dataFile = resolve(root, 'data/config.json');
const escapeHtml = value => String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const json = (res, status, value) => {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(value));
};

async function readBody(req) {
  const parts = []; let size = 0;
  for await (const part of req) { size += part.length; if (size > 32768) throw new Error('请求过大'); parts.push(part); }
  return JSON.parse(Buffer.concat(parts).toString());
}

/** Config persistence belongs to management, never to Shell or an SDK module. */
export async function startPrototype({ port = 0, persist = false, configuration } = {}) {
  let saved = structuredClone(configuration || initialConfig());
  if (persist) {
    try { saved = JSON.parse(await readFile(dataFile, 'utf8')); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  // Node consumers use startup configuration until the host is restarted.
  const nodeConfiguration = structuredClone(saved);
  let writes = Promise.resolve();
  const save = async next => {
    saved = next;
    if (persist) {
      const snapshot = JSON.stringify(next, null, 2);
      writes = writes.then(async () => { await mkdir(dirname(dataFile), { recursive: true }); await writeFile(dataFile, snapshot); });
      await writes;
    }
  };
  const requests = [];
  const trace = event => { requests.push(event); if (requests.length > 250) requests.shift(); };
  const loadNodeModule = createModuleLoader({ target: 'node', trace });
  let origin;
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url, origin);
      const path = url.pathname;
      trace({ event: 'request', method: req.method, path });

      // A loopback-only demo editor. This explicit fixture header is NOT production auth.
      if (path.startsWith('/demo-admin')) {
        if (req.headers['x-mosaic-prototype-admin'] !== 'local-demo' ||
            (req.headers.origin && req.headers.origin !== origin)) return json(res, 403, { error: '演示编辑器权限不足' });
        if (req.method === 'GET' && path === '/demo-admin/config') return json(res, 200, saved);
        if (req.method === 'POST' && path === '/demo-admin/module') {
          const value = await readBody(req);
          if (!/^[a-z][a-zA-Z0-9-]{0,40}$/.test(value.key) || !value.name || !/^\.\/[\w/-]+$/.test(value.expose))
            return json(res, 400, { error: '填写合法 key、名称与 ./导出入口' });
          for (const target of ['browser', 'node']) {
            const entry = new URL(value.entries?.[target], origin);
            if (!['http:', 'https:'].includes(entry.protocol) || entry.username || entry.password)
              return json(res, 400, { error: '填写不含凭据的 HTTP(S) MF 地址' });
          }
          await save({ ...saved, modules: { ...saved.modules, [value.key]: {
            key: value.key, name: value.name, expose: value.expose, enabled: value.enabled === true,
            entries: { browser: value.entries.browser, node: value.entries.node },
          } } });
          return json(res, 200, { saved: true });
        }
        const binding = /^\/demo-admin\/apps\/([a-z]+)\/binding$/.exec(path);
        if (req.method === 'POST' && binding) {
          const value = await readBody(req); const app = saved.apps[binding[1]];
          if (!app || !/^[a-z][\w.-]{0,65}$/.test(value.capability) || !saved.modules[value.moduleKey])
            return json(res, 400, { error: '应用、能力或 MF 条目不存在' });
          await save({ ...saved, apps: { ...saved.apps, [binding[1]]: { bindings: { ...app.bindings, [value.capability]: value.moduleKey } } } });
          return json(res, 200, { saved: true, message: '已保存；重新启动应用后使用。' });
        }
        return json(res, 404, { error: '管理接口不存在' });
      }

      const bootstrap = /^\/api\/bootstrap\/([a-z]+)$/.exec(path);
      if (bootstrap) return json(res, 200, applicationConfig(saved, bootstrap[1], 'browser', origin));

      // Tiny co-hosted Portal/Core fixtures: HTTP APIs are separate from the MF code path.
      if (path === '/api/messages' || path === '/api/custom-messages') {
        const zh = url.searchParams.get('locale') === 'zh-CN';
        const custom = path === '/api/custom-messages';
        return json(res, 200, { locale: zh ? 'zh-CN' : 'en-US', text: custom
          ? (zh ? '自定义提供者：模块可替换，业务调用保持不变。' : 'Custom provider: replace the module, keep the business caller.')
          : (zh ? '默认提供者：组合能力，构建自己的应用。' : 'Default provider: compose capabilities for your application.') });
      }

      const ssr = /^\/ssr\/([a-z]+)$/.exec(path);
      if (ssr) {
        const config = applicationConfig(nodeConfiguration, ssr[1], 'node', origin);
        const { createShell } = await loadNodeModule(config.shell);
        const user = url.searchParams.get('user'); // Identity fixture only, never used as real auth.
        const values = new Map();
        const memory = { get length() { return values.size; }, key: i => [...values.keys()][i] ?? null,
          getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) };
        const shell = await createShell({ config, loadModule: loadNodeModule,
          host: { apiBase: `${origin}/api`, storageArea: memory, user: user ? { id: user } : null, trace } });
        try {
          const sdk = await shell.getSdk('i18n.messages');
          const message = await sdk.load(url.searchParams.get('locale') || 'zh-CN');
          const identity = config.bindings['auth.identity'] ? (await shell.getSdk('auth.identity')).getUser() : null;
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'private, no-store' });
          return res.end(`<html lang="${message.locale}"><meta charset="utf-8"><title>Node MF SSR 原型</title><body><h1>Node MF SSR</h1><p id="ssr-message">${escapeHtml(message.text)}</p><p id="ssr-provider">${escapeHtml(message.provider)}</p><p id="ssr-user">${escapeHtml(identity?.id || 'anonymous')}</p><p>这里的身份是请求隔离夹具，不是真实登录。</p></body></html>`);
        } finally { await shell.dispose(); }
      }

      const staticRoot = path.startsWith('/mf/') ? resolve(root, 'dist') : resolve(root, 'web');
      const relative = path.startsWith('/mf/') ? path.slice(4) : path === '/' ? 'index.html' : path === '/react' ? 'react.html' : path.slice(1);
      const bundle = ['/app.js', '/react-app.js'].includes(path);
      const file = bundle ? resolve(root, 'dist/web', path.slice(1)) : resolve(staticRoot, relative);
      if (!bundle && !file.startsWith(staticRoot + sep)) return json(res, 404, { error: '不存在' });
      const types = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json' };
      const contents = await readFile(file);
      res.writeHead(200, { 'Content-Type': types[extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
      return res.end(contents);
    } catch (error) {
      return json(res, error.code === 'ENOENT' ? 404 : 500, { error: error.code === 'ENOENT' ? '文件不存在' : error.message });
    }
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', resolve); });
  origin = `http://127.0.0.1:${server.address().port}`;
  return { origin, requests, close: async () => {
    server.closeAllConnections();
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  } };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const app = await startPrototype({ port: Number(process.env.MOSAIC_DEMO_PORT || 0), persist: true });
  console.log(`Mosaic MF 原型: ${app.origin} （仅本机；配置保存在原型 data/）`);
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => { void app.close().then(() => process.exit(0)); });
}

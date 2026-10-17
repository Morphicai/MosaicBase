import { createModuleLoader } from '../load-module.mjs';

const $ = id => document.getElementById(id);
const adminHeaders = { 'Content-Type': 'application/json', 'X-Mosaic-Prototype-Admin': 'local-demo' };
let appId = 'website', locale = 'zh-CN', config, registry, shell, preferences, selected;
let generation = 0;
function trace(event) {
  const row = document.createElement('li');
  row.textContent = typeof event === 'string' ? event : JSON.stringify(event);
  $('trace').append(row);
  while ($('trace').children.length > 45) $('trace').firstChild.remove();
}
const loadModule = createModuleLoader({ target: 'browser', trace });
async function api(path, value) {
  const response = await fetch(path, { method: value ? 'POST' : 'GET', headers: adminHeaders, ...(value ? { body: JSON.stringify(value) } : {}) });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || `HTTP ${response.status}`);
  return result;
}
function report(capability, status, error) { trace({ capability, status, ...(error ? { error } : {}) }); }
function showError(error) { $('message').textContent = error.message; $('message').classList.add('error'); trace(`ERROR ${error.message}`); }

async function showMessage() {
  const current = generation, activeShell = shell;
  try {
    const sdk = await activeShell.getSdk('i18n.messages');
    const result = await sdk.load(locale);
    if (current !== generation || activeShell !== shell) return;
    $('message').textContent = result.text; $('message').classList.remove('error'); $('provider').textContent = `${appId} · ${result.provider}`;
  } catch (error) { if (current === generation) showError(error); }
}

function renderRegistry() {
  $('providers').replaceChildren();
  for (const key of ['messages', 'customMessages', 'invalid']) {
    const definition = registry.modules[key];
    if (!definition) continue;
    const button = document.createElement('button');
    button.dataset.module = key; button.setAttribute('aria-pressed', String(selected === key));
    button.append(document.createTextNode(key === 'messages' ? '默认词条 MF' : key === 'customMessages' ? '自定义词条 MF' : '错误导出 MF'));
    const description = document.createElement('small');description.textContent = key === 'invalid' ? '演示失败反馈' : key; button.append(description);
    button.onclick = () => { selected = key; renderRegistry(); };
    $('providers').append(button);
  }
  $('config').textContent = JSON.stringify({ appId, bindings: config.bindings }, null, 2);
}

async function start() {
  const current = ++generation;
  const old = shell; shell = null; preferences = null;
  for (const key of ['write', 'read', 'clear']) $(key).disabled = true;
  $('message').textContent = '正在加载 Shell MF…'; $('message').classList.remove('error'); $('provider').textContent = '';
  $('storage-result').textContent = '尚未接入偏好 SDK';
  if (old) await old.dispose();
  try {
    const [nextConfig, nextRegistry] = await Promise.all([api(`/api/bootstrap/${appId}`), api('/demo-admin/config')]);
    const module = await loadModule(nextConfig.shell);
    const nextShell = await module.createShell({ config: nextConfig, loadModule,
      host: { apiBase: location.origin + '/api', storageArea: window.localStorage, trace }, report });
    if (current !== generation) { await nextShell.dispose(); return; }
    config = nextConfig; registry = nextRegistry; shell = nextShell; selected = config.bindings['i18n.messages'];
    $('ssr-link').href = `/ssr/${appId}?locale=${locale}`;
    renderRegistry(); await showMessage();
    if (config.bindings['business.preferences']) {
      preferences = await shell.getSdk('business.preferences');
      for (const key of ['write', 'read', 'clear']) $(key).disabled = false;
      $('storage-result').textContent = JSON.stringify(preferences.get());
    }
  } catch (error) { if (current === generation) showError(error); }
}

for (const button of document.querySelectorAll('[data-app]')) button.onclick = async () => {
  appId = button.dataset.app; $('save-result').textContent = '';
  for (const item of document.querySelectorAll('[data-app]')) item.setAttribute('aria-pressed', String(item === button));
  await start();
};
for (const [id, value] of [['zh', 'zh-CN'], ['en', 'en-US']]) $(id).onclick = async () => {
  locale = value; $('zh').setAttribute('aria-pressed', String(id === 'zh')); $('en').setAttribute('aria-pressed', String(id === 'en'));
  $('ssr-link').href = `/ssr/${appId}?locale=${locale}`;
  if (shell) await showMessage();
};
$('restart').onclick = () => void start();
$('save').onclick = async () => {
  try { await api(`/demo-admin/apps/${appId}/binding`, { capability: 'i18n.messages', moduleKey: selected });
    $('save-result').textContent = '已保存；当前页面仍使用原实例，点击“重新启动应用”查看。';
  } catch (error) { $('save-result').textContent = error.message; }
};
$('module-form').onsubmit = async event => {
  event.preventDefault();
  const data = new FormData(event.currentTarget);
  try {
    await api('/demo-admin/module', { key: data.get('key'), name: data.get('name'), expose: data.get('expose'), enabled: data.has('enabled'), entries: { browser: data.get('browser'), node: data.get('node') } });
    $('module-result').textContent = '条目已保存，未执行版本或依赖校验。';
  } catch (error) { $('module-result').textContent = error.message; }
};
$('add').onclick = async () => {
  try {
    await api('/demo-admin/module', { key: 'preferences', name: '业务偏好 SDK', expose: './sdk', enabled: true,
      entries: { browser: '/mf/browser/preferences/mf-manifest.json', node: '/mf/node/preferences/mf-manifest.json' } });
    await api(`/demo-admin/apps/${appId}/binding`, { capability: 'business.preferences', moduleKey: 'preferences' });
    await start();
    $('storage-result').textContent = `偏好 SDK 已接入 · ${JSON.stringify(preferences.get())}`;
  } catch (error) { $('storage-result').textContent = error.message; }
};
for (const [id, action] of [['write', () => { preferences.set(JSON.parse($('preference').value)); return preferences.get(); }], ['read', () => preferences.get()], ['clear', () => { preferences.clear(); return preferences.get(); }]]) {
  $(id).onclick = () => { try { $('storage-result').textContent = JSON.stringify(action()); } catch (error) { $('storage-result').textContent = error.message; } };
}
window.mosaicPrototype = { api, start, get shell() { return shell; } };
void start();

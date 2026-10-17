import { StrictMode, createElement as h, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ShellProvider, useSdk } from '../react/adapter.mjs';
import { createModuleLoader } from '../load-module.mjs';

const $ = id => document.getElementById(id);
const root = createRoot($('react-root'));
const loadModule = createModuleLoader({ target: 'browser', trace });
let shell, activeStorage, activeUser = null, activeApp;
let queue = Promise.resolve(), generation = 0;

function trace(event) {
  const row = document.createElement('li'); row.textContent = JSON.stringify(event);
  $('react-trace').append(row);
  while ($('react-trace').children.length > 35) $('react-trace').firstChild.remove();
}
function Messages() {
  const messages = useSdk('i18n.messages');
  const [locale, setLocale] = useState('zh-CN');
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);
  useEffect(() => {
    let active = true; setResult(null); setError(null);
    messages.load(locale).then(value => { if (active) setResult(value); }, reason => { if (active) setError(reason); });
    return () => { active = false; };
  }, [messages, locale]);
  return h('div', null,
    h('div', { className: 'toolbar' }, ...[['zh-CN', '中文'], ['en-US', 'English']].map(([value, label]) =>
      h('button', { key: value, 'aria-pressed': locale === value, onClick: () => setLocale(value) }, label))),
    h('p', { id: 'react-message', className: 'result', role: error ? 'alert' : 'status' }, error?.message || result?.text || '正在读取词条…'));
}
function PersonalPanel() {
  const identity = useSdk('auth.identity');
  const personal = useSdk('business.user-preferences');
  const storage = useSdk('platform.storage');
  const publicPreferences = storage.scope('appearance');
  const [value, setValue] = useState('my draft');
  const [personalValue, setPersonalValue] = useState(() => personal.get());
  const [theme, setTheme] = useState(() => publicPreferences.get('theme'));
  const user = identity.getUser()?.id || 'anonymous';
  return h('section', { className: 'personal-panel' },
    h('p', { id: 'react-user' }, `当前演示身份：${user}`),
    h('label', { htmlFor: 'personal-value' }, '当前用户的缓存内容'),
    h('div', { className: 'toolbar' }, h('input', { id: 'personal-value', value, onChange: event => setValue(event.target.value) }),
      h('button', { onClick: () => { personal.set(value); setPersonalValue(personal.get()); } }, '保存用户缓存')),
    h('output', { id: 'personal-result' }, JSON.stringify(personalValue)),
    h('div', { className: 'toolbar' }, h('button', { onClick: () => { publicPreferences.set('theme', 'compact'); setTheme('compact'); } }, '保存公共偏好')),
    h('output', { id: 'public-result' }, JSON.stringify(theme)));
}
function Consumer({ minimal }) {
  return h('div', null, h(Messages), minimal
    ? h('p', { id: 'minimal-ready', className: 'muted' }, '仅加载 HTTP 和词条 MF，未配置 storage / Auth。')
    : h(PersonalPanel));
}

/** Host handles identity changes; the MF manager does not implement authentication. */
function start(appId, user, { invalid = false } = {}) {
  const current = ++generation;
  for (const button of document.querySelectorAll('[data-user], [data-mode], #react-invalid')) button.disabled = true;
  root.render(h('p', { role: 'status' }, '正在建立新的应用上下文…'));
  queue = queue.catch(() => {}).then(async () => {
    const oldShell = shell, oldStorage = activeStorage;
    shell = null; activeStorage = null;
    if (oldShell) await oldShell.dispose();
    if (oldStorage && activeUser !== user) oldStorage.clearUser();
    if (current !== generation) return;
    const response = await fetch(`/api/bootstrap/${appId}`);
    if (!response.ok) throw new Error(`读取应用配置失败：HTTP ${response.status}`);
    const config = await response.json();
    if (invalid) config.bindings['i18n.messages'] = 'invalid'; // Explicit local failure fixture.
    const module = await loadModule(config.shell);
    const next = await module.createShell({ config, loadModule,
      host: { apiBase: location.origin + '/api', storageArea: window.localStorage, user: user ? { id: user } : null, trace },
      report: (capability, status) => trace({ capability, status }) });
    if (current !== generation) { await next.dispose(); return; }
    shell = next; activeApp = appId; activeUser = user;
    activeStorage = config.bindings['platform.storage'] ? await shell.getSdk('platform.storage') : null;
    const capabilities = ['i18n.messages', ...(appId === 'minimal' ? [] : ['platform.storage', 'auth.identity', 'business.user-preferences'])];
    root.render(h(StrictMode, null, h(ShellProvider, { key: current, shell, capabilities }, h(Consumer, { minimal: appId === 'minimal' }))));
    $('react-context').textContent = `${appId} · ${user || 'anonymous'}`;
    for (const button of document.querySelectorAll('[data-user]')) button.setAttribute('aria-pressed', String(button.dataset.user === (user || '')));
    for (const button of document.querySelectorAll('[data-mode]')) button.setAttribute('aria-pressed', String(button.dataset.mode === appId));
  }).catch(error => {
    if (current === generation) root.render(h('p', { role: 'alert', className: 'error' }, error.message));
  }).finally(() => {
    if (current === generation) for (const button of document.querySelectorAll('[data-user], [data-mode], #react-invalid')) button.disabled = false;
  });
  return queue;
}
for (const button of document.querySelectorAll('[data-user]')) button.onclick = () => void start(activeApp || 'reactdemo', button.dataset.user || null);
for (const button of document.querySelectorAll('[data-mode]')) button.onclick = () => void start(button.dataset.mode, activeUser);
$('react-invalid').onclick = () => void start(activeApp || 'reactdemo', activeUser, { invalid: true });
window.mosaicReactPrototype = { start, get shell() { return shell; } };
void start(new URLSearchParams(location.search).get('app') === 'minimal' ? 'minimal' : 'reactdemo', null);

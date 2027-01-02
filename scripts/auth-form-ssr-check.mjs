#!/usr/bin/env node
/** Render actual Auth UI source on the server; temporary CJS output avoids introducing a test runner. */
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, symlink, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
const uiRequire = createRequire(new URL('../packages/auth-ui/package.json', import.meta.url));
const nextRequire = createRequire(new URL('../packages/default-site/package.json', import.meta.url));
const ts = uiRequire('typescript'), React = uiRequire('react');
const { renderToStaticMarkup } = nextRequire('react-dom/server');
const directory = await mkdtemp(join(tmpdir(), 'mosaic-auth-ssr-'));
try {
  await symlink(new URL('../packages/auth-ui/node_modules', import.meta.url).pathname, join(directory, 'node_modules'));
  for (const name of ['AuthProvider', 'AuthPanel', 'CustomLogin', 'AuthMethodIcon']) {
    const source = await readFile(new URL(`../packages/auth-ui/src/${name}.tsx`, import.meta.url), 'utf8');
    await writeFile(join(directory, name + '.js'), ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2020, esModuleInterop: true } }).outputText);
  }
  for (const name of ['login-ui-registry', 'appearance', 'mf-login-loader']) {
    const source = await readFile(new URL(`../packages/auth-ui/src/${name}.ts`, import.meta.url), 'utf8');
    await writeFile(join(directory, name + '.js'), ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText);
  }
  const require = createRequire(join(directory, 'entry.js'));
  const { AuthProvider } = require('./AuthProvider.js'), { AuthPanel } = require('./AuthPanel.js');
  const { useAuth } = require('./AuthProvider.js');
  function Identity() { return React.createElement('span', null, useAuth().state.user?.userId || useAuth().state.status); }
  const selected = { getState: () => ({ status: 'anonymous', user: null, realmKey: 'fixture' }), getInitialConfig: () => null };
  const selectedIdentity = renderToStaticMarkup(React.createElement(AuthProvider, { client: selected, realmKey: 'fixture', initialState: { status: 'authenticated', user: { userId: 'stale-SSR-user' }, realmKey: 'fixture' } }, React.createElement(Identity)));
  assert.equal(selectedIdentity, '<span>anonymous</span>');
  const realmKey = 'fixture';
  const config = { realmKey, name: 'Fixture', version: 'v1', methods: [{ connectionKey: 'fixture', kind: 'custom', slug: 'custom', name: 'Custom', icon: 'custom', displayOrder: 0, mode: 'form', form: { version: 1, fields: [
    { id: 'tenant', type: 'text', label: 'Tenant', help: 'Use the tenant configured for your account', required: true },
    { id: 'captcha', type: 'custom', label: 'Local captcha', renderer: 'custom.captcha', secret: true, required: true },
  ] } }] };
  const render = props => renderToStaticMarkup(React.createElement(AuthProvider, { client: null, realmKey, initialConfig: config, initialState: { status: 'anonymous', user: null, realmKey } }, React.createElement(AuthPanel, props)));
  const authenticated = { status: 'authenticated', user: { userId: 'fixture-user', username: 'legacy-user' }, realmKey };
  function renderSignedIn(props) {
    return renderToStaticMarkup(React.createElement(AuthProvider, { client: null, realmKey, initialConfig: config, initialState: authenticated },
      React.createElement(AuthPanel, props)));
  }
  assert.match(renderSignedIn({}), /Signed in as legacy-user/);
  assert.doesNotMatch(renderSignedIn({}), /type="password"/);
  assert.doesNotMatch(renderSignedIn({ requireFreshSignIn: true }), /Signed in as legacy-user/);
  assert.match(renderSignedIn({ requireFreshSignIn: true }), /role="tabpanel"/);
  const unsupported = render({});
  assert.match(unsupported, /No local renderer is registered/); assert.doesNotMatch(unsupported, /<script|<iframe/);
  assert.match(unsupported, /Use the tenant configured for your account/); assert.match(unsupported, /aria-describedby="[^"]+-field-tenant-help"/);
  const identifierFirst = render({ identifierFirst: true });
  assert.match(identifierFirst, /Email sign-in lookup/); assert.match(identifierFirst, /id="[^"]+-lookup"/);
  assert.doesNotMatch(identifierFirst, /role="tablist"/);
  const custom = render({ style: { padding: 12 }, slots: { header: React.createElement('h1', null, 'Custom heading'), footer: React.createElement('p', null, 'Custom footer') },
    fieldRenderers: { 'custom.captcha': (field, value, onChange, context) => { assert.equal(context.form.version, 1); assert.equal(context.operation, 'signIn'); return React.createElement('input', { name: field.id, 'data-local-renderer': 'captcha' }); } } });
  assert.match(custom, /data-local-renderer="captcha"/); assert.match(custom, /Custom heading/); assert.match(custom, /Custom footer/);
  assert.match(custom, /padding:12px/); assert.doesNotMatch(custom, /No local renderer/);
  const { createLoginUiRegistry } = require('./login-ui-registry.js');
  const registry = createLoginUiRegistry();
  registry.register('supplier.example', () => React.createElement('p', null, 'Should mount only after begin'));
  assert.throws(() => registry.register('supplier.example', () => null));
  assert.throws(() => registry.register('https://supplier.example/login.js', () => null));
  const customConfig = { ...config, methods: [{ ...config.methods[0], mode: 'custom-ui', form: undefined, ui: { componentKey: 'supplier.example' } }] };
  const placeholder = renderToStaticMarkup(React.createElement(AuthProvider, { client: null, realmKey, loginUi: registry, initialConfig: customConfig }, React.createElement(AuthPanel)));
  assert.match(placeholder, /data-auth-connection/); assert.doesNotMatch(placeholder, /Should mount only after begin|Loading sign-in component/);
  const missing = renderToStaticMarkup(React.createElement(AuthProvider, { client: null, realmKey, initialConfig: customConfig }, React.createElement(AuthPanel)));
  assert.match(missing, /data-auth-connection/); assert.doesNotMatch(missing, /not installed/);
  const { CustomLogin } = require('./CustomLogin.js');
  const loading = renderToStaticMarkup(React.createElement(CustomLogin, { client: null, method: customConfig.methods[0], registry }));
  assert.match(loading, /Loading sign-in component/); assert.doesNotMatch(loading, /Should mount only after begin/);
  const { AuthMethodIcon } = require('./AuthMethodIcon.js');
  const brand = { ...config.methods[0], slug: 'google', icon: 'google', logo: { url: '/light.svg', darkUrl: '/dark.svg' } };
  const logo = renderToStaticMarkup(React.createElement(AuthMethodIcon, { method: brand, theme: 'dark' }));
  assert.match(logo, /src="\/dark.svg"/); assert.match(logo, /referrerPolicy="no-referrer"/i);
  const standard = renderToStaticMarkup(React.createElement(AuthMethodIcon, { method: { ...brand, logo: undefined } }));
  assert.match(standard, /#4285F4/); assert.doesNotMatch(standard, />G</);
  const override = renderToStaticMarkup(React.createElement(AuthMethodIcon, { method: brand, render: () => React.createElement('svg', { 'data-app-icon': true }) }));
  assert.match(override, /data-app-icon/); assert.doesNotMatch(override, /<img/);
  assert.equal(renderToStaticMarkup(React.createElement(AuthMethodIcon, { method: brand, render: () => null })), '');
  const embedded = render({ appearance: { theme: 'dark', variant: 'embedded', variables: { accentColor: '#7c3aed', borderRadius: '4px' } } });
  assert.match(embedded, /data-theme="dark"/); assert.match(embedded, /data-variant="embedded"/);
  assert.match(embedded, /--auth-accent-color:#7c3aed/); assert.match(embedded, /box-shadow:none/);
  const formFirst = renderToStaticMarkup(React.createElement(AuthProvider, { client: null, realmKey, initialConfig: { ...config, defaultConnectionKey: 'social', methods: [config.methods[0], { ...brand, connectionKey: 'social', mode: 'redirect', name: 'Google', form: undefined }] } }, React.createElement(AuthPanel)));
  assert.ok(formFirst.indexOf('role="tablist"') < formFirst.indexOf('role="tabpanel"'));
  assert.ok(formFirst.indexOf('role="tabpanel"') < formFirst.indexOf('aria-label="Other sign-in methods"'));
  assert.match(formFirst, /aria-selected="true"/); assert.match(formFirst, /aria-label="Continue with Google"/);
  const socialButton = formFirst.match(/<button[^>]+class="auth-social-button"[^>]*>([\s\S]*?)<\/button>/);
  assert.ok(socialButton); assert.doesNotMatch(socialButton[1], />Google</);
  console.log(JSON.stringify({ status: 'passed', checks: ['SSR-without-window', 'local-renderer', 'slots', 'theme', 'unknown-renderer-fallback', 'custom-ui-explicit-selection', 'method-logo', 'icon-override', 'embedded-appearance', 'form-first-tabs', 'identifier-first-lookup', 'social-icon-only-footer'] }));
} finally { await rm(directory, { recursive: true, force: true }); }

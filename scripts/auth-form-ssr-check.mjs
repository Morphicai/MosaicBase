#!/usr/bin/env node
/** Render actual Auth UI source on the server; temporary CJS output avoids introducing a test runner. */
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, symlink, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
const uiRequire = createRequire(new URL('../packages/auth-ui/package.json', import.meta.url));
const nextRequire = createRequire(new URL('../packages/optimus-next/package.json', import.meta.url));
const ts = uiRequire('typescript'), React = uiRequire('react');
const { renderToStaticMarkup } = nextRequire('react-dom/server');
const directory = await mkdtemp(join(tmpdir(), 'optimus-auth-ssr-'));
try {
  await symlink(new URL('../packages/auth-ui/node_modules', import.meta.url).pathname, join(directory, 'node_modules'));
  for (const name of ['AuthProvider', 'AuthPanel']) {
    const source = await readFile(new URL(`../packages/auth-ui/src/${name}.tsx`, import.meta.url), 'utf8');
    await writeFile(join(directory, name + '.js'), ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2020, esModuleInterop: true } }).outputText);
  }
  const require = createRequire(join(directory, 'entry.js'));
  const { AuthProvider } = require('./AuthProvider.js'), { AuthPanel } = require('./AuthPanel.js');
  const realmKey = 'fixture';
  const config = { realmKey, name: 'Fixture', version: 'v1', methods: [{ connectionKey: 'fixture', kind: 'custom', slug: 'custom', name: 'Custom', icon: 'custom', displayOrder: 0, interaction: 'credential-request', form: { version: 1, fields: [
    { id: 'tenant', type: 'text', label: 'Tenant', required: true },
    { id: 'captcha', type: 'custom', label: 'Local captcha', renderer: 'custom.captcha', secret: true, required: true },
  ] } }] };
  const render = props => renderToStaticMarkup(React.createElement(AuthProvider, { realmKey, initialConfig: config, initialState: { status: 'anonymous', user: null, realmKey } }, React.createElement(AuthPanel, props)));
  const unsupported = render({});
  assert.match(unsupported, /No local renderer is registered/); assert.doesNotMatch(unsupported, /<script|<iframe/);
  const custom = render({ style: { padding: 12 }, slots: { header: React.createElement('h1', null, 'Custom heading'), footer: React.createElement('p', null, 'Custom footer') },
    fieldRenderers: { 'custom.captcha': (field, value, onChange, context) => { assert.equal(context.form.version, 1); assert.equal(context.operation, 'signIn'); return React.createElement('input', { name: field.id, 'data-local-renderer': 'captcha' }); } } });
  assert.match(custom, /data-local-renderer="captcha"/); assert.match(custom, /Custom heading/); assert.match(custom, /Custom footer/);
  assert.match(custom, /padding:12px/); assert.doesNotMatch(custom, /No local renderer/);
  console.log(JSON.stringify({ status: 'passed', checks: ['SSR-without-window', 'local-renderer', 'slots', 'theme', 'unknown-renderer-fallback'] }));
} finally { await rm(directory, { recursive: true, force: true }); }

import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export function externalProductionOverlay({ external, root, masterSecret, values }) {
  if (!external) return {};
  const { deriveServiceSecret } = createRequire(join(root, 'packages/server-sdk/package.json'))('./dist/index.js');
  const services = {};
  for (const [role, port] of [['journal', 8186], ['reader', 8187]]) {
    const descriptor = JSON.parse(readFileSync(join(external.projects, role, 'mosaic-app.json'), 'utf8'));
    const identity = deriveServiceSecret(masterSecret, descriptor.key); values.push(identity);
    services[role] = {
      image: external.images[role].image, networks: ['cms'],
      depends_on: { core: { condition: 'service_healthy' } },
      environment: { [descriptor.envPrefix + '_API_URL']: 'http://core:8084/api', [descriptor.envPrefix + '_IDENTITY_SECRET']: identity },
      ...(role === 'journal' ? { volumes: ['external-business-data:/data'] } : {}),
    };
  }
  return { services, volumes: { 'external-business-data': {} } };
}

export async function runExternalProductionCases({ external, page, browser, origin, portalOrigin, request, fetch, check, compose, run, overrides, values, password, clientContext, second, connection, artifacts }) {
  const primary = JSON.parse(readFileSync(join(external.projects, 'journal/registration.json'), 'utf8'));
  const reader = JSON.parse(readFileSync(join(external.projects, 'reader/registration.json'), 'utf8')).primary;
  const business = JSON.parse(readFileSync(join(external.projects, 'journal/mosaic-app.json'), 'utf8'));
  const consumer = JSON.parse(readFileSync(join(external.projects, 'reader/mosaic-app.json'), 'utf8'));
  const key = business.key, scope = business.scope, capability = business.capability;
  const rewrite = value => JSON.parse(JSON.stringify(value).replaceAll('http://127.0.0.1:REPLACE_PORT', 'http://journal:8186'));
  const descriptors = [rewrite(primary.primary), rewrite(primary.admin), JSON.parse(JSON.stringify(reader).replaceAll('http://127.0.0.1:REPLACE_PORT', 'http://reader:8187'))];
  const moduleKeys = {};
  const delay = ms => new Promise(yes => setTimeout(yes, ms));
  const eventually = async (action,attempts=70) => { let failure; for (let i = 0; i < attempts; i++) { try { return await action(); } catch (error) { failure = error; await delay(1000); } } throw failure; };
  const restartConsumer=async()=>{
    await compose(['restart','reader']);
    await compose(['up','-d','--no-build','--wait','--wait-timeout','120','reader']);
  };
  const privateNode = '/_mosaic/mf/node/';
  const nodeGet = async (service, path, expected, headers = {}) => {
    const result = await compose(['exec', '-T', 'core', 'node', '-e', `fetch(${JSON.stringify('http://' + service + path)},{headers:${JSON.stringify(headers)}}).then(r=>{if(r.status!==${expected})throw Error('Expected ${expected}, received '+r.status)}).catch(e=>{console.error(e.message);process.exit(1)})`]);
    assert.equal(result.code, 0);
  };
  await check('external images preserve runtime dependencies, run without root, and publish no raw backend ports', async () => {
    const ps = await compose(['ps', '--format', 'json']);
    const rows = ps.stdout.trim().split('\n').map(line => JSON.parse(line));
    for (const role of ['journal', 'reader']) {
      assert(rows.find(row => row.Service === role));
      assert(!(rows.find(row => row.Service === role).Publishers || []).some(item => item.PublishedPort));
      await compose(['exec', '-T', role, 'node', '--input-type=module', '-e', "if(process.getuid()===0)throw Error('Root');await import('@mosaic-base/shell/node');await import('@mosaic-base/server-sdk');"]);
      const expected=external.hashes[role+'/pnpm-lock.yaml'];
      await compose(['exec','-T',role,'node','-e',`const fs=require('fs');if(require('crypto').createHash('sha256').update(fs.readFileSync('/app/pnpm-lock.yaml')).digest('hex')!==${JSON.stringify(expected)})throw Error('Lockfile changed during image build');if(fs.existsSync('/app/node_modules/webpack')||fs.existsSync('/app/node_modules/typescript'))throw Error('Build tooling entered runtime');`]);
      if(role==='reader')await compose(['exec','-T',role,'node','-e',"const peer=require('node:module').createRequire(require.resolve('@mosaic-base/shell/package.json'));if(peer('react')!==require('react'))throw Error('Shell and consumer resolved different React instances');"]);
    }
    await nodeGet('reader:8187', '/reader', 403);
    await nodeGet('journal:8186', '/', 403);
    await nodeGet('journal:8186', privateNode + 'records/mf-manifest.json', 200);
    await nodeGet('journal:8186', privateNode + 'records/mf-manifest.json', 404, { Origin: portalOrigin });
    await nodeGet('journal:8186', '/public/notes', 403, { 'x-optimus-gateway-context': 'forged', 'x-optimus-gateway-signature': 'forged' });
  });
  for (const descriptor of descriptors) await request('services', 'POST', descriptor);
  for (const [appId, includeContent] of [[key, true], [consumer.key, false]]) {
    const selections = {};
    for (const target of ['browser', 'node']) {
      const bindings = {};
      for (const [name, producer, expose, contract] of [
        ['shell', 'shell', './runtime'], ['http', 'shell', './http', 'platform.http'],
        ...(target === 'browser' ? [['storage', 'shell', './storage', 'platform.storage']] : []),
        ['auth', 'auth', './sdk', 'auth.client'],
        ...(includeContent ? [['site', 'content', './site', 'site.config'], ['i18n', 'content', './sdk', 'i18n.messages']] : []),
        ['records', 'records', './sdk', capability],
      ]) {
        const moduleKey = appId + '-' + name + '-' + target;
        await request('federation/modules', 'POST', { key: moduleKey, name: moduleKey, target, enabled: true, expose, entry: target === 'browser' ? portalOrigin + '/' + scope + '/mf/' + producer + '/mf-manifest.json' : 'http://journal:8186' + privateNode + producer + '/mf-manifest.json' });
        if (contract) bindings[contract] = moduleKey;
        moduleKeys[appId + ':' + name + ':' + target] = moduleKey;
      }
      selections[target] = { shell: appId + '-shell-' + target, bindings };
    }
    await request('federation/applications/' + appId, 'PUT', { appId, name: appId, ownerServiceKey: appId, enabled: true, expectedRevision: 0, ...selections });
  }
  await check('registered external services fetch their declarations and install their own model with no Core business routes', async () => {
    await eventually(async () => {
      const rows = await request('services/manifests');
      for (const id of [key, key + '-admin']) {
        const row = rows.find(row => row.key === id); assert(row?.hasManifest);
        if (row.pending) await request('services/' + id + '/manifest/approve', 'POST', {expectedServiceId:row.id,expectedRevision:row.configurationRevision,expectedFingerprint:row.pendingFingerprint});
      }
      const services = await request('services');
      assert.equal(services.find(row => row.key === key).installStatus, 'installed');
      const publicPage = await fetch(portalOrigin + '/' + scope); assert.equal(publicPage.status, 200);
    });
    for(const path of ['/'+scope+privateNode+'records/mf-manifest.json','/api/'+scope+privateNode+'records/mf-manifest.json'])
      assert.equal((await fetch(portalOrigin+path)).status,404,'Registered Gateway entries must not serve private Node artifacts');
    const bootstrap=await fetch(portalOrigin+'/api/public/shell/'+consumer.key+'/bootstrap').then(response=>response.json());
    assert.equal(bootstrap.code,200);assert(!JSON.stringify(bootstrap.data).includes(privateNode));
    assert.equal((await fetch(portalOrigin+'/'+scope+'/.well-known/optimus-install',{method:'POST'})).status,403,'Gateway must not turn the private installer into a public operation');
  });
  await request('i18n/entries', 'POST', { namespace: scope, key: 'heading', translations: { 'zh-CN': '外部应用词条', 'en-US': 'External managed publication' } });
  await page.goto(origin + '/embed/' + key + '-admin');
  const frame = page.frameLocator('iframe');
  await frame.locator('#status').getByText('Connected', { exact: true }).waitFor();
  const session = await request('embed/' + key + '-admin/session', 'POST', {}); values.push(session.token);
  const adminPath = origin + '/admin/' + scope + '-admin/api/notes';
  const auth = { Authorization: 'Bearer ' + session.token, Origin: origin };
  const api = clientContext.request;
  let published, personal;
  const revokedAdminDelegations = [];
  await check('external controlled management creates drafts, preserves failed input, publishes escaped content and supports update and deletion', async () => {
    await frame.locator('#title').fill('Independent publication');
    await frame.locator('#body').fill('Owned data <script>window.leaked=true</script>');
    await page.route('**/admin/' + scope + '-admin/api/notes', route => route.request().method() === 'POST' ? route.abort() : route.continue(), { times: 1 });
    await frame.getByRole('button', { name: 'Save note', exact: true }).click();
    await frame.getByRole('alert').getByText('Operation failed. Try again.', { exact: true }).waitFor();
    assert.equal(await frame.locator('#title').inputValue(), 'Independent publication');
    await frame.getByRole('button', { name: 'Save note', exact: true }).click();
    await frame.getByRole('heading', { name: 'Independent publication', exact: true }).waitFor();
    let response = await fetch(portalOrigin + '/' + scope); assert(!(await response.text()).includes('Independent publication'));
    await frame.getByRole('button', { name: 'Edit', exact: true }).click();
    await frame.locator('#published').check(); await frame.getByRole('button', { name: 'Save note', exact: true }).click();
    await eventually(async () => { response = await fetch(portalOrigin + '/' + scope); const html = await response.text(); assert(html.includes('Independent publication')); assert(html.includes('&lt;script&gt;')); assert(html.includes('External managed publication')); assert(!html.includes('<script>window.leaked')); });
    published = (await (await page.request.get(adminPath, { headers: auth })).json()).items[0];
    const extra = await page.request.post(adminPath, { headers: auth, data: { title: 'Delete only this draft', body: '', published: false } }); assert.equal(extra.status(), 201);
    const id = (await extra.json()).item.id;
    assert.equal((await page.request.delete(adminPath + '/' + id, { headers: auth })).status(), 200);
    assert.equal((await (await page.request.get(adminPath, { headers: auth })).json()).items.length, 1);
    await page.screenshot({ path: join(artifacts, 'external-admin-publication.png'), fullPage: true });
  });
  await check('an actual read-only operator can enter the external management page but cannot write its data', async () => {
    const role = await request('roles', 'POST', { name: 'External reader' });
    await request('roles/' + role.id + '/perms', 'PUT', { menuCodes: [key + ':records:read'] });
    const user = await request('users', 'POST', { account: 'external_readonly', password, fullName: 'Read only operator' });
    await request('users/' + user.id, 'PUT', { roleIds: [String(role.id)] });
    const readonly = await browser.newContext({ ignoreHTTPSErrors: true });
    try {
      const response = await readonly.request.post(origin + '/api/session', { headers: { Origin: origin }, data: { account: 'external_readonly', password } }); assert.equal(response.status(), 200);
      const tokenResponse = await readonly.request.post(origin + '/api/embed/' + key + '-admin/session', { headers: { Origin: origin }, data: {} }); assert.equal(tokenResponse.status(), 200);
      const delegated = (await tokenResponse.json()).token; values.push(delegated);
      const headers = { Authorization: 'Bearer ' + delegated, Origin: origin };
      assert.equal((await readonly.request.get(adminPath, { headers })).status(), 200);
      assert.equal((await readonly.request.put(adminPath + '/' + published.id, { headers, data: { title: 'Denied', body: '', published: true } })).status(), 403);
      const tab = await readonly.newPage(); await tab.goto(origin + '/embed/' + key + '-admin');
      await tab.frameLocator('iframe').getByRole('heading', { name: 'Independent publication', exact: true }).waitFor();
      assert.equal(await tab.frameLocator('iframe').locator('#title').isDisabled(), true);
      await check('T17 administrator renewal retains its parent sid and logout rejects the existing embedded delegation', async () => {
        const parent = decodeURIComponent((await readonly.cookies()).find(cookie => cookie.name === 'mosaic_admin_session').value);
        values.push(parent);
        const claims = token => JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString());
        assert.equal(claims(delegated).parentSid, claims(parent).sid);
        const refresh = await readonly.request.post(origin + '/api/session/refresh', { headers: { Origin: origin }, data: {} }); assert.equal(refresh.status(), 200);
        const renewedParent = decodeURIComponent((await readonly.cookies()).find(cookie => cookie.name === 'mosaic_admin_session').value); values.push(renewedParent);
        assert.equal(claims(renewedParent).sid, claims(parent).sid);
        const childResponse = await readonly.request.post(origin + '/api/embed/' + key + '-admin/session', { headers: { Origin: origin }, data: {} }); assert.equal(childResponse.status(), 200);
        const child = (await childResponse.json()).token; values.push(child);
        assert.equal((await readonly.request.get(adminPath, { headers: { Authorization: 'Bearer ' + child, Origin: origin } })).status(), 200);
        const logout = await readonly.request.delete(origin + '/api/session', { headers: { Origin: origin } }); assert.equal(logout.status(), 200); assert.equal((await logout.json()).revocation, 'confirmed');
        for (const token of [delegated, child]) {
          assert.equal((await readonly.request.get(adminPath, { headers: { Authorization: 'Bearer ' + token, Origin: origin } })).status(), 403);
          revokedAdminDelegations.push(token);
        }
        assert.equal((await readonly.request.post(origin + '/api/embed/' + key + '-admin/session', { headers: { Origin: origin, Cookie: 'mosaic_admin_session=' + parent }, data: {} })).status(), 401);
      });
    } finally { await readonly.close(); }
  });
  await check('external browser MF performs real private CRUD; a second identity cannot read, modify or delete another user records', async () => {
    const signup = await second.request.post(portalOrigin + '/api/auth/realms/default-client/connections/' + connection.connectionKey + '/register', { headers: { Origin: portalOrigin }, data: { username: 'external_second', password } }); assert.equal((await signup.json()).code, 200);
    const tab = await clientContext.newPage();
    try {
      await tab.goto(portalOrigin + '/' + scope + '/mine');
      await tab.getByRole('status').filter({ hasText: 'Session verified' }).waitFor();
      await tab.getByLabel('Title', { exact: true }).fill('External private record'); await tab.getByLabel('Body', { exact: true }).fill('Original private body');
      await tab.getByRole('button', { name: 'Save note', exact: true }).click();
      await tab.getByRole('heading', { name: 'External private record', exact: true }).waitFor();
      personal = (await (await api.get(portalOrigin + '/api/' + scope + '/mine')).json()).items[0];
      const idPath = portalOrigin + '/api/' + scope + '/mine/' + personal.id;
      assert.equal((await api.put(idPath, { headers: { Origin: portalOrigin }, data: { title: personal.title, body: 'Persisted updated private body' } })).status(), 200);
      personal.body = 'Persisted updated private body';
      for (const method of ['GET', 'PUT', 'DELETE']) assert.equal((await second.request.fetch(idPath, { method, headers: { Origin: portalOrigin }, ...(method === 'PUT' ? { data: { title: 'Denied', body: '' } } : {}) })).status(), 404);
      assert.equal((await second.request.get(portalOrigin + '/api/' + scope + '/mine?userId=forged-owner')).status(), 400);
      const disposable = await api.post(portalOrigin + '/api/' + scope + '/mine', { headers: { Origin: portalOrigin }, data: { title: 'Remove private record', body: '' } }); assert.equal(disposable.status(), 201);
      const extraId = (await disposable.json()).item.id;
      assert.equal((await api.delete(portalOrigin + '/api/' + scope + '/mine/' + extraId, { headers: { Origin: portalOrigin } })).status(), 200);
      assert(!(await fetch(portalOrigin + '/api/' + scope + '/notes').then(r => r.text())).includes(personal.title));
    } finally { await tab.close(); }
  });
  const readerUrl = portalOrigin + '/' + consumer.scope;
  async function verifyConsumer(suffix = '') {
    const title = personal.title + suffix;
    const document=await api.get(readerUrl),html = await document.text();
    assert(html.includes('Server SDK snapshot')); assert(html.includes(title)); assert(html.includes(personal.body));
    const scriptPolicy=document.headers()['content-security-policy']?.split(';').find(part=>part.trim().startsWith('script-src '));
    assert(scriptPolicy?.includes("'nonce-")&&scriptPolicy.includes("'strict-dynamic'"));
    assert(!scriptPolicy.includes("'unsafe-inline'"));assert(/<script[^>]*nonce="[^"]+"/.test(html));
    const tab = await clientContext.newPage();
    const runtimeErrors=[];tab.on('pageerror',error=>runtimeErrors.push(error.message));
    const network=[];
    const publicPath=url=>{const parsed=new URL(url);return parsed.origin+parsed.pathname;};
    tab.on('response',response=>network.push({path:publicPath(response.url()),status:response.status()}));
    tab.on('requestfailed',request=>network.push({path:publicPath(request.url()),error:request.failure()?.errorText}));
    try {
      const loaded = tab.waitForResponse(r => r.url().includes('/mf/records/remoteEntry.js') && r.ok());
      await tab.goto(readerUrl); await loaded;
      await tab.getByRole('region', { name: 'Browser SDK consumer' }).getByRole('heading', { name: title, exact: true }).waitFor();
      await tab.getByRole('button', { name: 'Refresh records', exact: true }).click();
      await tab.waitForFunction(()=>!Array.from(document.querySelectorAll('button')).find(button=>button.textContent==='Refresh records')?.disabled);
      assert.deepEqual(runtimeErrors,[],'The independent React/MF consumer must render without browser runtime errors');
      await tab.screenshot({ path: join(artifacts, suffix ? 'external-next-mf-v2.png' : 'external-next-mf-consumer.png'), fullPage: true });
    } finally {
      const diagnostics={runtimeErrors,network,text:await tab.locator('main').innerText({timeout:1000}).catch(()=>'' )};
      const serialized=values.reduce((result,value)=>result.replaceAll(value,'[REDACTED]'),JSON.stringify(diagnostics,null,2));
      writeFileSync(join(artifacts,'external-consumer-diagnostics.json'),serialized);
      await tab.screenshot({path:join(artifacts,'external-consumer-last-state.png'),fullPage:true}).catch(()=>{});
      await tab.close();
    }
  }
  await check('the second independent Next container executes the installed business SDK via selected Node MF and browser MF', () => verifyConsumer());
  await check('concurrent SSR requests keep actual users isolated and anonymous clients receive no private snapshot', async () => {
    await Promise.all(Array.from({ length: 12 }, async (_, i) => {
      const html = await (await (i % 2 ? api : second.request).get(readerUrl)).text();
      assert(html.includes('Server SDK snapshot'));
      assert.equal(html.includes(personal.title), Boolean(i % 2));
      assert.equal(html.includes(personal.body), Boolean(i % 2));
    }));
    const other = await (await second.request.get(readerUrl)).text(); assert(!other.includes(personal.title)); assert(!other.includes(personal.body));
    const anonymous = await (await fetch(readerUrl)).text(); assert(!anonymous.includes(personal.title)); assert(anonymous.includes('A user session is required.'));
    for (const path of ['/' + scope + privateNode + 'records/mf-manifest.json', '/api/' + scope + privateNode + 'records/mf-manifest.json']) assert.notEqual((await fetch(portalOrigin + path)).status, 200);
  });
  async function updateModule(target, patch) {
    const id = moduleKeys[consumer.key + ':records:' + target], row = await request('federation/modules/' + id);
    const { rowRevision, ...module } = row;
    await request('federation/modules/' + id, 'PUT', { ...module, ...patch, expectedRevision: rowRevision });
    return module;
  }
  await check('missing Node manifest and missing browser export fail explicitly and recover after repairing the selected mapping', async () => {
    const originalNode = await updateModule('node', { entry: 'http://journal:8186' + privateNode + 'missing/mf-manifest.json' });
    await restartConsumer();
    await eventually(async () => assert((await (await api.get(readerUrl)).text()).includes('Capability unavailable')));
    await updateModule('node', originalNode); await restartConsumer();
    await eventually(()=>verifyConsumer(),3);
    const originalBrowser = await updateModule('browser', { expose: './missing-sdk' });
    await restartConsumer();
    const tab = await clientContext.newPage();
    try { const response=await tab.goto(readerUrl);assert.equal(response.status(),200,'Wait for the restarted Next host before checking the missing export');await tab.getByRole('alert').getByText('Capability or session unavailable. Reload after restoring the service or signing in.', { exact: true }).waitFor(); }
    finally {
      writeFileSync(join(artifacts,'external-missing-export-state.json'),JSON.stringify({text:await tab.locator('main').innerText({timeout:1000}).catch(()=>''),browserExpose:(await fetch(portalOrigin+'/api/public/shell/'+consumer.key+'/bootstrap').then(response=>response.json())).data?.modules?.[moduleKeys[consumer.key+':records:browser']]?.expose},null,2));
      await tab.screenshot({path:join(artifacts,'external-missing-export-state.png'),fullPage:true}).catch(()=>{});await tab.close();
    }
    await updateModule('browser', originalBrowser); await restartConsumer();
    await eventually(() => verifyConsumer(),3);
  });
  await check('retained business volume survives an independently built application update and explicit MF mapping replacement', async () => {
    const overlay = JSON.parse(readFileSync(overrides, 'utf8'));
    overlay.services.journal.image = external.images['journal-v2'].image; writeFileSync(overrides, JSON.stringify(overlay));
    await compose(['up', '-d', '--no-build', '--force-recreate', '--wait', '--wait-timeout', '180', 'journal']);
    const app = await request('federation/applications/' + consumer.key);
    for (const target of ['browser', 'node']) {
      const id = consumer.key + '-records2-' + target;
      await request('federation/modules', 'POST', { key: id, name: id, target, enabled: true, expose: './sdk', entry: target === 'browser' ? portalOrigin + '/' + scope + '/mf/records/mf-manifest.json?release=2' : 'http://journal:8186' + privateNode + 'records/mf-manifest.json?release=2' });
      app[target].bindings[capability] = id;
    }
    const { rowRevision, ...selection } = app;
    await request('federation/applications/' + consumer.key, 'PUT', { ...selection, expectedRevision: rowRevision });
    await restartConsumer(); await verifyConsumer(' [MF v2]');
    const saved = (await (await api.get(portalOrigin + '/api/' + scope + '/mine/' + personal.id)).json()).item;
    assert.equal(saved.title, personal.title); assert.equal(saved.body, personal.body);
  });
  const verifyPersistent = async () => {
    for (const token of revokedAdminDelegations) assert.equal((await page.request.get(adminPath, { headers: { Authorization: 'Bearer ' + token, Origin: origin } })).status(), 403);
    const saved = (await (await api.get(portalOrigin + '/api/' + scope + '/mine/' + personal.id)).json()).item;
    assert.equal(saved.body, personal.body);
    assert((await fetch(portalOrigin + '/' + scope).then(r => r.text())).includes(published.title));
    await verifyConsumer(' [MF v2]');
  };
  await check('stopping or disabling the external business closes its old entries without taking down the main site', async () => {
    await compose(['stop', 'journal']);
    assert.equal((await fetch(portalOrigin + '/' + scope)).status, 502);
    assert.equal((await fetch(portalOrigin + '/en-US')).status, 200);
    await compose(['up', '-d', '--no-build', '--wait', '--wait-timeout', '180', 'journal']);
    const entry = (await request('services')).find(row => row.key === key);
    const renewed = await request('embed/' + key + '-admin/session', 'POST', {}); values.push(renewed.token); auth.Authorization = 'Bearer ' + renewed.token;
    const disabled = await request('services/' + key, 'PUT', { ...entry, enabled: false, expectedServiceId:entry.id,expectedRevision:entry.configurationRevision });
    for (const path of ['/' + scope, '/api/' + scope + '/mine', '/' + scope + '/mf/records/remoteEntry.js']) assert.equal((await api.get(portalOrigin + path)).status(), 404);
    assert.equal((await page.request.get(adminPath, { headers: auth })).status(), 403);
    assert.equal((await fetch(portalOrigin + '/en-US')).status, 200);
    await request('services/' + key, 'PUT', { ...entry, enabled: true,expectedServiceId:disabled.id,expectedRevision:disabled.configurationRevision });
    await verifyPersistent();
  });
  return { verifyPersistent, evidence: { sourceCommit: external.sourceCommit, sourceDirty: external.sourceDirty, images: external.images, toolchain: external.toolchain, hashes: external.hashes, kitPackages: external.kitPackages } };
}

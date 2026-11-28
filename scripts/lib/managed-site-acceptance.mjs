import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';

const label = (english, chinese = english) => ({ 'en-US': english, 'zh-CN': chinese });
const field = (key, type, name, options = {}) => ({ key, type, label: label(name), public: true, ...options });
const definition = (modelKey, kind, name, fields) => ({
    modelKey, kind, label: label(name), fields, listColumns: ['name'],
    menu: { group: 'events', groupLabel: label('Events') },
});
const settings = definition('activity-settings', 'singleton', 'Activity settings', [
    field('name', 'text', 'Name', { localized: true, required: true }),
    field('registrationOpen', 'boolean', 'Registration open'),
]);
const speakers = definition('speakers', 'multiple', 'Speakers', [
    field('name', 'text', 'Name', { localized: true, required: true }),
    field('bio', 'textarea', 'Bio', { localized: true }),
    field('track', 'select', 'Track', { filterable: true, options: [
        { key: 'a', label: label('Frontend', '前端') }, { key: 'b', label: label('Backend', '后端') },
    ] }),
    field('internalNote', 'textarea', 'Internal note', { public: false }),
]);
const management = '/manage/content/site';
const publicSite = '/public/content/site';

async function setupUser(api, token, account, password, permissions) {
    const role = await api('/role', { method: 'POST', token, body: { name: account } });
    if (permissions.length) await api('/role/' + role.id + '/perms', { method: 'PUT', token, body: { menuCodes: permissions } });
    const user = await api('/register', { method: 'POST', token, body: { account, password } });
    await api('/user', { method: 'PUT', token, body: { id: String(user.id), roleIds: [String(role.id)] } });
    const result = await api('/login', { method: 'POST', body: { account, password } });
    return { account, password, roleId: String(role.id), token: result.accessToken };
}

export async function verifyManagedSite({ api, token, password, admin, portal, browser, withProductionNodeShell }) {
    const modelPath = key => management + '/models/' + key;
    const site = await api('/site', { token });
    assert.ok(!site.config.enabledLanguages.includes('ja-JP'));
    const developer = await setupUser(api, token, 'site-model-developer', password, ['platform:content-model:define']);
    const operator = await setupUser(api, token, 'site-model-operator', password, []);
    const before = await fetch(portal + '/api/public/mf/registry').then(response => response.json());
    assert.ok(before.data.capabilities['content.entries'], 'The active official Browser release includes content.entries');
    assert.deepEqual(await api(management + '/models', { token }), []);
    assert.equal((await fetch(portal + '/events')).status, 404, 'The shipped site has no event demo');
    await withProductionNodeShell(async shell => {
        const content = await shell.getSdk('content.entries');
        assert.equal(await content.getSingleton({ model: 'activity-settings' }), null);
        assert.equal(await content.list({ model: 'speakers' }), null);
    });

    const signIn = async credentials => {
        const response = await fetch(admin + '/api/session', { method: 'POST', headers: { Origin: admin, 'Content-Type': 'application/json' },
            body: JSON.stringify({ account: credentials.account, password: credentials.password }), signal: AbortSignal.timeout(10000) });
        assert.equal(response.status, 200, 'Admin sign-in');
        return response.headers.get('set-cookie').split(';')[0];
    };
    const cookie = await signIn(developer);
    for (const model of [settings, speakers]) {
        const candidate = await fetch(admin + '/api/content-models/site/models', {
            method: 'POST', headers: { Cookie: cookie, Origin: admin, 'Content-Type': 'application/json' }, body: JSON.stringify(model),
            signal: AbortSignal.timeout(10000),
        });
        assert.equal(candidate.status, 200, 'Developer submits a model using Admin');
        const created = await candidate.json();
        assert.equal(created.status, 'candidate');
        await api(modelPath(model.modelKey) + '/activate', { method: 'POST', token: developer.token, status: 403,
            body: { expectedCandidateRevision: created.candidateRevision } });
        await api(modelPath(model.modelKey) + '/activate', { method: 'POST', token, body: { expectedCandidateRevision: created.candidateRevision } });
        await api(modelPath(model.modelKey) + '/access', { method: 'PUT', token, body: { isPublic: true, accessMode: 'explicit' } });
        await api(modelPath(model.modelKey) + '/records', { token: operator.token, status: 403 });
        await api(management + '/grants', { method: 'PUT', token, body: { modelKey: model.modelKey,
            subjectType: 'role', subjectId: operator.roleId, actions: ['read', 'write'] } });
    }
    assert.deepEqual((await api('/manage/content/scopes', { token })).map(item => item.scope.kind), ['site']);
    assert.deepEqual(await api('/public/content/app/events/speakers/records'), { status: 'missing' });
    await api(management + '/models', { method: 'POST', token: developer.token, body: settings, status: 409 });
    const activity = modelPath(settings.modelKey);
    const speaker = modelPath(speakers.modelKey);
    const revision = async path => (await api(path, { token })).definitionRevision;
    const settingsRevision = await revision(activity), speakersRevision = await revision(speaker);
    const createSettings = { expectedDefinitionRevision: settingsRevision, values: { shared: { registrationOpen: true },
        localized: { 'en-US': { name: 'Event introduction' }, 'zh-CN': { name: '活动介绍' } } } };
    const saved = await api(activity + '/records/_singleton', { method: 'PUT', token: operator.token, body: createSettings });
    await api(activity + '/records/_singleton', { method: 'PUT', token: operator.token, body: createSettings, status: 409 });
    await api(activity + '/records/_singleton', { method: 'PUT', token: operator.token, status: 400,
        body: { expectedDefinitionRevision: settingsRevision, expectedRevision: saved.record.revision, values: { shared: { unknown: true } } } });
    for (const [key, track] of [['s-001', 'a'], ['s-002', 'b'], ['s-003', 'b'], ['s-004', 'b']]) {
        const record = await api(speaker + '/records', { method: 'POST', token: operator.token, body: {
            recordKey: key, expectedDefinitionRevision: speakersRevision,
            values: { shared: { track, internalNote: 'secret-test-note' }, localized: { 'en-US': { name: 'Speaker ' + key, bio: 'Profile' } } },
        } });
        if (key !== 's-004') await api(speaker + '/records/' + key + '/visibility', { method: 'PATCH', token: operator.token,
            body: { visible: true, expectedRevision: record.record.revision } });
    }
    const oldPolicy = await api('/site', { token });
    await api('/site', { method: 'PUT', token, body: {
        config: { ...oldPolicy.config, enabledLanguages: [...oldPolicy.config.enabledLanguages, 'ja-JP'] },
        expectedPolicyRevision: oldPolicy.policyRevision, expectedPresentationRevision: oldPolicy.presentationRevision,
    } });
    await api(speaker + '/records/s-002', { method: 'PUT', token: operator.token, body: {
        expectedDefinitionRevision: speakersRevision, expectedRevision: 2, values: { localized: { 'ja-JP': { name: '日本語の講師' } } },
    } });
    const publicRecords = publicSite + '/speakers/records';
    await api(publicRecords, { method: 'POST', status: 404, body: { values: {} } });
    const query = '?locale=ja-JP&track=b&limit=1';
    const first = await api(publicRecords + query);
    assert.equal(first.items[0].data.name, '日本語の講師');
    assert.deepEqual(first.items[0].fieldLocales, { name: 'ja-JP', bio: 'en-US' });
    assert.ok(!Object.hasOwn(first.items[0].data, 'internalNote'));
    assert.ok(first.nextCursor);
    const second = await api(publicRecords + query + '&cursor=' + encodeURIComponent(first.nextCursor));
    assert.deepEqual(second.items.map(row => row.recordKey), ['s-003']);
    assert.equal(second.nextCursor, null, 'Hidden record is skipped before pagination');
    await api(speaker + '/records', { method: 'POST', token: operator.token, status: 409,
        body: { recordKey: 's-001', expectedDefinitionRevision: speakersRevision, values: { localized: { 'en-US': { name: 'Duplicate' } } } } });
    await api(speaker + '/records/s-004', { method: 'DELETE', token: operator.token, body: { expectedRevision: 1 } });
    assert.equal((await api(speaker + '/records/s-004', { token: operator.token })).record.archived, true);
    assert.deepEqual(await api(publicRecords + '/s-004'), { status: 'missing' });
    await api(publicRecords + '?internalNote=secret-test-note', { status: 400 });
    if (browser) {
        await verifyBrowserEdit({ admin, operator });
        const manager = await setupUser(api, token, 'site-model-manager', password, [
            'platform:content-model:activate', 'platform:content-model:grant',
        ]);
        const notesOperator = await setupUser(api, token, 'site-notes-operator', password, []);
        const reader = await setupUser(api, token, 'site-review-reader', password, ['platform:i18n:read']);
        const outsider = await setupUser(api, token, 'site-review-none', password, []);
        await api(management + '/grants', { method: 'PUT', token, body: {
            modelKey: 'speakers', subjectType: 'role', subjectId: reader.roleId, actions: ['read'],
        } });
        const { verifyProductionContentRoles } = await import('../../packages/core/scripts/lib/managed-content-browser-cases.mjs');
        await verifyProductionContentRoles({ adminOrigin: admin, siteOrigin: portal, manager, password, developer, operator, notesOperator,
            reader, outsider,
            channel: process.env.MOSAIC_EDGE_CHANNEL ? 'msedge' : undefined });
        await api(modelPath('browser-notes') + '/records', { token: operator.token, status: 403 });
        await api(speaker + '/records', { token: notesOperator.token, status: 403 });
    }
    const verifyNode = () => withProductionNodeShell(async (shell, expectedName) => {
        const content = await shell.getSdk('content.entries');
        const settings = await content.getSingleton({ model: 'activity-settings', locale: 'en-US' });
        const speakers = await content.list({ model: 'speakers', locale: 'ja-JP', filter: { track: 'b' } });
        assert.equal(settings.data.name, expectedName);
        assert.deepEqual(speakers.items.map(item => item.recordKey), ['s-002', 's-003']);
        assert.equal(speakers.items[0].data.name, '日本語の講師');
        assert.ok(!Object.hasOwn(speakers.items[0].data, 'internalNote'));
    }, browser ? 'Operator updated event' : 'Event introduction');
    await verifyNode();
    const after = await fetch(portal + '/api/public/mf/registry').then(response => response.json());
    assert.equal(after.data.capabilities['content.entries'].version, before.data.capabilities['content.entries'].version);
    await api(speaker + '/deactivate', { method: 'POST', token });
    assert.deepEqual(await api(publicRecords), { status: 'missing' });
    await api(speaker + '/activate', { method: 'POST', token, body: { expectedCandidateRevision: 1 } });
    console.log('PASS PostgreSQL managed site — definition, distinct permissions, localized writes, shared fields, filtered pagination, and official Node SDK');
    return async () => {
        await verifyNode();
        assert.equal((await fetch(portal + '/events')).status, 404);
        console.log('PASS site model values through official Node SDK after volume-preserving recreation');
    };
}

async function verifyBrowserEdit({ admin, operator }) {
    const { chromium } = await import('playwright');
    const { expect } = await import('playwright/test');
    const browser = await chromium.launch(process.env.MOSAIC_EDGE_CHANNEL ? { channel: 'msedge' } : {});
    try {
        const editor = await browser.newPage({ locale: 'en-US' });
        await editor.context().addCookies([{ name: 'mosaic_admin_locale', url: admin, value: 'en-US' }]);
        await editor.goto(admin + '/login');
        await editor.locator('input[name="account"]').fill(operator.account);
        await editor.locator('input[name="password"]').fill(operator.password);
        await editor.getByRole('button', { name: /^(登录|Sign in)$/ }).click();
        await editor.waitForURL(admin + '/');
        await editor.goto(admin + '/content-models/records/site/activity-settings');
        const { chooseLanguage } = await import('../../packages/core/scripts/lib/managed-content-browser-cases.mjs');
        await chooseLanguage(editor, 'Content language', 'en-US');
        const name = editor.getByRole('textbox', { name: 'Name', exact: true });
        await expect(name).toHaveValue('Event introduction');
        await name.fill('Operator updated event');
        const saved = editor.waitForResponse(response => response.request().method() === 'PUT' &&
            new URL(response.url()).pathname === '/api/content-models/site/models/activity-settings/records/_singleton');
        await editor.getByRole('button', { name: /^(保存|Save)$/ }).click();
        assert.equal((await saved).status(), 200);
        console.log('PASS Edge Admin operator edits a custom singleton');
    } finally {
        await browser.close();
    }
}

export async function verifyManagedSiteRaces({ api, token, createContentClient }) {
    const path = management + '/models/activity-settings';
    const record = path + '/records/_singleton';
    const call = (suffix, method, body, status) => api(path + suffix, { token, method, body, status });
    const created = await api(management + '/models', { method: 'POST', token, body: settings });
    let model = await call('/activate', 'POST', { expectedCandidateRevision: created.candidateRevision });
    let saved = await call('/records/_singleton', 'PUT', { expectedDefinitionRevision: model.definitionRevision,
        values: { localized: { 'en-US': { name: 'Baseline' } } } });
    const change = name => ({ expectedDefinitionRevision: model.definitionRevision, expectedRevision: saved.record.revision,
        values: { localized: { 'en-US': { name } } } });
    const race = await Promise.all(['One', 'Two'].map(name =>
        api(record, { method: 'PUT', token, body: change(name) }).then(() => 200, error => {
            if (/409/.test(error.message)) return 409;
            throw error;
        }),
    ));
    assert.deepEqual(race.sort(), [200, 409]);
    saved = await api(record, { token });

    for (const [operation, actionFirst] of [['deactivate', true], ['deactivate', false], ['activate', true], ['activate', false]]) {
        const candidate = await call('/candidate', 'PUT', { expectedCandidateRevision: model.candidateRevision,
            definition: { ...settings, fields: [...settings.fields, field('note', 'text', 'Note')] } });
        const activate = () => call('/activate', 'POST', { expectedCandidateRevision: candidate.candidateRevision });
        const acceptedName = 'Saved before ' + operation;
        const actions = [
            { sql: 'update managed_models set %', run: () => operation === 'activate' ? activate() : call('/deactivate', 'POST') },
            { sql: 'update managed_records set %', run: () => call('/records/_singleton', 'PUT', change(actionFirst ? 'Rejected' : acceptedName), actionFirst ? 409 : 200) },
        ];
        if (!actionFirst) actions.reverse();
        const barrier = createContentClient();
        const pending = [];
        await barrier.connect();
        try {
            await barrier.query('BEGIN');
            await barrier.query("SELECT id FROM managed_models WHERE owner_kind = 'site' AND model_key = 'activity-settings' FOR UPDATE");
            for (const action of actions) {
                const outcome = action.run();
                outcome.catch(() => {});
                pending.push(outcome);
                let waiting = false;
                for (let attempt = 0; attempt < 75; attempt++) {
                    await barrier.query('SELECT pg_stat_clear_snapshot()');
                    const { rowCount } = await barrier.query(
                        "SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock' AND query LIKE $1",
                        [action.sql],
                    );
                    if (rowCount) { waiting = true; break; }
                    await delay(50);
                }
                assert.ok(waiting, action.sql + ' must wait at the model row lock');
            }
        } finally {
            await barrier.query('ROLLBACK').finally(() => barrier.end());
        }
        await Promise.all(pending);
        model = operation === 'deactivate' ? await activate() : await api(path, { token });
        const result = await api(record, { token });
        assert.equal(result.record.revision, saved.record.revision + (actionFirst ? 0 : 1));
        if (actionFirst) {
            assert.notEqual(result.record.values.localized['en-US'].name, 'Rejected');
        } else {
            assert.equal(result.record.values.localized['en-US'].name, acceptedName);
        }
        saved = result;
    }
    console.log('PASS PostgreSQL managed content concurrency — same-baseline edits and both orders of save versus disable or definition activation');
}

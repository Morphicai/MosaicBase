import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const key = 'events.ai-workshop';
const root = '/manage/content/metadata/groups/shared/';
const publicGroups = '/public/content/metadata/groups/';
const command = (revision, fields) => ({ revision, commandId: randomUUID(), ...fields });
const publicField = (type, extra = {}) => ({ type, public: true, ...extra });
const reference = field => ({ kind: 'ref', scope: 'shared', group: key, field });
const label = text => ({ 'en-US': text });
const cardModel = 'workshop-cards';
const cardAdmin = '/manage/content/site/models/' + cardModel;
const cardPublic = '/public/content/site/' + cardModel + '/records';
const cardKey = 'ai-workshop';
const initialName = 'AI Workshop';
const nextName = 'Applied Intelligence Summit';

async function metadataBrowser({ admin, portal, account, password, article }) {
    const { chromium } = await import('playwright');
    const { expect } = await import('playwright/test');
    const browser = await chromium.launch(process.env.MOSAIC_EDGE_CHANNEL ? { channel: 'msedge' } : {});
    try {
        const page = await browser.newPage({ locale: 'en-US', viewport: { width: 1440, height: 1080 } });
        await page.context().addCookies([{ name: 'mosaic_admin_locale', url: admin, value: 'en-US' }]);
        await page.goto(admin + '/login');
        await page.locator('input[name="account"]').fill(account);
        await page.locator('input[name="password"]').fill(password);
        await page.getByRole('button', { name: /^(登录|Sign in)$/ }).click();
        await page.waitForURL(admin + '/');

        await page.goto(admin + '/content-models/metadata');
        await expect(page.getByRole('table')).toBeVisible();
        await expect(page.getByText('Bindings', { exact: true })).toHaveCount(0);
        await page.getByRole('link', { name: 'New metadata' }).click();
        await page.getByLabel('Key', { exact: true }).fill('events.browser-demo');
        await page.getByLabel('Name', { exact: true }).fill('Metadata browser fixture');
        await page.getByLabel('Enable public reads for this group').check();
        await page.getByRole('button', { name: 'Add field' }).click();
        await page.getByLabel('Field key').fill('capacity');
        await page.getByLabel('Field type').selectOption('number');
        await page.getByLabel('Public field').check();
        await page.getByRole('button', { name: 'Add field' }).click();
        await page.getByLabel('Field key').last().fill('agenda');
        await page.getByLabel('Field type').last().selectOption('list');
        await page.getByLabel('Public field').last().check();
        await page.getByRole('button', { name: 'Create metadata' }).click();
        await page.waitForURL(admin + '/content-models/metadata/shared/events.browser-demo');
        await page.getByRole('spinbutton', { name: 'capacity', exact: true }).fill('0');
        await page.getByRole('button', { name: 'Add item' }).click();
        await page.getByRole('textbox', { name: 'Item 1', exact: true }).fill('Registration');
        await page.getByRole('button', { name: 'Save value draft' }).click();
        await expect(page.getByRole('status').filter({ hasText: 'Saved' })).toBeVisible();
        await page.getByRole('button', { name: 'Publish draft' }).click();
        await expect(page.getByRole('status').filter({ hasText: 'Published' })).toBeVisible();
        const published = await page.request.get(portal + '/api/public/content/metadata/groups/events.browser-demo');
        assert.equal(published.status(), 200);
        assert.deepEqual((await published.json()).data.data, { capacity: 0, agenda: ['Registration'] });

        await page.getByRole('link', { name: 'Back to metadata' }).click();
        await page.getByRole('link').filter({ hasText: 'AI workshop metadata' }).click();
        await page.waitForURL(admin + '/content-models/metadata/shared/' + key);
        await expect(page.getByRole('spinbutton', { name: /^capacity(?: \*)?$/ })).toHaveValue('75');
        await expect(page.getByRole('textbox', { name: 'title *', exact: true })).toHaveValue('Introduction');
        await expect(page.getByRole('button', { name: 'Add item' }).first()).toBeVisible();
        await expect(page.getByRole('button', { name: 'Choose media' }).first()).toBeVisible();
        await expect(page.getByRole('textbox', { name: /JSON/ })).toHaveCount(0);

        const fieldIn = path => page.locator(`[data-content-reference-path="${path}"]:visible`);
        async function openReferenceMenu(field) {
            await field.hover();
            await field.locator(':scope > .metadata-field-menu-trigger button').click();
            return page.getByRole('dialog', { name: 'Choose metadata' });
        }
        async function selectSource(picker, source, type, value) {
            await picker.getByRole('searchbox', { name: 'Find a metadata field' }).fill(source);
            await picker.getByRole('button', { name: key + ' · ' + source + ' · ' + type, exact: true }).click();
            await expect(picker.getByRole('status').getByText(value, { exact: true })).toBeVisible();
        }
        async function choose(path, source, type, value) {
            const field = fieldIn(path);
            const dialog = await openReferenceMenu(field);
            const whole = dialog.getByRole('button', { name: 'Use entire field', exact: true });
            if (await whole.count()) await whole.click();
            await selectSource(dialog, source, type, value);
            await dialog.getByRole('button', { name: 'Use this field', exact: true }).click();
            await expect(field.locator('[title="' + key + ' · ' + source + '"]').getByText(value, { exact: true })).toBeVisible();
        }
        async function action(path, method, click) {
            const [response] = await Promise.all([
                page.waitForResponse(response => new URL(response.url()).pathname === path && response.request().method() === method),
                click(),
            ]);
            assert.ok(response.ok(), `${method} ${path} → ${response.status()}`);
            return response.json();
        }
        const cardPath = `/content-models/records/site/${cardModel}?edit=${cardKey}`;
        await page.goto(admin + cardPath);
        await choose('capacity', 'capacity', 'number', '50');
        await action(`/api/content-models/site/models/${cardModel}/records/${cardKey}`, 'PUT',
            () => page.getByRole('button', { name: 'Save', exact: true }).click());
        await page.goto(admin + cardPath);
        await expect(fieldIn('capacity').locator('[title="' + key + ' · capacity"]').getByText('50', { exact: true })).toBeVisible();

        await page.goto(admin + '/site/home-copy?language=en-US');
        await choose('home.hero.ctaLabel', 'buttonTitle', 'text', 'Workshop registration');
        await action('/api/content/home-copy/home.hero.ctaLabel', 'PUT',
            () => fieldIn('home.hero.ctaLabel').locator('..').getByRole('button', { name: 'Save', exact: true }).click());

        const articlePath = '/api/articles/' + article.id;
        await page.goto(admin + '/articles/editor/' + article.id);
        await choose('title', 'name', 'text', initialName);
        const summary = fieldIn('summary');
        await summary.getByRole('textbox').fill('Before after');
        await summary.getByRole('textbox').evaluate(input => input.setSelectionRange(input.value.length, input.value.length));
        await page.keyboard.type('{{');
        const shortcuts = page.getByRole('combobox', { name: 'Find a metadata field' });
        await expect(shortcuts).toBeFocused();
        await shortcuts.press('Escape');
        await expect(summary.getByRole('textbox')).toHaveValue('Before after{{');
        await summary.getByRole('textbox').fill('Before after');
        await summary.getByRole('textbox').evaluate(input => input.setSelectionRange(7, 7));
        const summaryPicker = await openReferenceMenu(summary);
        await selectSource(summaryPicker, 'name', 'text', initialName);
        await summaryPicker.getByRole('button', { name: 'Insert at cursor' }).click();
        const summaryEditor = summary.getByRole('textbox');
        await expect(summaryEditor).toHaveText('Before ' + initialName + 'after');
        await summaryEditor.press(process.platform === 'darwin' ? 'Meta+ArrowRight' : 'End');
        await openReferenceMenu(summary);
        await selectSource(summaryPicker, 'capacity', 'number', '50');
        await summaryPicker.getByRole('button', { name: 'Insert at cursor' }).click();
        await expect(summaryEditor.locator('[data-mosaic-text-reference]')).toHaveCount(2);

        const body = fieldIn('content');
        const editor = body.locator('[contenteditable="true"]');
        await editor.locator('p').first().click();
        await editor.press('Home');
        const bodyPicker = await openReferenceMenu(body);
        await selectSource(bodyPicker, 'name', 'text', initialName);
        await bodyPicker.getByText('Drag to insert', { exact: true }).dragTo(editor.locator('p').first(), { targetPosition: { x: 2, y: 7 } });
        const inserted = editor.locator(`p [data-mosaic-metadata^="${key}:name"]`);
        await expect(inserted).toHaveCount(1);
        await expect(inserted).toHaveText(initialName);
        await expect(editor.locator('p').first().locator('[data-mosaic-metadata]')).toHaveCount(2);

        await page.getByRole('button', { name: 'Rendered preview', exact: true }).click();
        const articlePreview = page.getByRole('dialog', { name: 'Article preview' });
        await expect(articlePreview.getByRole('heading', { level: 1 })).toHaveText(initialName);
        await expect(articlePreview.getByText('Before ' + initialName + 'after50', { exact: true })).toBeVisible();
        await expect(articlePreview.locator('.rich-text-content > p').first()).toHaveText(initialName + 'Workshop seats: 50');
        await expect(articlePreview.locator('img')).toHaveCount(2);
        await expect(articlePreview.locator('[data-mosaic-metadata]')).toHaveCount(0);
        await page.keyboard.press('Escape');

        await editor.press('ControlOrMeta+z');
        await expect(inserted).toHaveCount(0);
        const summaryName = summaryEditor.locator('[data-mosaic-text-reference]').first();
        await summaryName.hover();
        await expect(summaryName.locator('.metadata-reference-actions')).toHaveCSS('opacity', '1');
        await summaryName.getByRole('button', { name: 'Change source', exact: true }).click();
        const replacement = page.getByRole('dialog', { name: 'Choose metadata' });
        await selectSource(replacement, 'buttonTitle', 'text', 'Workshop registration');
        await replacement.getByRole('button', { name: 'Use this field', exact: true }).click();
        await expect(summaryName).toHaveText('Workshop registration');
        await summaryName.hover();
        await summaryName.getByRole('button', { name: 'Remove reference', exact: true }).click();
        await expect(summaryEditor.locator('[data-mosaic-text-reference]')).toHaveCount(1);
        await summaryEditor.press('ControlOrMeta+z');
        await expect(summaryName).toHaveText('Workshop registration');
        await summaryEditor.press('ControlOrMeta+z');
        await expect(summaryName).toHaveText(initialName);
        await summaryEditor.press('ControlOrMeta+z');
        await summaryEditor.press('ControlOrMeta+z');
        await expect(summaryEditor).toHaveText('Before after');

        await expect(fieldIn('coverImages.0').locator('[title="' + key + ' · poster"]').getByText('event-a.png', { exact: true })).toBeVisible();
        await choose('coverImages', 'posters', 'list', 'event-a.png');
        await (await openReferenceMenu(fieldIn('coverImages'))).getByRole('button', { name: 'Undo reference change' }).click();
        await expect(fieldIn('coverImages.0').locator('[title="' + key + ' · poster"]').getByText('event-a.png', { exact: true })).toBeVisible();
        await choose('coverImages', 'posters', 'list', 'event-a.png');
        const edited = await action(articlePath, 'PUT', () => page.getByRole('button', { name: 'Save draft', exact: true }).click());
        await action(articlePath + '/publish', 'POST', () => page.getByRole('button', { name: 'Publish', exact: true }).click());

        const require = createRequire(new URL('../../packages/core/package.json', import.meta.url));
        const { build } = require('esbuild');
        const { outputFiles } = await build({
            stdin: { resolveDir: fileURLToPath(new URL('../../packages/site-kit/', import.meta.url)), contents: `
                import { createModuleLoader, readPublicBootstrap, startShell } from '@mosaic-base/shell/bootstrap';
                window.readMetadata = async () => {
                    const bootstrap = await readPublicBootstrap('mosaic-default-site');
                    const shell = await startShell({ bootstrap, loader: createModuleLoader({ target: 'browser' }), host: { apiBaseUrl: '/api' } });
                    try {
                        const sdk = await shell.getSdk('content.entries');
                        const raw = await sdk.getMetadata(${JSON.stringify(key)});
                        const seats = await sdk.getMetadata(${JSON.stringify(key)}, { field: 'capacityText', as: 'number' });
                        const card = await sdk.getRecord({ model: ${JSON.stringify(cardModel)}, recordKey: ${JSON.stringify(cardKey)}, locale: 'en-US' });
                        const url = new URL(raw.data.buttonUrl, window.location.origin);
                        url.searchParams.set('seats', String(seats.data.capacityText));
                        url.searchParams.set('campaign', raw.data.campaign);
                        return { raw: raw.data, card: card.data, seats: seats.data.capacityText, query: url.search };
                    } finally { await shell.dispose(); }
                }
            ` }, bundle: true, platform: 'browser', target: 'es2022', write: false,
        });
        const fixture = portal + '/__metadata_fixture';
        await page.route(fixture, route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><main></main>' }));
        await page.goto(fixture);
        await page.addScriptTag({ content: outputFiles[0].text });
        const { raw, card, seats, query } = await page.evaluate(() => window.readMetadata());
        assert.equal(raw.capacityText, '50');
        assert.equal(raw.open, false);
        assert.equal(seats, 50);
        assert.equal(card.capacity, 50);
        assert.equal(card.title, initialName);
        assert.equal(query, '?seats=50&campaign=A%26B');
        console.log('PASS browser metadata selection, search-safe draft values, inline insertion and undo, and cover-list editing');
        return edited.versionId;
    } finally {
        await browser.close();
    }
}

export async function verifyMetadata({ api, token, admin, portal, account, password, article, browser, withBlog, uploadImage, withProductionNodeShell, queueSitePolicyChanges, externalConsumer }) {
    const owner = (path, method = 'GET', body, status) => api(path, { token, method, body, status });
    const publish = (address, row) => owner(address + '/publish', 'POST', command(row.revision, { version: row.draftVersion }));
    const readPage = async path => {
        const response = await fetch(new URL(path, portal), { headers: { 'Accept-Language': 'en-US' }, signal: AbortSignal.timeout(15000) });
        assert.equal(response.status, 200, path);
        return response.text();
    };
    const upload = async name => {
        const body = new FormData();
        body.set('file', new Blob([uploadImage], { type: 'image/png' }), name);
        for (const [key, value] of Object.entries({ business: 'metadata', purpose: 'media', accessType: 'public', uploadId: randomUUID() })) body.set(key, value);
        return (await owner('/files/upload', 'POST', body))[0];
    };
    const [posterA, posterB] = await Promise.all([upload('event-a.png'), upload('event-b.png')]);
    const settings = { title: 'AI workshop metadata', public: true, fields: {
        name: publicField('text', { localized: true, required: true }),
        capacity: publicField('number', { required: true }),
        capacityText: publicField('text'),
        open: publicField('boolean'),
        buttonTitle: publicField('text'),
        buttonUrl: publicField('link'),
        poster: publicField('image'),
        posters: publicField('list', { items: { type: 'image' } }),
        campaign: publicField('text'),
        agenda: publicField('list', { items: { type: 'object', fields: { title: { type: 'text', required: true } } } }),
        state: publicField('enum', { options: ['open', 'closed'] }),
        formLabel: publicField('text'),
        internal: { type: 'text' },
    } };
    const address = root + key;
    const values = { shared: { capacity: 50, capacityText: '50', open: false, buttonTitle: 'Workshop registration',
        buttonUrl: '/events/ai-workshop/signup', campaign: 'A&B', poster: posterA.url, posters: [posterA.url], agenda: [{ title: 'Introduction' }],
        state: 'open', formLabel: 'Attendee name', internal: 'Private value' },
        localized: { 'en-US': { name: initialName }, 'zh-CN': { name: 'AI 工作坊' } } };
    const definition = command(0, { content: settings });
    const created = await owner(address + '/definition', 'PUT', definition);
    assert.equal((await owner(address + '/definition', 'PUT', definition)).revision, created.revision);
    const draft = await owner(address + '/values', 'PUT', command(created.revision, { content: values }));
    assert.deepEqual(await api(publicGroups + key), { status: 'missing' });
    let live = await publish(address, draft);
    await api('/public/content/metadata/bindings/' + key, { status: 404 });
    await owner('/manage/content/metadata/bindings', 'GET', undefined, 404);
    const role = await owner('/role', 'POST', { name: 'metadata-editor' });
    await owner('/role/' + role.id + '/perms', 'PUT', { menuCodes: ['platform:content:read', 'platform:content:write'] });
    const editor = await owner('/register', 'POST', { account: 'metadata-editor', password });
    await owner('/user', 'PUT', { id: String(editor.id), roleIds: [String(role.id)] });
    const editorLogin = await api('/login', { method: 'POST', body: { account: 'metadata-editor', password } });
    const edit = { token: editorLogin.accessToken };
    await api(address + '/definition', { ...edit, method: 'PUT', body: command(live.revision, { content: settings }), status: 403 });
    live = await api(address + '/values', { ...edit, method: 'PUT', body: command(live.revision, { content: values }) });
    await api(address + '/publish', { ...edit, method: 'POST', body: command(live.revision, { version: live.draftVersion }), status: 403 });

    for (const [path, value] of Object.entries({
        'home.hero.ctaLabel': browser ? values.shared.buttonTitle : reference('buttonTitle'),
        'home.hero.ctaHref': { kind: 'url', base: values.shared.buttonUrl, query: { seats: reference('capacity') } },
        'home.hero.image': reference('poster'),
    })) {
        const saved = await owner('/system/content/home-copy/' + path, 'PUT', { value });
        assert.deepEqual(saved.value, value);
    }
    const homepageRows = await owner('/system/content/home-copy');
    assert.deepEqual(homepageRows.find(row => row.key === 'home.hero.image').value, reference('poster'));

    const formReferences = {
        'translations.en-US.title': { kind: 'text', parts: ['Join ', reference('name')] },
        'fields.name.label': reference('formLabel'),
    };
    const form = await owner('/form', 'POST', { name: 'Workshop signup', slug: 'metadata-workshop-signup',
        schemaJson: { title: 'Join the workshop', fields: [{ key: 'name', label: 'Name', type: 'text', required: true }] },
        translations: { 'en-US': { title: 'Join the workshop' } }, metadataReferences: formReferences });
    const formList = await owner('/form/list');
    assert.deepEqual(formList.list.find(row => row.id === form.id)?.metadataReferences, formReferences);
    await owner('/form/' + form.id + '/publish', 'POST', { expectedRevision: form.revision });
    const formPage = await api('/public/form/metadata-workshop-signup?language=en-US');
    assert.equal(formPage.schemaVersion, 1);
    assert.equal(formPage.schema.title, 'Join ' + initialName);
    assert.equal(formPage.schema.fields[0].label, 'Attendee name');
    assert.equal(formPage.schema.fields[0].required, true);
    await api('/public/form/metadata-workshop-signup/entries', { method: 'POST', body: { schemaVersion: 1, language: 'en-US', data: { name: 'Test attendee' } } });

    const before = await owner('/article/' + article.id);
    const articleReferences = { ...(browser ? {} : { title: reference('name') }), 'coverImages.0': reference('poster') };
    const edited = await owner('/article/' + article.id, 'PUT', {
        commandId: randomUUID(), expectedRevision: before.editRevision, metadataReferences: articleReferences, content:
            '<p>Workshop seats: <span data-mosaic-metadata="' + key + ':capacity">capacity</span></p>' +
            '<img data-mosaic-metadata="' + key + ':poster" alt="Workshop poster">',
    });
    await owner('/article/' + article.id + '/publish', 'POST', { commandId: randomUUID(), expectedRevision: edited.editRevision, versionId: edited.versionId });

    let chinese;
    const chineseTitle = '报名：AI 工作坊';
    if (externalConsumer) {
        const publishedArticle = await api(`/public/articles/${article.id}?language=${article.language}`);
        chinese = publishedArticle.translations.find(row => row.language === 'zh-CN');
        assert.ok(chinese, 'Published Chinese article in the same translation group');
        const session = await fetch(admin + '/api/session', {
            method: 'POST', headers: { Origin: admin, 'Content-Type': 'application/json' },
            body: JSON.stringify({ account, password }), signal: AbortSignal.timeout(15000),
        });
        assert.equal(session.status, 200, 'External acceptance Admin login');
        const cookie = session.headers.getSetCookie().map(value => value.split(';')[0]).join('; ');
        assert.ok(cookie, 'Admin session cookie');
        const target = (await api('/public/articles/slug/' + encodeURIComponent(chinese.slug) + '?language=zh-CN')).id;
        const url = admin + '/api/articles/' + target;
        const headers = { Origin: admin, 'Content-Type': 'application/json', Cookie: cookie };
        const current = await fetch(url, { headers, signal: AbortSignal.timeout(15000) });
        assert.equal(current.status, 200);
        const saved = await fetch(url, {
            headers, method: 'PUT', signal: AbortSignal.timeout(15000),
            body: JSON.stringify({
                commandId: randomUUID(), expectedRevision: (await current.json()).editRevision,
                content: '<p>活动名额：<span data-mosaic-metadata="' + key + ':capacity">名额</span></p>',
                metadataReferences: { title: { kind: 'text', parts: ['报名：', reference('name')] } },
            }),
        });
        assert.equal(saved.status, 200, 'Save localized reference through Admin');
        const ack = await saved.json();
        const published = await fetch(url + '/publish', {
            headers, method: 'POST', signal: AbortSignal.timeout(15000),
            body: JSON.stringify({ commandId: randomUUID(), expectedRevision: ack.editRevision, versionId: ack.versionId }),
        });
        assert.ok(published.ok, 'Publish localized reference through Admin');
        await published.body?.cancel();
    }

    const createdCard = await owner('/manage/content/site/models', 'POST', {
        modelKey: cardModel, kind: 'multiple', label: label('Workshop cards'),
        fields: [
            { key: 'title', type: 'text', label: label('Title'), public: true, required: true },
            { key: 'capacity', type: 'number', label: label('Capacity'), public: true, required: true },
            { key: 'poster', type: 'image', label: label('Poster'), public: true },
            { key: 'workshopState', type: 'select', label: label('State'), public: true, filterable: true, options: [
                { key: 'open', label: label('Open') }, { key: 'closed', label: label('Closed') },
            ] },
        ],
        listColumns: ['title', 'capacity'], menu: { group: 'events', groupLabel: label('Events'), showInSidebar: true },
    });
    const activatedCard = await owner(cardAdmin + '/activate', 'POST', { expectedCandidateRevision: createdCard.candidateRevision });
    await owner(cardAdmin + '/access', 'PUT', { isPublic: true, accessMode: 'inherit' });
    const cardValues = { shared: { title: reference('name'), capacity: browser ? 50 : reference('capacity'), poster: reference('poster'), workshopState: reference('state') } };
    const card = await owner(cardAdmin + '/records', 'POST', { recordKey: cardKey, values: cardValues, expectedDefinitionRevision: activatedCard.definitionRevision });
    const editableCard = await owner(cardAdmin + '/records/' + cardKey);
    assert.deepEqual(editableCard.record.values.shared, cardValues.shared);
    await owner(cardAdmin + '/records/' + cardKey + '/visibility', 'PATCH', { visible: true, expectedRevision: card.record.revision });

    async function raceVisibility(withdrawFirst) {
        const recordKey = withdrawFirst ? 'withdraw-first' : 'visibility-first';
        const group = 'events.' + recordKey;
        const path = root + group;
        const created = await owner(path + '/definition', 'PUT', command(0, {
            content: { title: 'Race source', public: true, fields: { capacity: publicField('number', { required: true }) } },
        }));
        const draft = await owner(path + '/values', 'PUT', command(created.revision, { content: { shared: { capacity: 5 } } }));
        const source = await publish(path, draft);
        const hidden = await owner(cardAdmin + '/records', 'POST', {
            recordKey, expectedDefinitionRevision: activatedCard.definitionRevision,
            values: { shared: { title: 'Race fixture', capacity: { ...reference('capacity'), group } } },
        });
        const show = () => owner(cardAdmin + '/records/' + recordKey + '/visibility', 'PATCH',
            { visible: true, expectedRevision: hidden.record.revision }, withdrawFirst ? 409 : undefined);
        const withdraw = () => owner(path + '/withdraw', 'POST', command(source.revision), withdrawFirst ? undefined : 409);
        await queueSitePolicyChanges(withdrawFirst ? [withdraw, show] : [show, withdraw]);
        const published = await api(cardPublic + '/' + recordKey);
        if (withdrawFirst) assert.equal(published.status, 'missing');
        else {
            assert.equal(published.data.capacity, 5);
            const current = await owner(cardAdmin + '/records/' + recordKey);
            await owner(cardAdmin + '/records/' + recordKey + '/visibility', 'PATCH',
                { visible: false, expectedRevision: current.record.revision });
            await owner(path + '/withdraw', 'POST', command(source.revision));
        }
    }
    await raceVisibility(false);
    await raceVisibility(true);

    const translationRef = reference('name');
    const translation = await owner('/system/i18n/entries', 'POST', {
        namespace: 'metadata-workshop', key: 'eventName',
        translations: { 'en-US': translationRef, 'zh-CN': translationRef },
    });
    assert.deepEqual((await owner('/system/i18n/entries/' + translation.id)).translations['en-US'], translationRef);

    const changed = { shared: { ...values.shared, capacity: 75, capacityText: '75', poster: posterB.url, posters: [posterB.url], state: 'closed' },
        localized: { ...values.localized, 'en-US': { name: nextName } } };
    const pending = await owner(address + '/values', 'PUT', command(live.revision, { content: changed }));
    const previewVersionId = browser ? await metadataBrowser({ admin, portal, account, password, article }) : edited.versionId;
    let articlePreview;
    if (withBlog) {
        const session = await fetch(admin + '/api/session', {
            method: 'POST', headers: { Origin: admin, 'Content-Type': 'application/json' },
            body: JSON.stringify({ account, password }),
        });
        assert.equal(session.status, 200);
        const response = await fetch(admin + '/api/preview-link', { method: 'POST', headers: {
            Origin: admin, 'Content-Type': 'application/json', Cookie: session.headers.getSetCookie().map(value => value.split(';')[0]).join('; '),
        }, body: JSON.stringify({ articleId: article.id, versionId: previewVersionId }) });
        assert.equal(response.status, 200);
        const signed = await response.json();
        articlePreview = signed.url;
        assert.ok(articlePreview, signed.reason || 'Article preview URL is missing');
    }

    await withProductionNodeShell(async (shell, source, model, recordKey) => {
        const sdk = await shell.getSdk('content.entries');
        assert.deepEqual((await sdk.getMetadata(source, { field: 'capacity' })).data, { capacity: 50 });
        assert.deepEqual((await sdk.getMetadata(source, { field: 'capacityText', as: 'number' })).data, { capacityText: 50 });
        assert.deepEqual((await sdk.getMetadata(source, { field: 'open', as: 'boolean' })).data, { open: false });
        assert.equal((await sdk.getRecord({ model, recordKey, locale: 'en-US' })).data.capacity, 50);
    }, key, cardModel, cardKey);

    async function read(capacity, asset, name, state) {
        const source = await api(publicGroups + key + '?locale=zh-CN');
        assert.equal(source.data.capacity, capacity);
        assert.equal(source.data.open, false);
        assert.equal(source.data.name, 'AI 工作坊');
        assert.equal(source.fieldLocales.name, 'zh-CN');
        assert.ok(!Object.hasOwn(source.data, 'internal'));
        assert.deepEqual(source.data.agenda, values.shared.agenda);
        const html = await readPage('/');
        assert.ok(html.includes(values.shared.buttonTitle) && html.includes(values.shared.buttonUrl));
        assert.ok(html.includes('seats=' + capacity));
        assert.ok(html.includes(asset.url), 'Homepage displays the source group image');
        const card = await api(cardPublic + '/' + cardKey + '?locale=en-US');
        assert.deepEqual({ ...card.data, poster: card.data.poster.url }, { title: name, capacity, poster: asset.url, workshopState: state });
        const filtered = await api(cardPublic + '?locale=en-US&limit=1&workshopState=' + state);
        assert.deepEqual(filtered.items.map(item => item.recordKey), [cardKey]);
        assert.deepEqual((await api(cardPublic + '?workshopState=' + (state === 'open' ? 'closed' : 'open'))).items, []);
        assert.equal((await api('/i18n/metadata-workshop?locale=en-US')).messages.eventName, name);
        const form = await api('/public/form/metadata-workshop-signup?language=en-US');
        assert.equal(form.schemaVersion, 1);
        assert.equal(form.schema.title, 'Join ' + name);
        const search = endpoint => api('/public/articles/search?page=1&pageSize=1&language=' + article.language + '&keyword=' + encodeURIComponent(endpoint));
        const found = await search(name);
        assert.equal(found.total, 1);
        assert.equal(found.items[0].title, name);
        assert.equal((await search(name === initialName ? nextName : initialName)).total, 0);
        const draftSearch = keyword => owner('/article/search?page=1&pageSize=1&language=' + article.language + '&keyword=' + encodeURIComponent(keyword));
        assert.equal((await draftSearch(name)).items[0].id, article.id);
        assert.equal((await draftSearch('>' + capacity + '</span>')).items[0].id, article.id);
        if (withBlog) {
            const publicArticle = await api(`/public/articles/${article.id}?language=${article.language}`);
            assert.equal(publicArticle.title, name);
            assert.equal(publicArticle.coverImages[0], asset.url);
            assert.ok(publicArticle.content.includes(asset.url) && publicArticle.content.includes('>' + capacity + '</span>'));
            assert.ok(!publicArticle.content.includes('data-mosaic-metadata'));
            assert.ok((await readPage('/blog/' + article.id)).includes(asset.url), 'Blog renders the same image');
        }
        if (externalConsumer) {
            await externalConsumer.verify({ slug: article.slug, locale: article.language, group: key,
                title: name, sourceName: name, seats: capacity });
            await externalConsumer.verify({ slug: chinese.slug, locale: 'zh-CN', group: key,
                title: chineseTitle, sourceName: 'AI 工作坊', seats: capacity });
        }
    }
    await read(50, posterA, initialName, 'open');
    live = await publish(address, pending);
    await read(75, posterB, nextName, 'closed');
    article.lastTitle = nextName;
    await api('/public/form/metadata-workshop-signup/entries', { method: 'POST', body: { schemaVersion: 1, language: 'en-US', data: { name: 'Returning attendee' } } });
    await owner(address + '/withdraw', 'POST', command(live.revision), 409);
    await owner('/files/' + posterA.id, 'DELETE', undefined, 409);
    if (articlePreview) {
        const response = await fetch(articlePreview, { signal: AbortSignal.timeout(15000) });
        assert.equal(response.status, 200);
        const html = await response.text();
        assert.ok(html.includes(initialName) && html.includes(posterA.url) && html.includes('>50</span>'),
            'Old article previews keep their pinned source values');
    }

    const outcomes = await Promise.allSettled([0, 1].map(capacity =>
        owner(address + '/values', 'PUT', command(live.revision, { content: { ...changed, shared: { ...changed.shared, capacity } } }))));
    assert.equal(outcomes.filter(result => result.status === 'fulfilled').length, 1, JSON.stringify(outcomes));
    await read(75, posterB, nextName, 'closed');
    const { verifyNativeMetadata } = await import('./metadata-native-acceptance.mjs');
    const verifyNativeRestart = await verifyNativeMetadata({ api, token });
    console.log('PASS live metadata references for homepage, custom records, article search, translations and forms; draft isolation, SDKs and fixed previews');
    if (externalConsumer) console.log('PASS external production SSR through ClientSDK, bilingual publication and metadata draft isolation');
    return async () => {
        await read(75, posterB, nextName, 'closed');
        await verifyNativeRestart();
        if (externalConsumer) console.log('PASS retained data is readable by the independent Next.js app after recreation');
    };
}

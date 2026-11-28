import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';

const root = '/manage/content/system/models';
const words = '/system/i18n/entries';
const namespace = 'system-model-proof';
const sourceUrl = 'https://example.test/source';
const field = (key, type, title, expose = false) => ({ key, type, label: { 'en-US': title, 'zh-CN': title }, public: expose });
const articleFields = [field('readingMinutes', 'number', 'Reading minutes', true), field('editorNote', 'text', 'Editorial note')];
const translationFields = [field('sourceUrl', 'link', 'Source link')];
const categoryFields = [field('headingStyle', 'text', 'Heading style', true), field('categoryNote', 'text', 'Internal category note')];
const siteFields = [field('brandLine', 'text', 'Brand line', true), field('ownerNote', 'text', 'Internal site note')];
const definitions = [
    ['_articles', articleFields], ['_translation-entries', translationFields], ['_categories', categoryFields],
    ['_site-presentation', siteFields],
];

export async function verifySystemContentModels({ api, token, admin, portal, account, password, article, previewSecret, browser,
    queueSystemModelChanges, readProductionNodeModels }) {
    const owner = (path, options) => api(path, { token, ...options });
    const model = async key => (await owner(root)).find(row => row.key === key);
    const fields = (key, token) => api(`${root}/${key}/fields`, { token });
    const makeRole = async (name, menuCodes) => {
        const role = await owner('/role', { method: 'POST', body: { name } });
        await owner(`/role/${role.id}/perms`, { method: 'PUT', body: { menuCodes } });
        const user = await owner('/register', { method: 'POST', body: { account: name, password } });
        await owner('/user', { method: 'PUT', body: { id: String(user.id), roleIds: [String(role.id)] } });
        return { account: name, token: (await api('/login', { method: 'POST', body: { account: name, password } })).accessToken };
    };
    const operator = await makeRole('system-operator', ['content', 'i18n', 'document'].flatMap(resource =>
        ['read', 'write'].map(action => `platform:${resource}:${action}`)));
    const developer = await makeRole('system-developer', ['platform:content-model:define']);
    await api(root, { token: operator.token, status: 403 });
    await api(`${root}/_translation-entries/fields`, { token: developer.token, status: 403 });
    await api(`${root}/_articles/candidate`, { method: 'PUT', token: operator.token, body: {}, status: 403 });
    await api(`${root}/_articles/activate`, { method: 'POST', token: developer.token, body: {}, status: 403 });
    assert.deepEqual((await owner(root)).map(row => row.key), definitions.map(([key]) => key));
    await owner(`${root}/_form-definitions/fields`, { status: 404 });
    assert.ok((await owner(root + '/navigation')).every(item => item.href !== '/forms'));
    const customDefinition = {
        modelKey: 'articles', kind: 'singleton', label: { 'zh-CN': '站内文章模型', 'en-US': 'Site article model' },
        fields: [field('name', 'text', 'Site-specific name')], menu: { icon: 'book-open' },
    };
    await api('/manage/content/site/models', { method: 'POST', token: developer.token, body: { ...customDefinition, modelKey: '_articles' }, status: 400 });
    const custom = await api('/manage/content/site/models', { method: 'POST', token: developer.token, body: customDefinition });
    assert.equal(custom.modelKey, 'articles');
    await owner('/manage/content/site/models/articles/activate', { method: 'POST', body: { expectedCandidateRevision: custom.candidateRevision } });
    const menus = await owner('/manage/content/menus');
    assert.equal(menus.flatMap(group => group.items).find(item => item.modelKey === 'articles').icon, 'book-open');
    assert.deepEqual((await model('_articles')).fields, []);
    const path = `/article/${article.id}`;
    const publicPath = `/public/articles/${article.id}?language=${article.language}`;
    const oldArticle = await owner(path);
    const category = await owner('/category/code/payload-acceptance');
    const categoryValues = { headingStyle: 'Feature', categoryNote: 'Private category' };
    const siteValues = { brandLine: 'Mosaic extension', ownerNote: 'Private site' };
    const oldWord = await api(words, { method: 'POST', token: operator.token, body: { namespace, key: 'title',
        translations: { 'zh-CN': '系统词条', 'en-US': 'Original translation', 'de-DE': 'Historischer Eintrag' } } });
    const propose = async (key, extensions, options) => owner(`${root}/${key}/candidate`, {
        method: 'PUT', body: { expectedCandidateRevision: (await model(key)).candidateRevision, fields: extensions }, ...options,
    });
    const activate = async (key, candidate) => owner(`${root}/${key}/activate`, { method: 'POST', body: { expectedCandidateRevision: candidate.candidateRevision } });
    await propose('_articles', [field('title', 'text', 'Reserved')], { status: 400 });
    await propose('_translation-entries', [field('sourceUrl', 'link', 'Source link', true)], { status: 400 });
    const applyModel = async (key, extensions) => {
        const candidate = await propose(key, extensions, { token: developer.token });
        assert.deepEqual((await fields(key, operator.token)).fields, []);
        return activate(key, candidate);
    };

    let browserState;
    try {
        if (browser) {
            const { chromium } = await import('playwright');
            const { expect } = await import('playwright/test');
            browserState = await chromium.launch(process.env.MOSAIC_EDGE_CHANNEL ? { channel: 'msedge' } : {});
            const login = async name => {
                const page = await browserState.newPage({ locale: 'en-US' });
                await page.context().addCookies([{ name: 'mosaic_admin_locale', url: admin, value: 'en-US' }]);
                await page.goto(admin + '/login');
                await page.locator('#account').fill(name);
                await page.locator('#password').fill(password).catch(() => { throw new Error('Could not fill the isolated Admin login form'); });
                await page.locator('form button[type=submit]').click();
                await page.waitForURL(admin + '/');
                return page;
            };
            const commit = async (page, name, method, pathname) => {
                const [response] = await Promise.all([
                    page.waitForResponse(response => response.request().method() === method && new URL(response.url()).pathname === pathname),
                    page.getByRole('button', { name, exact: true }).click(),
                ]);
                assert.ok(response.ok(), `${method} ${pathname} returned ${response.status()}`);
            };
            const modeler = await login(account);
            await modeler.goto(admin + '/content-models/models');
            await expect(modeler.getByText('Built-in content models', { exact: true })).toBeVisible();
            for (const [key, extensions] of definitions) {
                await modeler.goto(admin + `/content-models/models/system/${key}`);
                await modeler.getByRole('button', { name: 'JSON', exact: true }).click();
                await modeler.getByLabel('Candidate definition (JSON)').fill(JSON.stringify({ fields: extensions }));
                if (key === '_articles') {
                    await modeler.getByRole('button', { name: 'Visual', exact: true }).click();
                    await modeler.getByLabel('Icon', { exact: true }).click();
                    await modeler.getByRole('radio', { name: 'Rocket', exact: true }).click();
                }
                await commit(modeler, 'Save candidate', 'PUT', `/api/content-models/system/models/${key}/candidate`);
                assert.deepEqual((await fields(key, operator.token)).fields, []);
                if (key === '_articles') {
                    const navigation = await api(root + '/navigation', { token: operator.token });
                    assert.equal(navigation.find(item => item.href === '/articles').icon, 'file-text');
                }
                await commit(modeler, 'Confirm version and activate', 'POST', `/api/content-models/system/models/${key}/activate`);
            }
            await modeler.reload();
            await expect(modeler.getByRole('navigation').getByRole('link', { name: 'Articles', exact: true }).locator('svg.lucide-rocket')).toHaveCount(1);
            await expect(modeler.getByRole('navigation').getByRole('link', { name: 'Site article model', exact: true }).locator('svg.lucide-book-open')).toHaveCount(1);
            await expect(modeler.getByRole('navigation').locator('a[href="/forms"]')).toHaveCount(0);
            assert.equal((await modeler.goto(admin + '/forms')).status(), 404);
            await modeler.goto(admin + '/content-models/models/system/_form-definitions');
            await expect(modeler.getByText('This page could not be found.', { exact: true })).toBeVisible();
            const editor = await login(operator.account);
            await editor.goto(admin + '/categories');
            await editor.getByRole('button', { name: /Edit Updated category/ }).click();
            await editor.getByLabel('Heading style', { exact: true }).fill(categoryValues.headingStyle);
            await editor.getByLabel('Internal category note', { exact: true }).fill(categoryValues.categoryNote);
            await commit(editor, 'Save', 'PUT', `/api/categories/${category.id}`);
            await editor.goto(admin + '/site');
            await editor.getByRole('tab', { name: 'Extension fields', exact: true }).click();
            await editor.getByLabel('Brand line', { exact: true }).fill(siteValues.brandLine);
            await editor.getByLabel('Internal site note', { exact: true }).fill(siteValues.ownerNote);
            await commit(editor, 'Save all', 'PUT', '/api/site');
            await editor.goto(admin + `/articles/editor/${article.id}`);
            await editor.getByLabel('Reading minutes', { exact: true }).fill('5');
            await editor.getByLabel('Editorial note', { exact: true }).fill('Private editor note');
            await commit(editor, 'Save draft', 'PUT', `/api/articles/${article.id}`);
            await editor.goto(admin + `/i18n?namespace=${namespace}`);
            await editor.getByRole('button', { name: 'Edit', exact: true }).click();
            await editor.getByLabel('Source link', { exact: true }).fill(sourceUrl);
            await commit(editor, 'Save', 'PUT', `/api/i18n/entries/${oldWord.id}`);
            await expect(editor.getByRole('dialog')).toHaveCount(0);
            console.log('PASS Admin built-in model editing and icons, with the retired form model and menu absent');
            const { chooseLanguage } = await import('../../packages/core/scripts/lib/managed-content-browser-cases.mjs');
            await modeler.goto(admin + '/site');
            await modeler.getByRole('tab', { name: 'Language', exact: true }).click();
            await modeler.getByRole('button', { name: 'Add language', exact: true }).click();
            await expect(modeler.getByRole('listbox', { name: 'Available languages' })).toBeVisible();
            assert.ok(await modeler.getByRole('option').count() >= 60, 'The picker offers a long searchable language list');
            const search = modeler.getByRole('combobox', { name: 'Search languages by name or tag' });
            await search.fill('ES-419');
            await search.press('Enter');
            await modeler.getByRole('button', { name: 'Add language', exact: true }).click();
            await modeler.getByRole('button', { name: 'Enter a custom tag', exact: true }).click();
            const add = modeler.getByRole('dialog', { name: 'Add language' });
            await add.getByLabel('Language tag', { exact: true }).fill('SR-latn');
            await add.getByRole('button', { name: 'Add language', exact: true }).click();
            await expect(add.getByRole('alert')).toHaveText('This language is already enabled.');
            await modeler.keyboard.press('Escape');
            await commit(modeler, 'Save all', 'PUT', '/api/site');
            assert.ok((await owner('/site')).config.enabledLanguages.includes('es-419'));

            await editor.goto(admin + `/i18n?namespace=${namespace}`);
            await editor.getByRole('button', { name: 'Edit', exact: true }).click();
            const entryDialog = editor.getByRole('dialog', { name: 'Edit', exact: true });
            await chooseLanguage(editor, 'Content language', 'de-DE', entryDialog);
            await expect(entryDialog.getByRole('button', { name: 'Content language' })).toContainText('Disabled on this site');
            await expect(entryDialog.getByLabel('de-DE', { exact: true })).toHaveValue('Historischer Eintrag');
            await chooseLanguage(editor, 'Content language', 'es-419', entryDialog);
            await entryDialog.getByLabel('es-419', { exact: true }).fill('Borrador sin guardar');
            await chooseLanguage(editor, 'Content language', 'sr-Latn', entryDialog);
            await chooseLanguage(editor, 'Content language', 'es-419', entryDialog);
            await expect(entryDialog.getByLabel('es-419', { exact: true })).toHaveValue('Borrador sin guardar');
            await entryDialog.getByRole('button', { name: 'Cancel', exact: true }).click();

            await editor.goto(admin + `/articles/editor/${article.id}`);
            const title = editor.getByLabel('Title', { exact: true });
            await title.fill('Unsaved article title');
            await chooseLanguage(editor, 'Content language', 'sr-Latn');
            await editor.getByRole('list', { name: 'Translation status by language' }).getByRole('link', { name: 'Edit', exact: true }).click();
            await expect(editor.getByRole('alertdialog')).toBeVisible();
            await editor.getByRole('alertdialog').getByRole('button', { name: 'Cancel', exact: true }).click();
            await expect(title).toHaveValue('Unsaved article title');
            console.log('PASS shared Admin language picker — long list, sr-Latn/es-419, normalized duplicates, historical language and unsaved values');
        } else {
            const articleModel = await applyModel('_articles', articleFields);
            const translationModel = await applyModel('_translation-entries', translationFields);
            const categoryModel = await applyModel('_categories', categoryFields);
            const siteModel = await applyModel('_site-presentation', siteFields);
            await owner(`/category/${category.id}`, { method: 'PUT', body: { extensions: categoryValues, expectedDefinitionRevision: categoryModel.definitionRevision } });
            const site = await owner('/site');
            await owner('/site', { method: 'PUT', body: { config: site.config, expectedPresentationRevision: site.presentationRevision,
                expectedPolicyRevision: site.policyRevision, extensions: siteValues, expectedDefinitionRevision: siteModel.definitionRevision } });
            await api(path, { method: 'PUT', token: operator.token, body: { commandId: randomUUID(), expectedRevision: oldArticle.editRevision,
                expectedDefinitionRevision: articleModel.definitionRevision, extensions: { readingMinutes: 5, editorNote: 'Private editor note' } } });
            await api(`${words}/${oldWord.id}`, { method: 'PUT', token: operator.token, body: { expectedRevision: oldWord.rowRevision,
                expectedDefinitionRevision: translationModel.definitionRevision, extensions: { sourceUrl } } });
        }
    } finally { await browserState?.close(); }

    const current = await owner(path);
    const version = current.currentVersion;
    assert.deepEqual(version.extensions, { readingMinutes: 5, editorNote: 'Private editor note' });
    assert.equal((await api(publicPath)).extensions, undefined, 'Published content must not pick up draft changes');
    const actorId = String((await owner('/user/me')).id);
    const previewToken = ({ id: versionId }) => {
        const message = JSON.stringify({ aud: 'article-preview', actorId, articleId: String(article.id), versionId,
            language: article.language, expiresAt: Date.now() + 60_000 });
        return `${Buffer.from(message).toString('base64url')}.${createHmac('sha256', previewSecret).update(message).digest('base64url')}`;
    };
    const preview = await api(`/public/articles/preview/${article.id}?language=${article.language}&token=${previewToken(version)}`);
    assert.deepEqual(preview.extensions, { readingMinutes: 5 });
    const edit = async (baseline, changes, options) => api(path, { method: 'PUT', token: operator.token,
        body: { commandId: randomUUID(), expectedRevision: baseline.editRevision, ...changes }, ...options });
    const articleModel = await model('_articles');
    await edit(current, { expectedDefinitionRevision: articleModel.definitionRevision - 1, extensions: { readingMinutes: 99 } }, { status: 409 });
    const changed = await edit(current, { expectedDefinitionRevision: articleModel.definitionRevision, extensions: { readingMinutes: 9 } });
    const restored = await api(`${path}/version/${version.id}/revert`, { method: 'POST', token: operator.token,
        body: { commandId: randomUUID(), expectedRevision: changed.editRevision } });
    assert.deepEqual((await owner(path)).currentVersion.extensions, version.extensions);
    await api(`${path}/publish`, { method: 'POST', token: operator.token,
        body: { commandId: randomUUID(), expectedRevision: restored.editRevision, versionId: restored.versionId } });
    const published = await api(publicPath);
    assert.deepEqual(published.extensions, { readingMinutes: 5 });
    assert.deepEqual(published.category.extensions, { headingStyle: categoryValues.headingStyle });
    const otherLanguage = published.translations.find(row => row.language === 'sr-Latn');
    assert.ok(otherLanguage);
    assert.equal((await api(`/public/articles/slug/${encodeURIComponent(otherLanguage.slug)}?language=sr-Latn`)).extensions, undefined);
    console.log('PASS built-in article extension: old draft, private fields, 409, fixed preview, history restore and independent language publication');

    for (const activationFirst of [true, false]) {
        const baseline = await owner(path);
        const active = await model('_articles');
        const candidate = await propose('_articles', [...active.fields, field(activationFirst ? 'reporter' : 'reviewer', 'text', 'Editor')]);
        const activation = { lock: 'UPDATE', run: () => activate('_articles', candidate) };
        const writing = { lock: 'SHARE', run: () => edit(baseline, {
            expectedDefinitionRevision: active.definitionRevision, extensions: { editorNote: 'Written before activation' },
        }, { status: activationFirst ? 409 : 200 }) };
        await queueSystemModelChanges(activationFirst ? [activation, writing] : [writing, activation]);
        const result = await owner(path);
        assert.equal((await model('_articles')).definitionRevision, active.definitionRevision + 1);
        assert.equal(result.editRevision, baseline.editRevision + (activationFirst ? 0 : 1));
        assert.equal(result.currentVersion.extensions.editorNote, activationFirst ? 'Private editor note' : 'Written before activation');
    }
    console.log('PASS independent PostgreSQL connections: system model activation and article save in both commit orders');

    const wordPath = `${words}/${oldWord.id}`;
    const saved = await owner(wordPath);
    assert.deepEqual(saved.extensions, { sourceUrl });
    await api(wordPath, { token: developer.token, status: 403 });
    await api(wordPath, { method: 'PUT', token: operator.token, status: 409, body: { expectedRevision: saved.rowRevision,
        expectedDefinitionRevision: (await model('_translation-entries')).definitionRevision - 1, extensions: { sourceUrl: null } } });
    const file = { namespace, mode: 'replace', entries: { title: { translations: { 'zh-CN': '已导入', 'en-US': 'Imported translation' } } } };
    const { expectedNamespaceRevision, previewDigest, previewToken: importToken } = await owner('/system/i18n/import/preview', { method: 'POST', body: file });
    await owner('/system/i18n/import', { method: 'POST', body: { ...file, expectedNamespaceRevision, previewDigest, previewToken: importToken } });
    assert.deepEqual((await owner(wordPath)).extensions, { sourceUrl });
    const verifyMessages = async () => assert.deepEqual((await api(`/i18n/${namespace}?locale=en-US`)).messages, { title: 'Imported translation' });
    await verifyMessages();
    const verifyAdditionalModels = async () => {
        assert.deepEqual((await owner(`/category/${category.id}`)).extensions, categoryValues);
        assert.deepEqual((await owner('/site')).extensions, siteValues);
        assert.deepEqual(await api('/public/site/extensions'), { brandLine: siteValues.brandLine });
    };
    await verifyAdditionalModels();
    console.log('PASS translation extension persistence, permission separation, stale definition, dictionary import and string-only public messages');
    if (browser) await verifyBrowserConsumption(portal, article);
    await readProductionNodeModels(article, namespace);

    return { async verifyRestart() {
        assert.deepEqual((await api(publicPath)).extensions, { readingMinutes: 5 });
        assert.deepEqual((await owner(wordPath)).extensions, { sourceUrl });
        await verifyMessages();
        await verifyAdditionalModels();
        console.log('PASS built-in model definitions and values persisted across recreation');
    } };
}

async function verifyBrowserConsumption(portal, article) {
    const { chromium } = await import('playwright');
    const browser = await chromium.launch(process.env.MOSAIC_EDGE_CHANNEL ? { channel: 'msedge' } : {});
    try {
        const page = await browser.newPage();
        const fixture = portal + '/__system-content-sdk-fixture';
        await page.route(fixture, route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>System content SDK fixture</title>' }));
        await page.goto(fixture);
        const result = await page.evaluate(async ({ article, namespace }) => {
            const { data } = await fetch('/api/public/mf/registry').then(response => response.json());
            const modules = data.capabilities;
            const containers = new Map();
            const loadModule = async definition => {
                if (!containers.has(definition.entry)) containers.set(definition.entry, (async () => {
                    const { metaData } = await fetch(definition.entry).then(response => response.json());
                    const script = document.createElement('script');
                    script.src = new URL(metaData.remoteEntry.name, new URL(definition.entry, location.href)).href;
                    await new Promise((resolve, reject) => {
                        script.onload = resolve;
                        script.onerror = reject;
                        document.head.append(script);
                    });
                    const container = window[metaData.globalName];
                    await container.init({});
                    return container;
                })());
                const container = await containers.get(definition.entry);
                return (await container.get(definition.expose))();
            };
            const shellKey = 'platform.shell';
            const { createShell } = await loadModule(modules[shellKey]);
            const shell = await createShell({
                bootstrap: { appId: 'content-model-proof', target: 'browser', revision: data.revision, shell: shellKey, modules,
                    bindings: Object.fromEntries(Object.keys(modules).filter(key => key !== shellKey).map(key => [key, key])) },
                host: { apiBaseUrl: location.origin + '/api' }, loadModule,
            });
            try {
                const articles = await shell.getSdk('content.articles');
                const messages = await shell.getSdk('i18n.messages');
                const site = await shell.getSdk('site.config');
                return { extensions: (await articles.getById(String(article.id), article.language)).extensions,
                    site: await site.getExtensions(),
                    messages: await messages.load(namespace, 'en-US') };
            } finally { await shell.dispose(); }
        }, { article, namespace });
        assert.deepEqual(result, { extensions: { readingMinutes: 5 }, site: { brandLine: 'Mosaic extension' }, messages: { title: 'Imported translation' } });
        console.log('PASS published Browser MF serves article and site extensions and string-only i18n.messages through Shell');
    } finally {
        // Edge can finish the browser process before Playwright finishes the close handshake.
        await Promise.race([browser.close(), delay(5000)]);
    }
}

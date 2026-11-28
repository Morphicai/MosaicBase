import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

export async function verifyPromotionContent({ api, token, admin, portal, account, password, article }) {
    const promotion = '/system/content/promotions/trial-offer';
    const publicArticle = `/public/articles/${article.id}?language=${article.language}`;
    const publicHome = `/public/content/promotions/home?language=${article.language}`;
    const owner = (path, method = 'GET', body, status) => api(path, { token, method, body, status });
    const command = (revision, fields) => ({ revision, commandId: randomUUID(), ...fields });
    const login = await fetch(admin + '/api/session', {
        method: 'POST', headers: { Origin: admin, 'Content-Type': 'application/json' },
        body: JSON.stringify({ account, password }),
    });
    assert.equal(login.status, 200);
    const adminHeaders = { Origin: admin, Cookie: login.headers.getSetCookie().map(value => value.split(';')[0]).join('; '), 'Content-Type': 'application/json' };
    const manage = (path, method, body) => fetch(admin + path, { method, headers: adminHeaders, body: body && JSON.stringify(body), signal: AbortSignal.timeout(15000) });
    const create = command(0, { content: {
        note: 'Private offer note', actionHref: '/start',
        translations: {
            'en-US': { title: 'Free trial', body: '<p>Try the product for 14 days</p><p onclick="void(0)">Welcome</p>', actionLabel: 'Start trial' },
            'zh-CN': { title: '免费试用', body: '<p>试用期为 14 天</p>', actionLabel: '开始试用' },
        },
    } });
    const draftRequest = await manage('/api/content/promotions/trial-offer/draft', 'PUT', create);
    assert.equal(draftRequest.status, 200, await draftRequest.clone().text());
    const draft = await draftRequest.json();
    assert.equal(draft.revision, 1);
    for (const [path, marker] of [
        ['/content-models/promotions?key=trial-offer', 'promotion-title'],
        ['/site/home-copy', 'home-promotion'],
        [`/articles/editor/${article.id}`, 'a-promotion'],
    ]) {
        const page = await manage(path, 'GET');
        assert.equal(page.status, 200, path);
        assert.ok((await page.text()).includes(marker), path);
    }
    assert.equal((await owner(promotion, 'GET')).content.translations['en-US'].body.includes('onclick'), false);
    assert.equal((await owner(promotion + '/draft', 'PUT', create)).revision, 1, 'Same draft command replays');
    await owner(promotion + '/draft', 'PUT', command(1, { content: { ...create.content, undeclared: true } }), 400);
    await owner('/system/content/promotions/home', 'PUT', { key: 'missing-target' }, 400);
    await owner('/system/content/promotions/home', 'PUT', { key: 'trial-offer' });
    assert.equal(await api(publicHome), null, 'Draft target remains hidden on the homepage');

    const role = await owner('/role', 'POST', { name: 'promotion-editor' });
    await owner(`/role/${role.id}/perms`, 'PUT', { menuCodes: ['platform:content:read', 'platform:content:write'] });
    const editor = await owner('/register', 'POST', { account: 'promotion-editor', password });
    await owner('/user', 'PUT', { id: String(editor.id), roleIds: [String(role.id)] });
    const editorToken = (await api('/login', { method: 'POST', body: { account: 'promotion-editor', password } })).accessToken;
    await api(promotion + '/publish', { method: 'POST', token: editorToken, body: command(1, { version: draft.draftVersion }), status: 403 });

    const before = await owner(`/article/${article.id}`);
    await owner(`/article/${article.id}`, 'PUT', { commandId: randomUUID(), expectedRevision: before.editRevision, promotionKey: 'missing-target' }, 400);
    const edited = await owner(`/article/${article.id}`, 'PUT', { commandId: randomUUID(), expectedRevision: before.editRevision, promotionKey: 'trial-offer' });
    await owner(`/article/${article.id}/publish`, 'POST', { commandId: randomUUID(), expectedRevision: edited.editRevision, versionId: edited.versionId });
    assert.equal((await api(publicArticle)).promotion, null);
    const firstPublish = await manage('/api/content/promotions/trial-offer/publish', 'POST', command(1, { version: draft.draftVersion }));
    assert.equal(firstPublish.status, 200, await firstPublish.clone().text());
    const published = await firstPublish.json();
    const english = 'Try the product for 14 days';
    const articleUrl = `/blog/${article.id}`;
    const request = async path => fetch(portal + path, { headers: { 'Accept-Language': 'en-US' }, signal: AbortSignal.timeout(15000) });
    async function seeBoth(value) {
        assert.ok((await api(publicHome)).body.includes(value));
        assert.ok((await api(publicArticle)).promotion.body.includes(value));
        for (const path of ['/', articleUrl]) {
            const response = await request(path);
            assert.equal(response.status, 200, path);
            const html = await response.text();
            assert.ok(html.includes(value), path);
            assert.ok(!html.includes('Private offer note'), path);
        }
    }
    await seeBoth(english);
    const fallback = await api('/public/content/promotions/home?language=sr-Latn');
    assert.equal(fallback.language, 'en-US');

    const preview = await manage('/api/preview-link', 'POST', { articleId: article.id, versionId: edited.versionId });
    assert.equal(preview.status, 200);
    const { url, reason } = await preview.json();
    assert.ok(url, `Admin did not sign the preview: ${reason ?? 'no reason'}`);
    const nextContent = structuredClone(create.content);
    nextContent.translations['en-US'].body = '<p>Try the product for 30 days</p>';
    const next = await api(promotion + '/draft', { method: 'PUT', token: editorToken, body: command(published.revision, { content: nextContent }) });
    await seeBoth(english);
    await owner(promotion + '/publish', 'POST', command(next.revision, { version: draft.draftVersion }), 409);
    await owner(promotion + '/publish', 'POST', command(next.revision, { version: next.draftVersion }));
    await seeBoth('Try the product for 30 days');
    const fixed = await fetch(url, { signal: AbortSignal.timeout(15000) });
    assert.equal(fixed.status, 200);
    assert.ok((await fixed.text()).includes(english), 'Preview still renders the pinned promotion.');
    const latest = await owner(promotion);
    await owner(promotion + '/withdraw', 'POST', command(latest.revision));
    assert.equal(await api(publicHome), null);
    assert.equal((await api(publicArticle)).promotion, null);
    console.log('PASS promotion draft/publish permissions, typed homepage and blog rendering, 14 to 30 days, fixed preview, language fallback and withdrawal');
}

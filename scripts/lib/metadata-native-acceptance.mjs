import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

export async function verifyNativeMetadata({ api, token }) {
    const owner = (path, method = 'GET', body, status) => api(path, { token, method, body, status });
    const command = (revision, fields) => ({ revision, commandId: randomUUID(), ...fields });
    const group = 'events.native-fields';
    const address = '/manage/content/metadata/groups/shared/' + group;
    const reference = field => ({ kind: 'ref', scope: 'shared', group, field });
    const firstName = 'Content showcase alpha';
    const finalName = 'Content showcase beta';
    const initial = await owner(address + '/definition', 'PUT', command(0, { content: {
        title: 'Native content references', public: true,
        fields: { name: { type: 'text', required: true, public: true }, seats: { type: 'number', public: true } },
    } }));
    const sourceDraft = (revision, name, seats) => owner(address + '/values', 'PUT',
        command(revision, { content: { shared: { name, seats } } }));
    const publish = draft => owner(address + '/publish', 'POST', command(draft.revision, { version: draft.draftVersion }));
    const first = await sourceDraft(initial.revision, firstName, 0);
    const live = await publish(first);

    const categoryReferences = { name: reference('name') };
    await owner('/category', 'POST', { code: 'invalid-native-metadata', name: 'Invalid native field',
        metadataReferences: { code: reference('name') } }, 400);
    const category = await owner('/category', 'POST', { code: 'native-metadata-category', name: '', metadataReferences: categoryReferences });
    assert.deepEqual((await owner('/category/' + category.id)).metadataReferences, categoryReferences);
    const article = await owner('/article', 'POST', {
        commandId: randomUUID(), title: 'Native content category fixture', content: '<p>Article using the category</p>',
        slug: 'native-content-category-fixture', categoryId: category.id, language: 'en-US',
    });
    await owner('/article/' + article.id + '/publish', 'POST', {
        commandId: randomUUID(), expectedRevision: article.editRevision, versionId: article.versionId,
    });

    const site = await owner('/site');
    const sitePath = 'copy.en-US.description';
    const siteReference = { kind: 'text', parts: ['Explore ', reference('name')] };
    await owner('/site', 'PUT', {
        config: site.config, expectedPresentationRevision: site.presentationRevision, expectedPolicyRevision: site.policyRevision,
        metadataReferences: { ...site.metadataReferences, [sitePath]: siteReference },
    });
    assert.deepEqual((await owner('/site')).metadataReferences[sitePath], siteReference);

    const key = 'native-content-offer';
    const promotion = '/system/content/promotions/' + key;
    const url = { kind: 'url', base: '/signup', query: { seats: reference('seats') } };
    const content = {
        translations: {
            'en-US': { body: `<p>Seats <span data-mosaic-metadata="${group}:seats">source</span></p>`, actionLabel: 'Register' },
        },
        metadataReferences: { 'translations.en-US.title': reference('name'), actionHref: url },
    };
    const promoDraft = await owner(promotion + '/draft', 'PUT', command(0, { content }));
    assert.deepEqual((await owner(promotion)).content.metadataReferences, content.metadataReferences);
    await owner('/system/content/promotions/home', 'PUT', { key });
    await owner(promotion + '/publish', 'POST', command(promoDraft.revision, { version: promoDraft.draftVersion }));

    async function read(name, seats) {
        const keyword = encodeURIComponent(name);
        const categories = await owner('/category?tree=false&page=1&limit=1&name=' + keyword);
        assert.equal(categories.total, 1);
        assert.equal(categories.categories[0].id, category.id);
        const displayedArticle = await api('/public/articles/' + article.id + '?language=en-US');
        assert.equal(displayedArticle.category.name, name);
        assert.ok(!Object.hasOwn(displayedArticle.category, 'metadataReferences'));
        const displayed = await api('/public/site?language=en-US');
        assert.equal(displayed.description, 'Explore ' + name);
        assert.ok(!Object.hasOwn(displayed, 'metadataReferences'));
        const displayedPromotion = await api('/public/content/promotions/home?language=en-US');
        assert.equal(displayedPromotion.title, name);
        assert.match(displayedPromotion.body, new RegExp('>' + seats + '<'));
        assert.ok(!displayedPromotion.body.includes('data-mosaic-metadata'));
        assert.equal(displayedPromotion.actionHref, '/signup?seats=' + seats);
    }
    const next = await sourceDraft(live.revision, finalName, 20);
    await read(firstName, 0);
    await publish(next);
    await read(finalName, 20);
    assert.equal((await owner('/category?tree=false&name=' + encodeURIComponent(firstName))).total, 0);
    console.log('PASS native metadata references for category queries, site presentation and promotion content, including draft isolation');
    return () => read(finalName, 20);
}

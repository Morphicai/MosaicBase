import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

const models = '/manage/content/system/models';
const locale = 'en-US';
const namespace = 'payload-upgrade-fixture';
const sourceUrl = 'https://example.test/upgrade-source';

export async function seedPayloadUpgrade({ api, token }) {
    const owner = (path, method = 'GET', body) => api(path, { token, method, body });

    const original = await owner(models);
    assert.ok(original.some(row => row.key === '_form-definitions'), 'The previous image still has the retired form model');
    const addField = async (modelKey, field) => {
        const model = original.find(row => row.key === modelKey);
        const candidate = await owner(`${models}/${modelKey}/candidate`, 'PUT', {
            expectedCandidateRevision: model.candidateRevision, fields: [field],
        });
        return owner(`${models}/${modelKey}/activate`, 'POST', { expectedCandidateRevision: candidate.candidateRevision });
    };

    const category = await owner('/category', 'POST', { name: 'Upgrade fixture', code: 'payload-upgrade' });
    const first = await owner('/article', 'POST', {
        commandId: randomUUID(), language: locale, categoryId: category.id, slug: 'payload-upgrade-article',
        title: 'Older article', content: '<p>Historical version</p>',
    });
    const articlePath = `/article/${first.id}`;
    const articleModel = await addField('_articles', { key: 'readingMinutes', label: { [locale]: 'Reading minutes' }, type: 'number', public: true });
    const next = await owner(articlePath, 'PUT', {
        commandId: randomUUID(), expectedRevision: first.editRevision, title: 'Published upgrade fixture',
        expectedDefinitionRevision: articleModel.definitionRevision, extensions: { readingMinutes: 6 },
    });
    const published = await owner(articlePath + '/publish', 'POST', {
        commandId: randomUUID(), expectedRevision: next.editRevision, versionId: next.versionId,
    });
    await owner(articlePath, 'PUT', {
        commandId: randomUUID(), expectedRevision: published.editRevision, title: 'Unpublished upgrade fixture',
        expectedDefinitionRevision: articleModel.definitionRevision, extensions: { readingMinutes: 9 },
    });

    const translationModel = await addField('_translation-entries', {
        key: 'sourceUrl', label: { [locale]: 'Source link' }, type: 'link', public: false,
    });
    const word = await owner('/system/i18n/entries', 'POST', {
        namespace, key: 'title', translations: { [locale]: 'Translation before upgrade', 'zh-CN': '升级前词条' },
        expectedDefinitionRevision: translationModel.definitionRevision, extensions: { sourceUrl },
    });
    const wordPath = `/system/i18n/entries/${word.id}`;
    const read = async () => ({
        article: await owner(articlePath),
        versions: await owner(articlePath + '/version'),
        published: await api(`/public/articles/${first.id}?language=${locale}`),
        word: await owner(wordPath),
        publicWords: await api(`/i18n/${namespace}?locale=${locale}`),
    });
    const before = await read();
    assert.ok(before.versions.some(row => row.id === first.versionId));
    assert.equal(before.article.currentVersion.title, 'Unpublished upgrade fixture');
    assert.deepEqual(before.article.currentVersion.extensions, { readingMinutes: 9 });
    assert.equal(before.published.title, 'Published upgrade fixture');
    assert.deepEqual(before.published.extensions, { readingMinutes: 6 });
    assert.deepEqual(before.word.extensions, { sourceUrl });
    assert.equal(before.publicWords.messages.title, 'Translation before upgrade');

    return async () => {
        assert.deepEqual(await read(), before);
        const current = await owner(models);
        assert.ok(current.every(row => row.key !== '_form-definitions'));
        assert.deepEqual(current.find(row => row.key === '_articles').fields, articleModel.fields);
        assert.deepEqual(current.find(row => row.key === '_translation-entries').fields, translationModel.fields);
        console.log('PASS previous Payload data upgraded — published and draft values, history, translation and model extensions retained');
    };
}

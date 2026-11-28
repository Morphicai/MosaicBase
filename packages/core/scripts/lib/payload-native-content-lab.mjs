import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { getPayload } from "payload";
import { sql } from "@payloadcms/db-postgres";
import { ARTICLES, ASSETS, BRAND, CATEGORIES, LANGUAGES, nativeContentConfig, TRANSLATIONS } from "./payload-native-content-config.mjs";

const INITIAL = "20261125_000000_native_content";
const ADD_SUBTITLE = "20261125_000001_native_content_subtitle";
const migrationDir = fileURLToPath(new URL("./", import.meta.url));
const pass = (name, detail) => console.log(`PASS ${name} — ${detail}`);
const finding = (name, detail) => console.log(`FINDING ${name} — ${detail}`);

function checkedLocale(locale) {
    if (!LANGUAGES.includes(locale)) throw new Error("UNSUPPORTED_LANGUAGE");
    return { locale, fallbackLocale: false };
}

async function publicBrand(payload, locale) {
    const brand = await payload.findGlobal({ slug: BRAND, ...checkedLocale(locale), depth: 1,
        overrideAccess: false, select: { name: true, description: true, logo: true } });
    return { name: brand.name, description: brand.description ?? null, logo: brand.logo.url };
}

async function publicArticles(payload, query, optionalField = false) {
    for (const key of Object.keys(query)) {
        if (!["locale", "articleId", "slug", "categoryId"].includes(key)) throw new Error("UNSUPPORTED_PUBLIC_FILTER");
    }
    const { locale, articleId, slug, categoryId } = query;
    const where = { language: { equals: locale }, _status: { equals: "published" } };
    if (articleId !== undefined) where.article = { equals: articleId };
    if (slug !== undefined) where.slug = { equals: slug };
    if (categoryId !== undefined) where.category = { equals: categoryId };
    const { docs } = await payload.find({ collection: TRANSLATIONS, ...checkedLocale(locale), where,
        draft: false, depth: 1, sort: "id", limit: 10, overrideAccess: false,
        select: { slug: true, title: true, body: true, seoDescription: true, category: true, cover: true,
            ...(optionalField ? { subtitle: true } : {}) },
    });
    return docs.map(item => ({
        slug: item.slug, title: item.title, body: item.body, seoDescription: item.seoDescription,
        category: { slug: item.category.slug, label: item.category.label }, cover: item.cover.url,
        ...(optionalField ? { subtitle: item.subtitle ?? null } : {}),
    }));
}

const version = (payload, id) => payload.findVersionByID({ collection: TRANSLATIONS, id, depth: 0 });
const versions = async (payload, id) => (await payload.findVersions({ collection: TRANSLATIONS, depth: 0,
    where: { parent: { equals: id } }, pagination: false, sort: "-id" })).docs;

async function restoreDraft(payload, { articleId, language, versionId, optionalField = false }) {
    const locale = checkedLocale(language);
    const { docs: [translation] } = await payload.find({ ...locale, collection: TRANSLATIONS,
        draft: false, depth: 0, where: { article: { equals: articleId }, language: { equals: language } }, limit: 1 });
    if (!translation) throw new Error("CONTENT_VERSION_NOT_FOUND");
    const source = await payload.findVersionByID({ collection: TRANSLATIONS, id: versionId, depth: 0, disableErrors: true });
    if (source?.parent !== translation.id || source.version.article !== articleId || source.version.language !== language) {
        throw new Error("CONTENT_VERSION_NOT_FOUND");
    }

    // In 3.94.2 Local API restoreVersion ignores draft:true. An explicit native draft update
    // appends the selected payload while leaving the published main document untouched.
    const { slug, title, body, seoDescription, category, cover, editorNote, subtitle } = source.version;
    return payload.update({ ...locale, collection: TRANSLATIONS, id: translation.id, draft: true,
        data: { slug, title, body, seoDescription: seoDescription ?? null, category, cover, editorNote: editorNote ?? null,
            ...(optionalField ? { subtitle: subtitle ?? null } : {}) },
    });
}

async function namedMigration(name, file) {
    const content = await readFile(new URL(file, import.meta.url), "utf8");
    return { name, up: ({ db }) => db.execute(sql.raw(content)) };
}

async function close(payload) {
    const { pool } = payload.db;
    try {
        await payload.destroy();
    } finally {
        await pool.end();
    }
}

async function exerciseNativeContent(payload, observer) {
    const create = (collection, data, locale = "en-US", extra = {}) => payload.create({ collection, data,
        ...checkedLocale(locale), depth: 0, ...extra });
    const update = (collection, id, data, locale = "en-US", extra = {}) => payload.update({ collection, id, data,
        ...checkedLocale(locale), depth: 0, ...extra });
    const updateBrand = (locale, data) => payload.updateGlobal({ slug: BRAND, ...checkedLocale(locale), data, depth: 0 });

    const logo = await create(ASSETS, { url: "/brand.svg", internalKey: "private-brand-storage-key" });
    const cover1 = await create(ASSETS, { url: "/cover-one.svg", internalKey: "private-cover-one" });
    const cover2 = await create(ASSETS, { url: "/cover-two.svg", internalKey: "private-cover-two" });
    await updateBrand("en-US", { name: "Mosaic", description: "English brand description", logo: logo.id });
    await updateBrand("zh-CN", { name: "马赛克" });
    assert.deepEqual(await publicBrand(payload, "zh-CN"), { name: "马赛克", description: null, logo: "/brand.svg" });
    await updateBrand("zh-CN", { description: "中文品牌介绍" });
    await updateBrand("en-US", { name: "Mosaic Base" });
    assert.deepEqual(await publicBrand(payload, "en-US"), { name: "Mosaic Base", description: "English brand description", logo: "/brand.svg" });
    assert.deepEqual(await publicBrand(payload, "zh-CN"), { name: "马赛克", description: "中文品牌介绍", logo: "/brand.svg" });
    assert.deepEqual((await observer.query("select logo_id from native_brand")).rows, [{ logo_id: logo.id }]);
    assert.deepEqual((await observer.query("select _locale::text as locale from native_brand_locales order by 1")).rows,
        [{ locale: "en-US" }, { locale: "zh-CN" }]);
    pass("Global 共享字段和字段级翻译", "Logo 关系只有一份；两种语言各存名称和描述，修改英文不覆盖中文，缺译可明确返回空值");

    const news = await create(CATEGORIES, { slug: "news", label: "News", editorNote: "category-private" });
    await update(CATEGORIES, news.id, { label: "新闻" }, "zh-CN");
    const guides = await create(CATEGORIES, { slug: "guides", label: "Guides" });
    await update(CATEGORIES, guides.id, { label: "指南" }, "zh-CN");
    const article = await create(ARTICLES, { key: "stable-welcome" });
    const zh = await create(TRANSLATIONS, { article: article.id, language: "zh-CN", slug: "welcome", title: "你好",
        body: "中文正文", category: news.id, cover: cover1.id, seoDescription: "中文 SEO", editorNote: "zh-private", _status: "published" }, "zh-CN");
    const enFields = { article: article.id, language: "en-US", slug: "welcome", title: "Hello", body: "English body",
        category: news.id, cover: cover1.id, seoDescription: "English SEO", editorNote: "en-private" };
    const en = await create(TRANSLATIONS, enFields, "en-US", { draft: true });
    const zhQuery = { articleId: article.id, locale: "zh-CN" };
    const enQuery = { articleId: article.id, locale: "en-US" };
    const zhView = [{ slug: "welcome", title: "你好", body: "中文正文", seoDescription: "中文 SEO",
        category: { slug: "news", label: "新闻" }, cover: "/cover-one.svg" }];
    assert.deepEqual(await publicArticles(payload, zhQuery), zhView);
    assert.deepEqual(await publicArticles(payload, { ...enQuery, slug: "welcome", categoryId: news.id }), []);
    assert.deepEqual(await publicArticles(payload, enQuery), []);
    assert.equal((await payload.findByID({ collection: TRANSLATIONS, id: en.id, draft: true })).title, "Hello");
    const anonDraft = await payload.find({ collection: TRANSLATIONS, where: { id: { equals: en.id } }, draft: true, overrideAccess: false });
    assert.deepEqual(anonDraft.docs, []);
    await assert.rejects(payload.findVersions({ collection: TRANSLATIONS, overrideAccess: false }), error => error.status === 403);
    await assert.rejects(publicArticles(payload, { ...enQuery, editorNote: "en-private" }), /UNSUPPORTED_PUBLIC_FILTER/);
    await assert.rejects(publicArticles(payload, { ...enQuery, draft: true }), /UNSUPPORTED_PUBLIC_FILTER/);
    await assert.rejects(publicArticles(payload, { ...enQuery, locale: "fr-FR" }), /UNSUPPORTED_LANGUAGE/);
    pass("指定语言的草稿和历史不公开", "中文已发布；英文仅有草稿，英文列表、分类筛选和详情均无内容，猜到版本接口也无权读取");

    await update(TRANSLATIONS, en.id, { ...enFields, _status: "published" });
    const [enV1] = await versions(payload, en.id);
    assert.equal(enV1.version._status, "published");
    const [enPublished] = await publicArticles(payload, { ...enQuery, slug: "welcome", categoryId: news.id });
    assert.deepEqual(enPublished, { slug: "welcome", title: "Hello", body: "English body", seoDescription: "English SEO",
        category: { slug: "news", label: "News" }, cover: "/cover-one.svg" });
    assert.deepEqual(await publicArticles(payload, zhQuery), zhView);

    const enUpdate = { ...enFields, slug: "latest-welcome", title: "Welcome back", body: "New English body",
        category: guides.id, cover: cover2.id, seoDescription: "New SEO", editorNote: "draft-private" };
    await update(TRANSLATIONS, en.id, enUpdate, "en-US", { draft: true });
    const [enDraft] = await versions(payload, en.id);
    assert.equal(enDraft.version._status, "draft");
    assert.equal(enDraft.version.slug, "latest-welcome");
    assert.deepEqual(await publicArticles(payload, { ...enQuery, slug: "welcome", categoryId: news.id }), [enPublished]);
    assert.deepEqual(await publicArticles(payload, { ...enQuery, slug: "latest-welcome" }), []);
    assert.deepEqual(await publicArticles(payload, { ...enQuery, categoryId: guides.id }), []);
    assert.deepEqual(await publicArticles(payload, zhQuery), zhView);

    await update(TRANSLATIONS, en.id, { ...enUpdate, _status: "published" });
    const [enV2] = await versions(payload, en.id);
    assert.equal(enV2.version._status, "published");
    const enUpdatedView = [{ slug: "latest-welcome", title: "Welcome back", body: "New English body", seoDescription: "New SEO",
        category: { slug: "guides", label: "Guides" }, cover: "/cover-two.svg" }];
    assert.deepEqual(await publicArticles(payload, { ...enQuery, categoryId: guides.id }), enUpdatedView);
    assert.deepEqual(await publicArticles(payload, { ...enQuery, slug: "welcome" }), []);
    assert.deepEqual(await publicArticles(payload, { ...enQuery, categoryId: news.id }), []);
    assert.deepEqual(await publicArticles(payload, zhQuery), zhView);
    assert.equal((await payload.findByID({ collection: ARTICLES, id: article.id })).key, "stable-welcome");
    pass("分类过滤、公开字段和原生发布隔离", "草稿改正文、slug、分类、封面及 SEO 时公开仍返回旧值；发布后过滤切换，中文不变，完整投影无私有字段");

    const startCount = (await versions(payload, en.id)).length;
    const [zhVersion] = await versions(payload, zh.id);
    await assert.rejects(restoreDraft(payload, { articleId: article.id, language: "en-US", versionId: zhVersion.id }), /CONTENT_VERSION_NOT_FOUND/);
    assert.equal((await versions(payload, en.id)).length, startCount);
    assert.deepEqual(await publicArticles(payload, enQuery), enUpdatedView);
    await restoreDraft(payload, { articleId: article.id, language: "en-US", versionId: enV1.id });
    const restored = await versions(payload, en.id);
    assert.equal(restored.length, startCount + 1);
    assert.notEqual(restored[0].id, enV1.id);
    assert.equal(restored[0].version._status, "draft");
    assert.equal(restored[0].version.slug, "welcome");
    assert.equal(restored[0].version.title, "Hello");
    assert.equal(restored[0].version.category, news.id);
    assert.equal(restored[0].version.cover, cover1.id);
    assert.deepEqual((await version(payload, enV1.id)).version, enV1.version);
    assert.deepEqual(await publicArticles(payload, enQuery), enUpdatedView);
    assert.deepEqual(await publicArticles(payload, zhQuery), zhView);
    pass("指定历史版本恢复为新草稿", "Mosaic 先校验版本属于指定文章与语言，再用 Local API 创建新草稿；历史源和当前公开版均未改变");

    const nativeRestore = id => payload.restoreVersion({ collection: TRANSLATIONS, ...checkedLocale("en-US"), id, depth: 0, draft: true });
    await nativeRestore(enV1.id);
    assert.deepEqual(await publicArticles(payload, enQuery), [enPublished]);
    await nativeRestore(enDraft.id);
    assert.deepEqual(await publicArticles(payload, enQuery), []);
    assert.deepEqual(await publicArticles(payload, zhQuery), zhView);
    finding("裸 Local API 恢复不能保证草稿隔离", "即使传 draft:true，恢复已发布版本仍改变公开内容，恢复草稿版本则撤下该英文文档");
    await update(TRANSLATIONS, en.id, { ...enUpdate, _status: "published" });

    const extra = await create(ARTICLES, { key: "native-unpublish-probe" });
    const extraDoc = await create(TRANSLATIONS, { ...enFields, article: extra.id, slug: "native-unpublish", _status: "published" });
    const [extraVersion] = await versions(payload, extraDoc.id);
    await update(TRANSLATIONS, extraDoc.id, { _status: "draft" }, "en-US", { unpublishAllLocales: true });
    assert.deepEqual(await publicArticles(payload, { articleId: extra.id, locale: "en-US" }), []);
    const afterFlagUnpublish = await versions(payload, extraDoc.id);
    assert.deepEqual(afterFlagUnpublish.map(entry => entry.id), [extraVersion.id]);
    assert.equal(afterFlagUnpublish[0].version._status, "draft");
    assert.equal(extraVersion.version._status, "published");
    finding("原生全量撤下会原地改历史", "unpublishAllLocales:true 把同一个历史版本 ID 的状态从 published 改为 draft");

    const beforeUnpublish = await versions(payload, en.id);
    await update(TRANSLATIONS, en.id, { _status: "draft" }, "en-US", { draft: false, publishAllLocales: false });
    const afterUnpublish = await versions(payload, en.id);
    assert.equal(afterUnpublish.length, beforeUnpublish.length + 1);
    assert.equal(afterUnpublish[0].version._status, "draft");
    assert.deepEqual(afterUnpublish.slice(1).map(entry => entry.version), beforeUnpublish.map(entry => entry.version));
    assert.deepEqual(await publicArticles(payload, enQuery), []);
    assert.deepEqual(await publicArticles(payload, { ...enQuery, slug: "latest-welcome", categoryId: guides.id }), []);
    assert.deepEqual(await publicArticles(payload, zhQuery), zhView);
    assert.deepEqual((await observer.query("select language, _status from native_translations where article_id = $1 order by language", [article.id])).rows,
        [{ language: "en-US", _status: "draft" }, { language: "zh-CN", _status: "published" }]);
    pass("按语言撤下且保留历史", "显式更新单文档 _status 追加一个历史版本；只影响英语列表/详情，中文主表状态与公开内容保持");

    await update(TRANSLATIONS, en.id, { ...enUpdate, _status: "published" });
    return { article, en, zh, enV2, enQuery, zhQuery, enUpdatedView, zhView, enUpdate };
}

async function optionalColumns(observer) {
    return (await observer.query(`select table_name, column_name, is_nullable from information_schema.columns
        where table_schema = 'public' and (table_name, column_name) in
        (('native_translations', 'subtitle'), ('_native_translations_v', 'version_subtitle')) order by table_name`)).rows;
}

export async function verifyNativeContent({ connectionString, observer }) {
    const migrationNames = async () => (await observer.query("select name from payload_migrations order by name")).rows.map(row => row.name);
    const initial = await namedMigration(INITIAL, "./payload-native-content.sql");
    const addSubtitle = await namedMigration(ADD_SUBTITLE, "./payload-native-content-subtitle.sql");
    const open = (key, optionalField = false) => getPayload({ key, config: nativeContentConfig({
        connectionString, migrationDir, migrations: optionalField ? [initial, addSubtitle] : [initial], optionalField,
    }) });

    assert.equal((await observer.query("select to_regclass('public.payload_migrations') as value")).rows[0].value, null);
    const first = await open("native-content-v1");
    let fixtures;
    let versionsBefore;
    try {
        assert.deepEqual(await migrationNames(), [INITIAL]);
        assert.deepEqual(await optionalColumns(observer), []);
        fixtures = await exerciseNativeContent(first, observer);
        versionsBefore = await versions(first, fixtures.en.id);
    } finally {
        await close(first);
    }

    const second = await open("native-content-v2", true);
    try {
        const { article, en, enV2, enQuery, zhQuery, enUpdatedView, zhView, enUpdate } = fixtures;
        assert.deepEqual(await migrationNames(), [INITIAL, ADD_SUBTITLE]);
        assert.deepEqual(await optionalColumns(observer), [
            { table_name: "_native_translations_v", column_name: "version_subtitle", is_nullable: "YES" },
            { table_name: "native_translations", column_name: "subtitle", is_nullable: "YES" },
        ]);
        assert.deepEqual(await publicArticles(second, enQuery, true), enUpdatedView.map(item => ({ ...item, subtitle: null })));
        assert.deepEqual(await publicArticles(second, zhQuery, true), zhView.map(item => ({ ...item, subtitle: null })));
        assert.deepEqual((await versions(second, en.id)).map(entry => entry.id), versionsBefore.map(entry => entry.id));
        assert.equal((await version(second, enV2.id)).version.title, "Welcome back");

        const subtitle = "Added later";
        const update = (data, draft) => second.update({ collection: TRANSLATIONS, id: en.id,
            ...checkedLocale("en-US"), depth: 0, data, draft });
        await update({ subtitle }, true);
        assert.deepEqual(await publicArticles(second, enQuery, true), enUpdatedView.map(item => ({ ...item, subtitle: null })));
        assert.equal((await versions(second, en.id))[0].version.subtitle, subtitle);
        await update({ ...enUpdate, subtitle, _status: "published" }, false);
        assert.deepEqual(await publicArticles(second, enQuery, true), enUpdatedView.map(item => ({ ...item, subtitle })));

        await restoreDraft(second, { articleId: article.id, language: "en-US", versionId: enV2.id, optionalField: true });
        assert.equal((await versions(second, en.id))[0].version.subtitle ?? null, null);
        assert.deepEqual(await publicArticles(second, enQuery, true), enUpdatedView.map(item => ({ ...item, subtitle })));
        pass("显式添加可选字段", "关闭自动推送；既有发布后运行第二条迁移，主表和版本表均加 nullable 字段，旧内容和版本 ID 保持，可继续保存、发布和恢复");
    } finally {
        await close(second);
    }

    const reopened = await open("native-content-v2-reopen", true);
    try {
        assert.deepEqual(await migrationNames(), [INITIAL, ADD_SUBTITLE]);
        assert.equal((await publicArticles(reopened, fixtures.enQuery, true))[0].subtitle, "Added later");
        assert.equal((await publicArticles(reopened, fixtures.zhQuery, true))[0].title, "你好");
        pass("重启读回及迁移记录", "已发布内容仍可读，两个迁移各记一次");
    } finally {
        await close(reopened);
    }
}

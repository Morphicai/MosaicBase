import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { createLocalReq, getPayload } from "payload";
import { sql } from "@payloadcms/db-postgres";
import { ARTICLES, ASSETS, CATEGORIES, nativeContentConfig, TRANSLATIONS } from "./payload-native-content-config.mjs";
import { claimMediaDeletion, ConsistencyError, lockPublicMedia, markReady, registerPending, resumeMediaDeletion,
    saveMediaReference, withPgTransaction } from "./payload-content-consistency-media.mjs";

const EN = "en-US";
const ZH = "zh-CN";
const pass = (label, details) => console.log(`PASS ${label} — ${details}`);
const hasError = (code, status) => error => error.code === code && error.status === status;
const txnQuery = transaction => (statement, values = []) => {
    const chunks = statement.split(/\$(\d+)/).map((piece, index) => index % 2 ? sql`${values[Number(piece) - 1]}` : sql.raw(piece));
    return transaction.execute(sql.join(chunks));
};

async function withPayloadTransaction(payload, locale, action, options) {
    const req = await createLocalReq({ locale, fallbackLocale: false }, payload);
    const transactionID = await payload.db.beginTransaction(options);
    req.transactionID = transactionID;
    try {
        // Pin the real adapter session. Falling back to the pool would split locks from Local API writes.
        const transaction = payload.db.sessions[transactionID]?.db;
        assert.ok(transaction, "Payload PostgreSQL transaction is required for the guard");
        const result = await action({ req, query: txnQuery(transaction) });
        await payload.db.commitTransaction(transactionID);
        return result;
    } catch (error) {
        await payload.db.rollbackTransaction(transactionID);
        throw error;
    }
}

async function latestVersion(payload, translationId, req) {
    const { docs: [version] } = await payload.findVersions({ collection: TRANSLATIONS, req, depth: 0,
        where: { parent: { equals: translationId } }, limit: 1, sort: "-id" });
    return version;
}

async function seedContext(payload) {
    const media = await payload.create({ collection: ASSETS, data: { url: "/fixture.svg", internalKey: "synthetic-data" } });
    const category = await payload.create({ collection: CATEGORIES, data: { slug: "news", label: "News" } });
    return { cover: media.id, category: category.id };
}

async function seedArticle(payload, context, key, languages) {
    const article = await payload.create({ collection: ARTICLES, data: { key } });
    await payload.db.pool.query("insert into consistency_article_access(article_id) values ($1)", [article.id]);
    const translations = {};
    for (const language of languages) {
        translations[language] = await payload.create({ collection: TRANSLATIONS, locale: language, fallbackLocale: false, draft: true, depth: 0,
            data: { article: article.id, language, slug: key, title: `${key} seed ${language}`, body: `Body ${key} ${language}`, ...context } });
    }
    return { id: article.id, translations };
}

async function policyRow(query, locale, lock = "") {
    const { rows: [policy] } = await query(`select enabled, revision from consistency_languages where code = $1 ${lock}`, [locale]);
    if (!policy) throw new ConsistencyError("LANGUAGE_UNKNOWN", 404);
    return policy;
}

// Reads content and locale policy together. Payload's single main _status is authoritative.
const LIVE = `select t.id, t.article_id, t.title, t.language,
    (select v.id from _native_translations_v v
     where v.parent_id = t.id and v.version__status = 'published' order by v.id desc limit 1) as version_id
    from native_translations t join consistency_languages l on l.code = t.language::text
    where l.enabled and t._status = 'published'`;

async function readLive(query, articleId, locale) {
    const { rows: [row] } = await query(`${LIVE} and t.article_id = $1 and t.language::text = $2`, [articleId, locale]);
    return row ?? null;
}

async function publish(payload, translation, title, beforeCommit) {
    const { id, language } = translation;
    return withPayloadTransaction(payload, language, async ({ req, query }) => {
        if (!(await policyRow(query, language, "for update")).enabled) throw new ConsistencyError("LANGUAGE_DISABLED", 409);
        await payload.update({ collection: TRANSLATIONS, id, req, draft: false, data: { title, _status: "published" } });
        const latest = await latestVersion(payload, id, req);
        assert.equal(latest.version._status, "published");
        await query("update consistency_languages set revision = revision + 1 where code = $1", [language]);
        await beforeCommit?.(query, latest.id);
        return latest;
    });
}

async function disableImpact(query, locale, lock) {
    const { revision } = await policyRow(query, locale, lock);
    const { rows } = await query(`${LIVE} and t.language::text = $1 order by t.id`, [locale]);
    return { revision, affected: rows.map(({ id, version_id }) => ({ id, versionId: version_id })) };
}

async function previewDisable(payload, locale) {
    return withPayloadTransaction(payload, locale, ({ query }) => disableImpact(query, locale, "for share"));
}

async function disableLocale(payload, locale, confirmation, beforeCommit) {
    return withPayloadTransaction(payload, locale, async ({ query }) => {
        const current = await disableImpact(query, locale, "for update");
        if (JSON.stringify(current) !== JSON.stringify(confirmation)) throw new ConsistencyError("LANGUAGE_IMPACT_CHANGED", 409);
        await query("update consistency_languages set enabled = false, revision = revision + 1 where code = $1", [locale]);
        await beforeCommit?.();
    });
}

async function race(observer, actor, first, second) {
    const locked = Promise.withResolvers();
    const released = Promise.withResolvers();
    const firstRun = first(async () => { locked.resolve(); await released.promise; });
    // Incorporate errors in both branches so a failed assertion cannot leave a checked-out session.
    let secondRun;
    try {
        await Promise.race([locked.promise, firstRun.then(() => { throw new Error("First operation did not acquire the barrier"); })]);
        secondRun = Promise.allSettled([second()]);
        let waiting = false;
        for (let attempt = 0; attempt < 150 && !waiting; attempt++) {
            const { rows: [state] } = await observer.query(`select exists (
                select from pg_stat_activity where application_name = $1 and cardinality(pg_blocking_pids(pid)) > 0
            ) as waiting`, [actor]);
            waiting = state.waiting;
            if (!waiting) await delay(25);
        }
        assert.ok(waiting, `PostgreSQL never observed ${actor} waiting on a lock`);
    } finally {
        released.resolve();
        await firstRun;
        await secondRun;
    }
    return (await secondRun)[0];
}

async function verifyLanguage({ first, second, observer, context }) {
    const query = observer.query.bind(observer);
    const article = await seedArticle(first, context, "language-race", [EN, ZH]);
    const en = article.translations[EN];
    await publish(first, en, "English first release");
    await publish(first, article.translations[ZH], "Chinese first release");
    const before = await previewDisable(first, EN);
    const zh = await readLive(query, article.id, ZH);
    assert.equal(before.affected.length, 1);

    const stale = await race(observer, "consistency_b",
        barrier => publish(first, en, "English replacement", barrier),
        () => disableLocale(second, EN, before));
    assert.equal(stale.status, "rejected");
    assert.ok(hasError("LANGUAGE_IMPACT_CHANGED", 409)(stale.reason));
    const updated = await previewDisable(first, EN);
    assert.equal(updated.affected.length, before.affected.length);
    assert.notEqual(updated.affected[0].versionId, before.affected[0].versionId);
    assert.equal((await readLive(query, article.id, EN)).title, "English replacement");
    assert.deepEqual(await readLive(query, article.id, ZH), zh);
    pass("发布先提交", "第二个连接确认等待同一语言行；发布换版但不改篇数，上一份禁用确认被拒绝");

    const lastVersion = (await latestVersion(first, en.id)).id;
    const blocked = await race(observer, "consistency_b",
        barrier => disableLocale(first, EN, updated, barrier),
        () => publish(second, en, "Must not publish"));
    assert.equal(blocked.status, "rejected");
    assert.ok(hasError("LANGUAGE_DISABLED", 409)(blocked.reason));
    assert.equal(await readLive(query, article.id, EN), null);
    assert.equal((await latestVersion(first, en.id)).id, lastVersion);
    assert.deepEqual(await readLive(query, article.id, ZH), zh);
    pass("禁用先提交", "第二个连接的新发布被拒绝且没有创建版本，只有禁用语言退出公开结果");
    await observer.query("update consistency_languages set enabled = true, revision = revision + 1 where code = $1", [EN]);
}

async function assertPermitted(query, articleId) {
    const { rows: [access] } = await query("select permitted from consistency_article_access where article_id = $1", [articleId]);
    if (!access?.permitted) throw new ConsistencyError("PREVIEW_ACCESS_REVOKED", 403);
}

async function requireVersion(payload, id, req) {
    const version = await payload.findVersionByID({ collection: TRANSLATIONS, id, req, depth: 0, disableErrors: true });
    if (!version) throw new ConsistencyError("PREVIEW_VERSION_EXPIRED", 410);
    return version;
}

async function mediaForVersion(query, versionId) {
    const { rows } = await query(`select r.media_id, m.state, m.visibility from consistency_media_refs r
        join consistency_media m on m.id = r.media_id where r.version_id = $1 order by r.media_id`, [versionId]);
    if (rows.some(file => file.state !== "ready" || file.visibility !== "public")) throw new ConsistencyError("PREVIEW_MEDIA_DENIED", 403);
    return rows.map(file => file.media_id);
}

async function issuePreview(payload, sourceVersionId, locale) {
    return withPayloadTransaction(payload, locale, async ({ req, query }) => {
        const source = (await requireVersion(payload, sourceVersionId, req)).version;
        if (source.language !== locale) throw new ConsistencyError("PREVIEW_NOT_FOUND", 404);
        await assertPermitted(query, source.article);
        const media = await mediaForVersion(query, sourceVersionId);
        const { rows } = await query("select path, target_article_id from consistency_direct_refs where source_version_id = $1 order by path", [sourceVersionId]);
        const direct = [];
        for (const { path, target_article_id: articleId } of rows) {
            await assertPermitted(query, articleId);
            const target = await readLive(query, articleId, locale) ?? (locale === EN ? await readLive(query, articleId, ZH) : null);
            direct.push({ path, articleId, actualLocale: target?.language ?? null, versionId: target?.version_id ?? null,
                media: target ? await mediaForVersion(query, target.version_id) : [] });
        }
        const token = randomUUID();
        await query("insert into consistency_previews(token, requested_locale, source_version_id, sources) values ($1, $2, $3, $4::jsonb)",
            [token, locale, sourceVersionId, JSON.stringify({ sourceArticleId: source.article, media, direct })]);
        return token;
    }, { isolationLevel: "repeatable read" });
}

async function viewPreview(payload, token, locale) {
    return withPayloadTransaction(payload, locale, async ({ req, query }) => {
        const { rows: [preview] } = await query("select source_version_id, sources from consistency_previews where token = $1 and requested_locale = $2", [token, locale]);
        if (!preview) throw new ConsistencyError("PREVIEW_NOT_FOUND", 404);
        const { sourceArticleId, media, direct } = preview.sources;
        await assertPermitted(query, sourceArticleId);
        const { version: source } = await requireVersion(payload, preview.source_version_id, req);
        assert.deepEqual(await mediaForVersion(query, preview.source_version_id), media);
        const targets = [];
        for (const dependency of direct) {
            const { path, versionId, articleId, actualLocale } = dependency;
            if (!versionId) {
                targets.push({ path, actualLocale: null, title: null, media: [] });
                continue;
            }
            await assertPermitted(query, articleId);
            const { version: target } = await requireVersion(payload, versionId, req);
            assert.deepEqual(await mediaForVersion(query, versionId), dependency.media);
            targets.push({ path, actualLocale, title: target.title, media: dependency.media });
        }
        return { title: source.title, body: source.body, media, targets };
    }, { isolationLevel: "repeatable read" });
}

async function removeHistory(payload, versionId) {
    return withPayloadTransaction(payload, EN, async ({ req, query }) => {
        const { version } = await requireVersion(payload, versionId, req);
        await policyRow(query, version.language, "for update");
        const { rows: [current] } = await query(`select v.id from _native_translations_v v
            join native_translations t on t.id = v.parent_id
            where t.article_id = $1 and t.language::text = $2 and t._status = 'published' and v.version__status = 'published'
            order by v.id desc limit 1`, [version.article, version.language]);
        if (current?.id === versionId) throw new ConsistencyError("CURRENT_PUBLIC_VERSION", 409);
        await payload.db.deleteVersions({ collection: TRANSLATIONS, req, where: { id: { equals: versionId } } });
    });
}

async function saveDraft(payload, translation, title, onWrite) {
    return withPayloadTransaction(payload, translation.language, async ({ req, query }) => {
        await payload.update({ collection: TRANSLATIONS, id: translation.id, req, draft: true, data: { title } });
        const latest = await latestVersion(payload, translation.id, req);
        await onWrite?.(query, latest.id);
        return latest;
    });
}

async function withdraw(payload, translation) {
    return withPayloadTransaction(payload, translation.language, async ({ req, query }) => {
        await policyRow(query, translation.language, "for update");
        await payload.update({ collection: TRANSLATIONS, id: translation.id, req, draft: false,
            publishAllLocales: false, data: { _status: "draft" } });
        await query("update consistency_languages set revision = revision + 1 where code = $1", [translation.language]);
    });
}

async function prepareMedia(query, byteRoot, id, visibility = "public", complete = true) {
    const storageKey = `${id}.bin`;
    const bytes = Buffer.from(`fixture ${id}\u0000\u00ff`, "latin1");
    await registerPending(query, { id, visibility, storageKey });
    if (complete) {
        await writeFile(join(byteRoot, storageKey), bytes);
        assert.deepEqual(await readFile(join(byteRoot, storageKey)), bytes);
        await markReady(query, id);
    }
    return { id, storageKey, bytes };
}

async function verifyPreview({ first, second, observer, context, byteRoot }) {
    const query = observer.query.bind(observer);
    const source = await seedArticle(first, context, "preview-source", [EN]);
    const fallback = await seedArticle(first, context, "preview-fallback", [ZH, EN]);
    const exact = await seedArticle(first, context, "preview-exact", [EN]);
    const missing = await seedArticle(first, context, "preview-missing", [EN]);
    const nested = await seedArticle(first, context, "preview-nested", [EN]);
    const sourceLive = await publish(first, source.translations[EN], "Source public");
    const sourceMedia = await prepareMedia(query, byteRoot, "preview-source-v1-media");
    const directMedia = await prepareMedia(query, byteRoot, "preview-target-v1-media");
    const fallbackV1 = await publish(first, fallback.translations[ZH], "Chinese fallback V1",
        (txn, versionId) => saveMediaReference(txn, { mediaId: directMedia.id, versionId }));
    await publish(first, exact.translations[EN], "Exact English V1");
    await publish(first, nested.translations[EN], "Second hop must never expand");
    await query("insert into consistency_direct_refs(source_version_id,path,target_article_id) values ($1, $2, $3)",
        [fallbackV1.id, "nested[0].secondHop", nested.id]);

    const edges = [["blocks[0].ref", fallback.id], ["blocks[1].text[0].ref", exact.id], ["blocks[2].ref", missing.id]];
    const insertEdges = async (txn, sourceVersionId) => {
        for (const [path, articleId] of edges) {
            await txn("insert into consistency_direct_refs(source_version_id,path,target_article_id) values ($1, $2, $3)",
                [sourceVersionId, path, articleId]);
        }
    };
    const sourceV1 = await saveDraft(first, source.translations[EN], "Locked source draft", async (txn, versionId) => {
        await insertEdges(txn, versionId);
        await saveMediaReference(txn, { mediaId: sourceMedia.id, versionId });
    });
    await assert.rejects(issuePreview(first, sourceV1.id, ZH), hasError("PREVIEW_NOT_FOUND", 404));
    const token = await issuePreview(first, sourceV1.id, EN);
    const before = await viewPreview(second, token, EN);
    await assert.rejects(viewPreview(second, token, ZH), hasError("PREVIEW_NOT_FOUND", 404));
    assert.deepEqual(before, { title: "Locked source draft", body: "Body preview-source en-US", media: [sourceMedia.id], targets: [
        { path: "blocks[0].ref", actualLocale: ZH, title: "Chinese fallback V1", media: [directMedia.id] },
        { path: "blocks[1].text[0].ref", actualLocale: EN, title: "Exact English V1", media: [] },
        { path: "blocks[2].ref", actualLocale: null, title: null, media: [] },
    ] });

    await saveDraft(first, source.translations[EN], "Unrelated source draft", insertEdges);
    await publish(first, fallback.translations[ZH], "Chinese fallback V2");
    const fallbackEn = await publish(first, fallback.translations[EN], "English now exists");
    await publish(first, exact.translations[EN], "Exact English V2");
    await publish(first, missing.translations[EN], "Formerly missing target now exists");
    assert.deepEqual(await viewPreview(second, token, EN), before);
    assert.equal((await readLive(query, fallback.id, EN)).title, "English now exists");
    assert.equal((await readLive(query, source.id, EN)).title, "Source public");
    await withdraw(first, fallback.translations[ZH]);
    assert.equal(await readLive(query, fallback.id, ZH), null);
    assert.deepEqual(await viewPreview(second, token, EN), before);
    pass("固定预览与直接依赖", "链接绑定请求语言、源草稿、直接目标版本、媒体身份、实际语言、回退和缺失；后续改动不漂移，第二跳未展开");

    await query("update consistency_article_access set permitted = false where article_id = $1", [fallback.id]);
    await assert.rejects(viewPreview(second, token, EN), hasError("PREVIEW_ACCESS_REVOKED", 403));
    await query("update consistency_article_access set permitted = true where article_id = $1", [fallback.id]);
    assert.deepEqual(await viewPreview(second, token, EN), before);
    await query("update consistency_article_access set permitted = false where article_id = $1", [source.id]);
    await assert.rejects(viewPreview(second, token, EN), hasError("PREVIEW_ACCESS_REVOKED", 403));
    await query("update consistency_article_access set permitted = true where article_id = $1", [source.id]);
    pass("固定预览检查当前权限", "源文章或实际渲染目标撤权后，旧预览请求返回 403，未返回当前内容");

    await assert.rejects(removeHistory(first, sourceLive.id), hasError("CURRENT_PUBLIC_VERSION", 409));
    await assert.rejects(removeHistory(first, fallbackEn.id), hasError("CURRENT_PUBLIC_VERSION", 409));
    const newerToken = await issuePreview(first, sourceV1.id, EN);
    await removeHistory(first, fallbackV1.id);
    await assert.rejects(viewPreview(second, token, EN), hasError("PREVIEW_VERSION_EXPIRED", 410));
    assert.equal((await viewPreview(second, newerToken, EN)).targets[0].title, "English now exists");
    await removeHistory(first, sourceV1.id);
    await assert.rejects(viewPreview(second, newerToken, EN), hasError("PREVIEW_VERSION_EXPIRED", 410));
    assert.equal((await readLive(query, source.id, EN)).version_id, sourceLive.id);
    assert.equal((await readLive(query, fallback.id, EN)).version_id, fallbackEn.id);
    pass("固定预览目标或源被清理", "历史依赖或源被清理后，旧链接返回 410；现用版本不能清理，在线读取继续可用");
}

async function saveWithMedia(payload, translation, mediaId, title, beforeCommit) {
    return withPayloadTransaction(payload, translation.language, async ({ req, query }) => {
        await lockPublicMedia(query, mediaId);
        await payload.update({ collection: TRANSLATIONS, id: translation.id, req, draft: true, data: { title } });
        const { id: versionId } = await latestVersion(payload, translation.id, req);
        await saveMediaReference(query, { mediaId, versionId });
        await beforeCommit?.();
        return versionId;
    });
}

async function mediaRow(query, id) {
    const { rows: [media] } = await query("select state, failed_attempts from consistency_media where id = $1", [id]);
    return media;
}

async function verifyMedia({ first, second, observer, context, byteRoot }) {
    const query = observer.query.bind(observer);
    const article = await seedArticle(first, context, "media-race", [EN]);
    const translation = article.translations[EN];
    const startingVersion = (await latestVersion(first, translation.id)).id;
    const pending = await prepareMedia(query, byteRoot, "unconfirmed-upload", "public", false);
    const privateFile = await prepareMedia(query, byteRoot, "member-upload", "private");
    await assert.rejects(saveWithMedia(first, translation, pending.id, "Invalid"), hasError("MEDIA_NOT_READY", 409));
    await assert.rejects(saveWithMedia(first, translation, privateFile.id, "Invalid"), hasError("MEDIA_NOT_PUBLIC", 403));
    await assert.rejects(saveWithMedia(first, translation, "no-such-file", "Invalid"), hasError("MEDIA_NOT_FOUND", 404));
    assert.equal((await latestVersion(first, translation.id)).id, startingVersion);
    pass("媒体引用先验证状态和可见性", "未完成上传、私有媒体和未登记媒体均不能写入公开媒体引用，也未创建新内容版本");

    const atomic = await prepareMedia(query, byteRoot, "atomic-reference");
    await assert.rejects(saveWithMedia(first, translation, atomic.id, "Rollback this version", () => {
        throw new Error("INJECTED_CONTENT_FAILURE");
    }), /INJECTED_CONTENT_FAILURE/);
    assert.equal((await latestVersion(second, translation.id)).id, startingVersion);
    const { rowCount: noPartials } = await observer.query("select 1 from consistency_media_refs where media_id = $1", [atomic.id]);
    assert.equal(noPartials, 0);

    const referenceWins = await prepareMedia(query, byteRoot, "reference-wins");
    const deletionRejected = await race(observer, "consistency_b",
        barrier => saveWithMedia(first, translation, referenceWins.id, "Reference saved", barrier),
        () => withPgTransaction(second.db.pool, txn => claimMediaDeletion(txn, referenceWins.id)));
    assert.equal(deletionRejected.status, "rejected");
    assert.ok(hasError("MEDIA_REFERENCED", 409)(deletionRejected.reason));
    const versionBeforeDelete = (await latestVersion(first, translation.id)).id;
    assert.deepEqual((await observer.query("select version_id from consistency_media_refs where media_id = $1", [referenceWins.id])).rows,
        [{ version_id: versionBeforeDelete }]);
    assert.deepEqual(await readFile(join(byteRoot, referenceWins.storageKey)), referenceWins.bytes);
    pass("媒体引用先提交", "真实 PostgreSQL 锁等待后删除被拒；版本与引用同事务，注入提交前失败时两者均回滚");

    const deleteWins = await prepareMedia(query, byteRoot, "delete-wins");
    let providerCalls = 0;
    const rejectUncommittedRemoval = async () => {
        providerCalls++;
        throw new Error("Provider must not be called until deletion has committed");
    };
    await assert.rejects(resumeMediaDeletion(second.db.pool, deleteWins.id, rejectUncommittedRemoval), hasError("MEDIA_DELETION_NOT_CONFIRMED", 409));
    const referenceRejected = await race(observer, "consistency_b", barrier => withPgTransaction(first.db.pool, async txn => {
        assert.equal(await claimMediaDeletion(txn, deleteWins.id), "deleting");
        await assert.rejects(resumeMediaDeletion(second.db.pool, deleteWins.id, rejectUncommittedRemoval), hasError("MEDIA_DELETION_NOT_CONFIRMED", 409));
        await barrier();
    }), () => saveWithMedia(second, translation, deleteWins.id, "Must be refused"));
    assert.equal(providerCalls, 0);
    assert.equal(referenceRejected.status, "rejected");
    assert.ok(hasError("MEDIA_NOT_READY", 409)(referenceRejected.reason));
    assert.equal((await latestVersion(first, translation.id)).id, versionBeforeDelete);
    assert.deepEqual(await mediaRow(query, deleteWins.id), { state: "deleting", failed_attempts: 0 });
    const { rowCount: noDangling } = await observer.query("select 1 from consistency_media_refs where media_id = $1", [deleteWins.id]);
    assert.equal(noDangling, 0);
    pass("媒体删除先提交", "标记 deleting 后新引用被拒；提交确认前不会调用供应商，失败方没有写版本或引用");

    const failedRead = { query: async () => { throw new Error("INJECTED_CONTENT_DB_UNAVAILABLE"); } };
    await assert.rejects(resumeMediaDeletion(failedRead, deleteWins.id, rejectUncommittedRemoval), /INJECTED_CONTENT_DB_UNAVAILABLE/);
    assert.equal(providerCalls, 0);
    await assert.rejects(resumeMediaDeletion(first.db.pool, deleteWins.id, async key => {
        const visible = await withPgTransaction(second.db.pool, async txn => (await txn(
            "select state from consistency_media where id = $1 for update nowait", [deleteWins.id])).rows[0]);
        assert.deepEqual(visible, { state: "deleting" });
        assert.deepEqual(await readFile(join(byteRoot, key)), deleteWins.bytes);
        throw new Error("INJECTED_PROVIDER_FAILURE");
    }), /INJECTED_PROVIDER_FAILURE/);
    assert.deepEqual(await mediaRow(query, deleteWins.id), { state: "deleting", failed_attempts: 1 });
    assert.deepEqual(await readFile(join(byteRoot, deleteWins.storageKey)), deleteWins.bytes);
    assert.equal((await latestVersion(second, translation.id)).id, versionBeforeDelete);
    pass("删除提供方失败可恢复", "观察连接可立即取得媒体锁，确认外部 I/O 在事务之后；供应商失败保留持久 deleting 标记与本地字节");
    return { deleteWins, referenceWins, translation, versionBeforeDelete };
}

async function namedMigration(name, file) {
    const content = await readFile(new URL(file, import.meta.url), "utf8");
    return { name, up: ({ db }) => db.execute(sql.raw(content)) };
}

async function close(payload) {
    const { pool } = payload.db;
    try { await payload.destroy(); } finally { await pool.end(); }
}

export async function verifyContentConsistency({ connectionString, observer, byteRoot }) {
    const migrations = [await namedMigration("20261125_000000_native_content", "./payload-native-content.sql"),
        await namedMigration("20261125_000001_content_consistency", "./payload-content-consistency.sql")];
    const open = applicationName => getPayload({ key: applicationName, config: nativeContentConfig({
        connectionString: `${connectionString}?application_name=${applicationName}`,
        migrationDir: fileURLToPath(new URL("./", import.meta.url)), migrations,
    }) });
    const first = await open("consistency_a");
    let second;
    let media;
    try {
        second = await open("consistency_b");
        const context = await seedContext(first);
        const fixture = { first, second, observer, context, byteRoot };
        await verifyLanguage(fixture);
        await verifyPreview(fixture);
        media = await verifyMedia(fixture);
    } finally {
        await Promise.all([close(first), second && close(second)]);
    }

    const reopened = await open("consistency_restart");
    try {
        const { deleteWins, referenceWins, translation, versionBeforeDelete } = media;
        const query = observer.query.bind(observer);
        assert.deepEqual(await mediaRow(query, deleteWins.id), { state: "deleting", failed_attempts: 1 });
        await assert.rejects(saveWithMedia(reopened, translation, deleteWins.id, "New processes must refuse"), hasError("MEDIA_NOT_READY", 409));
        const removeFile = key => rm(join(byteRoot, key), { force: true });
        assert.equal(await resumeMediaDeletion(reopened.db.pool, deleteWins.id, removeFile), "deleted");
        await assert.rejects(readFile(join(byteRoot, deleteWins.storageKey)), error => error.code === "ENOENT");
        assert.equal(await resumeMediaDeletion(reopened.db.pool, deleteWins.id, () => assert.fail("Completed operation was replayed")), "deleted");
        assert.deepEqual(await readFile(join(byteRoot, referenceWins.storageKey)), referenceWins.bytes);
        assert.equal((await latestVersion(reopened, translation.id)).id, versionBeforeDelete);
        assert.equal((await observer.query("select 1 from consistency_media_refs where media_id = $1", [deleteWins.id])).rowCount, 0);
        pass("重启恢复同一删除", "关闭两个原连接池，重开后继续拒绝新引用；清除本地字节并记录结果，已成功引用的媒体保持可读");
    } finally {
        await close(reopened);
    }
}

import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import { createRequire } from "node:module";

// Invoke with the real Core /api origin, an isolated Setup administrator, and that process's preview secret.
export async function verifyPayloadArticles(origin, token, previewSecret) {
    const en = "en-US", zh = "zh-CN", second = "ja-JP", third = "sr-Latn";
    const heading = "Payload first stage article";
    const categoryCode = "payload-acceptance", slug = "payload-first-stage", targetSlug = "payload-japanese";
    const path = `/public/articles/slug/${slug}`;
    const call = async (method, path, data, expected = 200, auth = token) => {
        const headers = auth ? { Authorization: `Bearer ${auth}` } : {};
        const form = data instanceof FormData;
        if (data && !form) headers["Content-Type"] = "application/json";
        const response = await fetch(origin + path, { method, headers, body: data ? form ? data : JSON.stringify(data) : undefined,
            signal: AbortSignal.timeout(15000) });
        const result = await response.json();
        assert.equal(response.status, expected, `${method} ${path.split("?")[0]}: HTTP ${response.status} ${result.message || result.msg || ""}`);
        if (response.ok) assert.equal(result.code, 200, `${method} ${path.split("?")[0]} business status`);
        return result.data;
    };
    const read = (language, expected = 200, url = path) => call("GET", `${url}?language=${language}`, undefined, expected, null);
    const mutate = (method, destination, current, fields = {}, expected = method === "POST" ? 201 : 200) => call(method, destination,
        { commandId: randomUUID(), expectedRevision: current.editRevision, ...fields }, expected);
    const adminActorId = String((await call("GET", "/user/me")).id);
    const previewPath = (article, actorId = adminActorId) => {
        const data = JSON.stringify({ aud: "article-preview", actorId, articleId: String(article.id), versionId: article.versionId, language: article.language, expiresAt: Date.now() + 60000 });
        const signature = createHmac("sha256", previewSecret).update(data).digest("base64url");
        const signed = `${Buffer.from(data).toString("base64url")}.${signature}`;
        return `/public/articles/preview/${article.id}?language=${article.language}&token=${signed}`;
    };
    const preview = (article, status = 200) => call("GET", previewPath(article), undefined, status, null);
    const publish = (article, status = 201) => mutate("POST", `/article/${article.id}/publish`, article, { versionId: article.versionId }, status);

    const site = await call("GET", "/site");
    await call("PUT", "/site", { config: { ...site.config, enabledLanguages: [...new Set([...site.config.enabledLanguages, en, second, third])] },
        expectedPresentationRevision: site.presentationRevision, expectedPolicyRevision: site.policyRevision });
    await call("POST", "/category", { name: "Anonymous", code: "anonymous" }, 401, null);
    const parent = await call("POST", "/category", { name: "Payload parent", code: `${categoryCode}-parent` }, 201);
    const category = await call("POST", "/category", { name: "Original category", code: categoryCode, parentId: parent.id, config: { maxVersions: 20 } }, 201);
    await call("PUT", `/category/${parent.id}`, { parentId: category.id }, 400);
    const tree = await call("GET", "/category");
    assert.equal(tree.categories.find(item => item.id === parent.id)?.children[0]?.id, category.id);
    assert.equal(tree.categories.find(item => item.code === "blog")?.isBuiltIn, false, "Setup seeds the editable blog category in Payload");

    const sharp = createRequire(import.meta.url)("sharp");
    const image = await sharp({ create: { width: 12, height: 8, channels: 3, background: { r: 30, g: 90, b: 130 } } }).png().toBuffer();
    const upload = new FormData();
    upload.set("file", new Blob([image], { type: "image/png" }), "payload-article.png");
    for (const [key, value] of Object.entries({ accessType: "public", uploadId: randomUUID(), business: "payload-article", purpose: "article-image", needThumbnail: "true" })) upload.set(key, value);
    const [cover] = await call("POST", "/files/upload", upload);
    assert.ok(cover.url, "Upload returns a public media URL");
    const data = { commandId: randomUUID(), title: heading, content: "<p>Original</p>", coverImages: [cover.url], categoryId: category.id, slug, language: en };
    await call("POST", "/article", data, 401, null);
    const draft = await call("POST", "/article", data, 201);
    assert.deepEqual(await call("POST", "/article", data, 201), draft);
    await call("POST", "/article", { ...data, title: "Altered re-use" }, 409);
    await read(en, 404);
    const management = await call("GET", `/article/${draft.id}`);
    assert.equal(management.currentVersion.title, heading);
    const originalPreview = await preview(draft);
    const live = await publish(draft);
    assert.deepEqual(await preview(draft), originalPreview);
    assert.equal((await read(en)).title, heading);
    assert.deepEqual((await read(en)).coverImages, [cover.url]);
    await call("DELETE", `/files/${cover.id}`, undefined, 409);
    assert.equal(live.versionId, live.publishedVersionId);
    const publicPath = `/public/articles?language=${en}&categoryCode=${categoryCode}-parent&keyword=Payload`;
    assert.equal((await call("GET", publicPath, undefined, 200, null)).items[0].id, draft.id);
    assert.equal((await call("GET", `${publicPath}&categoryScope=exact`, undefined, 200, null)).total, 0);
    assert.equal((await call("GET", `/article?language=${en}&translationGroup=${draft.translationGroup}`)).items[0].currentVersion.title, heading);
    console.log("PASS Payload article native writes, idempotency, list, category tree, public reading and media reference protection");

    const translation = await call("POST", `/article/${draft.id}/translations`, { commandId: randomUUID(), language: second, sourceVersionId: live.versionId }, 201);
    const thirdDraft = await call("POST", `/article/${draft.id}/translations`, { commandId: randomUUID(), language: third, sourceVersionId: live.versionId }, 201);
    const chineseDraft = await call("POST", `/article/${draft.id}/translations`, { commandId: randomUUID(), language: zh, sourceVersionId: live.versionId }, 201);
    const ja = await mutate("PUT", `/article/${translation.id}`, translation, { title: "日本語の記事", slug: targetSlug });
    const sr = await mutate("PUT", `/article/${thirdDraft.id}`, thirdDraft, { title: "Članak na srpskom" });
    const chinese = await mutate("PUT", `/article/${chineseDraft.id}`, chineseDraft, { title: "内容引擎验收文章" });
    assert.equal(ja.translationGroup, live.translationGroup);
    assert.equal(sr.translationGroup, live.translationGroup);
    assert.equal((await call("GET", `/article/${draft.id}`)).editRevision, live.editRevision);
    await read(second, 404, `/public/articles/slug/${targetSlug}`);
    await read(zh, 404);
    const japanese = await publish(ja), serbian = await publish(sr);
    await publish(chinese);
    assert.equal((await read(second, 200, `/public/articles/slug/${targetSlug}`)).title, "日本語の記事");
    assert.equal((await read(third)).title, "Članak na srpskom");
    assert.equal((await read(zh)).title, "内容引擎验收文章");
    assert.equal((await read(en)).title, heading);
    assert.deepEqual((await read(en)).translations.map(row => row.language), [second, third, zh]);
    await call("GET", `/article/${japanese.id}/version`, undefined, 401, null);
    assert.equal((await call("GET", `/article/${japanese.id}/version`))[0].id, japanese.versionId);
    console.log("PASS Payload article runtime language publication isolation");

    const updatePath = `/article/${draft.id}`;
    const saved = await mutate("PUT", updatePath, live, { title: "Pinned draft", content: "<p>Pinned</p><script>alert('blocked')</script>" });
    const raced = await Promise.all(["Concurrent A", "Concurrent B"].map(title => fetch(origin + updatePath, { method: "PUT",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ commandId: randomUUID(), expectedRevision: saved.editRevision, title }), signal: AbortSignal.timeout(15000) })));
    assert.deepEqual(raced.map(response => response.status).sort(), [200, 409]);
    const newest = (await raced.find(response => response.ok).json()).data;
    await raced.find(response => !response.ok).body?.cancel();
    await call("PUT", `/category/${category.id}`, { name: "Updated category" });
    const fixed = await preview(saved);
    assert.equal(fixed.title, "Pinned draft");
    assert.equal(fixed.category.name, "Original category");
    assert.doesNotMatch(fixed.content, /<script/);
    const role = await call("POST", "/role", { name: "article-preview" }, 201);
    const { id: readerId } = await call("POST", "/register", { account: "article-preview", password: randomUUID() }, 201);
    await call("PUT", "/user", { id: String(readerId), roleIds: [String(role.id)] });
    await call("PUT", `/role/${role.id}/perms`, { menuCodes: ["platform:content:read"] });
    const readerPreview = previewPath(saved, String(readerId));
    const previewResponse = await fetch(origin + readerPreview, { signal: AbortSignal.timeout(15000) });
    assert.equal(previewResponse.status, 200);
    assert.equal(previewResponse.headers.get("cache-control"), "private, no-store");
    assert.equal((await previewResponse.json()).data.title, "Pinned draft");
    await call("PUT", `/role/${role.id}/perms`, { menuCodes: ["platform:role:read"] });
    await call("GET", readerPreview, undefined, 403, null);
    assert.equal((await read(en)).title, heading);
    assert.equal((await read(en)).category.name, "Updated category");
    await mutate("DELETE", `${updatePath}/version/${live.publishedVersionId}`, newest, {}, 409);
    const reverted = await mutate("POST", `${updatePath}/version/${saved.versionId}/revert`, newest);
    assert.equal((await call("GET", updatePath)).currentVersion.title, "Pinned draft");
    const cleaned = await mutate("DELETE", `${updatePath}/version/${saved.versionId}`, reverted);
    await preview(saved, 410);
    assert.equal((await read(en)).title, heading);
    const final = await publish(cleaned);
    assert.equal((await read(en)).title, "Pinned draft");
    const archived = await mutate("POST", `/article/${japanese.id}/archive`, japanese);
    assert.equal(archived.status, "archived");
    await read(second, 404, `/public/articles/slug/${targetSlug}`);
    assert.equal((await read(third)).id, serbian.id);
    await call("DELETE", `/category/${category.id}`, undefined, 400);
    const deleted = await mutate("DELETE", updatePath, final);
    assert.equal(deleted.available, false);
    await read(en, 404);
    await mutate("POST", `${updatePath}/restore`, deleted);
    assert.equal((await read(en)).title, "Pinned draft");
    console.log("PASS Payload article fixed preview, media-safe history pruning, CAS, restore, archive and deleted state");
    return { id: draft.id, slug, language: en, categoryCode, lastTitle: "Pinned draft" };
}

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";

const requireCore = createRequire(new URL("../../../../package.json", import.meta.url));

function siteApi(api, token) {
    const raw = async (method, path, body, auth = token) => {
        const response = await fetch(api + path, {
            method,
            headers: { ...(auth ? { Authorization: `Bearer ${auth}` } : {}), ...(body && !(body instanceof FormData) ? { "Content-Type": "application/json" } : {}) },
            ...(body ? { body: body instanceof FormData ? body : JSON.stringify(body) } : {}),
            signal: AbortSignal.timeout(15000),
        });
        return { status: response.status, body: await response.json() };
    };
    const request = async (method, path, status, body, auth) => {
        const result = await raw(method, path, body, auth);
        assert.equal(result.status, status, `${method} ${path} → ${result.status} (${result.body.code ?? result.body.message ?? "unknown"})`);
        if (status < 400) assert.equal(result.body.code, 200);
        return result.body.data;
    };
    const edits = (config, baseline) => ({
        config,
        expectedPresentationRevision: baseline.presentationRevision,
        expectedPolicyRevision: baseline.policyRevision,
    });
    return {
        raw, request, edits,
        get: () => request("GET", "/site", 200),
        save: (config, baseline, status = 200, confirmation) => request("PUT", "/site", status, { ...edits(config, baseline), ...(confirmation ? { confirmation } : {}) }),
        preview: (config, baseline, status = 201) => request("POST", "/site/language-impact/preview", status, edits(config, baseline)),
        public: (language, status = 200) => request("GET", `/public/site?language=${language}`, status, undefined, null),
    };
}

export async function verifySitePresentation(api, adminToken, readerToken, setupName) {
    const site = siteApi(api, adminToken);
    const initial = await site.get();
    const defaultLanguage = initial.config.defaultLanguage;
    if (setupName) assert.equal((await site.public(defaultLanguage)).name, setupName);
    assert.ok(initial.presentationRevision > 0 && initial.policyRevision > 0);
    if (readerToken) await site.request("PUT", "/site", 403, site.edits(initial.config, initial), readerToken);
    await site.request("PUT", "/site", 400, { config: initial.config, expectedRevision: initial.revision });

    const copy = { ar: "عنوان الموقع", "ja-JP": "サイト名", "sr-Latn": "Naziv sajta" };
    const languages = [...new Set([...initial.config.enabledLanguages, ...Object.keys(copy)])];
    const duplicates = { ...initial.config, enabledLanguages: [...languages, "SR-latn"] };
    await site.save(duplicates, initial, 400);
    const enabled = await site.save({ ...initial.config, enabledLanguages: languages }, initial);
    assert.ok(enabled.policyRevision >= initial.policyRevision);
    assert.equal(enabled.presentationRevision, initial.presentationRevision);

    const png = await requireCore("sharp")({ create: { width: 8, height: 6, channels: 3, background: "#276bc8" } }).png().toBuffer();
    const upload = async accessType => {
        const form = new FormData();
        for (const [key, value] of Object.entries({ uploadId: randomUUID(), purpose: "site-brand", business: "site-acceptance", accessType })) {
            form.set(key, value);
        }
        form.set("file", new Blob([png], { type: "image/png" }), "site-brand.png");
        return (await site.request("POST", "/files/upload", 200, form))[0];
    };

    const logo = await upload("public");
    const config = structuredClone(enabled.config);
    config.logoUrl = logo.url;
    for (const [language, name] of Object.entries(copy)) {
        config.copy[language] = { name, description: "", seo: { title: name, description: "" } };
    }
    const saved = await site.save(config, enabled);
    assert.equal(saved.policyRevision, enabled.policyRevision);
    assert.equal(saved.presentationRevision, enabled.presentationRevision + 1);
    await site.save(config, enabled, 409);
    await site.request("DELETE", `/files/${logo.id}`, 409);
    for (const [language, name] of Object.entries(copy)) {
        const publicSite = await site.public(language);
        assert.equal(publicSite.name, name);
        assert.equal(publicSite.seo.title, name);
        assert.equal(publicSite.logoUrl, logo.url);
        assert.equal(publicSite.language, language);
        assert.equal(publicSite.copyMissing, false);
        assert.equal(publicSite.presentationRevision, undefined);
    }

    const privateLogo = await upload("private");
    const forbiddenLogo = `/api/proxy/file/${encodeURIComponent(privateLogo.fileKey)}`;
    const forbidden = { ...saved.config, logoUrl: forbiddenLogo };
    await site.preview(forbidden, saved, 400);
    await site.save(forbidden, saved, 400);
    assert.deepEqual(await site.get(), saved);
    console.log("PASS Payload 站点 — Setup 标题、独立修订、运行时语言、共享 Logo 和私有媒体原子拒绝");
    return { logo, copy };
}

export async function verifySitePublicationImpact(api, adminToken) {
    const site = siteApi(api, adminToken);
    const baseline = await site.get();
    const language = "ar";
    assert.ok(baseline.config.enabledLanguages.includes(language));
    assert.notEqual(baseline.config.defaultLanguage, language);
    const suffix = randomUUID().slice(0, 8);
    const category = await site.request("POST", "/category", 201, { name: "Language impact", code: `language-impact-${suffix}` });
    const article = await site.request("POST", "/article", 201, {
        commandId: randomUUID(), title: "Initial title", slug: `language-impact-${suffix}`, categoryId: Number(category.id),
        content: "<p>Initial content</p>", language,
    });
    const publish = async (state, status = 201) => site.request("POST", `/article/${article.id}/publish`, status, {
        commandId: randomUUID(), expectedRevision: state.editRevision, versionId: Number(state.versionId),
    });
    const first = await publish(article);
    const disabled = structuredClone(baseline.config);
    disabled.enabledLanguages = disabled.enabledLanguages.filter(tag => tag !== language);
    delete disabled.copy[language];
    const before = await site.preview(disabled, baseline);
    assert.equal(before.impact.requiresConfirmation, true);
    const edit = await site.request("PUT", `/article/${article.id}`, 200, {
        commandId: randomUUID(), expectedRevision: first.editRevision, title: "Published revision with same count", content: "<p>New published version</p>",
    });
    const second = await publish(edit);
    await site.save(disabled, baseline, 409, before.confirmation);
    const after = await site.preview(disabled, baseline);
    assert.deepEqual(after.impact, before.impact);
    assert.notEqual(after.impactDigest, before.impactDigest);
    const saved = await site.save(disabled, baseline, 200, after.confirmation);
    await site.public(language, 400);
    await site.request("GET", `/public/articles/${article.id}?language=${language}`, 404, undefined, null);
    await publish(second, 400);
    await site.save(baseline.config, saved);
    const result = await site.request("GET", `/public/articles/${article.id}?language=${language}`, 200, undefined, null);
    assert.equal(result.title, "Published revision with same count");
    console.log("PASS Payload 语言策略 — 同数量的新发布使禁用确认过期，停用阻止发布及公开读取，重新启用读回原文");
}

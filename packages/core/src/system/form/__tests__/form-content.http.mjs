import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";

export async function verifyFormContent(api, adminToken) {
    const suffix = randomBytes(6).toString("hex");
    const slug = `content-form-${suffix}`;
    const publicRoute = `/public/form/${slug}`;
    const schema1 = { title: "Registration", fields: [{ key: "name", label: "Name", type: "text", required: true }] };
    const schema2 = { title: "登録", fields: [{ key: "age", label: "年齢", type: "number", required: true }] };
    const arabic = { title: "التسجيل", fields: [{ key: "name", label: "الاسم", placeholder: "الاسم الكامل", type: "text", required: true }] };
    const translationDraft = {
        ar: { name: "استمارة", title: arabic.title, fields: { name: { label: arabic.fields[0].label, placeholder: arabic.fields[0].placeholder } } },
        "sr-latn": { name: "Prijava" },
    };
    const raw = async (method, path, data, token) => {
        const response = await fetch(api + path, {
            method,
            headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(data ? { "Content-Type": "application/json" } : {}) },
            ...(data ? { body: JSON.stringify(data) } : {}),
            signal: AbortSignal.timeout(12000),
        });
        return { status: response.status, cacheControl: response.headers.get("cache-control"), body: await response.json() };
    };
    const call = async (method, path, status, data, token, code = status < 400 ? 200 : undefined) => {
        const result = await raw(method, path, data, token);
        assert.equal(result.status, status, `${method} ${path} → ${result.status}, ${result.body.code} ${result.body.error ?? ""}`);
        if (code !== undefined) assert.equal(result.body.code, code);
        return result;
    };
    const admin = async (method, path, data, status = 200, code) => (await call(method, path, status, data, adminToken, code)).body.data;
    const updateSite = (baseline, config) => admin("PUT", "/site", {
        config,
        ...(baseline.presentationRevision === undefined
            ? { expectedRevision: baseline.revision }
            : { expectedPresentationRevision: baseline.presentationRevision, expectedPolicyRevision: baseline.policyRevision }),
    });
    const submit = async (schemaVersion, data, status = 201, code, language) => (await call("POST", `${publicRoute}/entries`, status, { schemaVersion, data, language }, undefined, code)).body.data;
    const publicForm = async language => {
        const response = await call("GET", language ? `${publicRoute}?language=${language}` : publicRoute, 200);
        assert.equal(response.cacheControl, "no-store");
        return response.body.data;
    };

    await call("POST", "/form", 401, { name: "Unauthenticated", slug, schemaJson: schema1 });
    const readerName = `form-r-${suffix}`;
    const role = await admin("POST", "/role", { name: readerName }, 201);
    await admin("PUT", `/role/${role.id}/perms`, { menuCodes: ["platform:form:read"] });
    const reader = { account: readerName, password: randomBytes(24).toString("base64url") };
    const user = await admin("POST", "/register", reader, 201);
    await admin("PUT", "/user", { id: String(user.id), roleIds: [String(role.id)] });
    const { accessToken: readerToken } = (await call("POST", "/login", 201, reader)).body.data;
    await call("GET", "/form/list", 200, undefined, readerToken);
    const site = await admin("GET", "/site");
    const languageSettings = await updateSite(site,
        { ...site.config, enabledLanguages: [...new Set([...site.config.enabledLanguages, "ar", "sr-Latn", "ja-JP"])] });
    const defaultLanguage = languageSettings.config.defaultLanguage;

    await admin("POST", "/form", { name: "Invalid", slug, schemaJson: { fields: [] } }, 400, "FORM_SCHEMA_INVALID");
    await admin("POST", "/form", { name: "Invalid translations", slug, schemaJson: schema1, translations: { ar: { fields: { name: { type: "number" } } } } }, 400, "FORM_TRANSLATION_INVALID");
    const attempts = await Promise.all([0, 1].map(() => raw("POST", "/form", { name: "Registration", slug, schemaJson: schema1, translations: translationDraft }, adminToken)));
    assert.deepEqual(attempts.map(result => result.status).sort((a, b) => a - b), [201, 409], JSON.stringify(attempts.map(result => result.body.error)));
    const draft = attempts.find(result => result.status === 201).body.data;
    await admin("POST", "/form", { name: "Duplicate", slug, schemaJson: schema1 }, 409);
    assert.equal(draft.revision, 1);
    assert.equal(draft.schemaVersion, 0);
    assert.equal(draft.enabled, false);
    const management = `/form/${draft.id}`;
    await call("GET", publicRoute, 404);
    await call("POST", `${management}/publish`, 403, { expectedRevision: draft.revision }, readerToken);
    const publish = expectedRevision => admin("POST", `${management}/publish`, { expectedRevision });
    const published = await publish(draft.revision);
    assert.equal(published.revision, 2);
    assert.equal(published.schemaVersion, 1);
    const first = await publicForm();
    assert.deepEqual(first, { name: "Registration", slug, schema: schema1, schemaVersion: 1, language: defaultLanguage });
    const localized = await publicForm("ar");
    assert.deepEqual(localized, { name: "استمارة", slug, schema: arabic, schemaVersion: 1, language: "ar" });
    assert.deepEqual(await publicForm("sr-latn"), { ...first, name: "Prijava", language: "sr-Latn" });
    assert.deepEqual(await publicForm("ja-JP"), { ...first, language: "ja-JP" });
    await submit(undefined, { name: "Missing version" }, 400, "FORM_SCHEMA_VERSION_REQUIRED");
    await submit(localized.schemaVersion, { name: "First entry" }, 201, undefined, localized.language);
    await updateSite(languageSettings,
        { ...languageSettings.config, enabledLanguages: languageSettings.config.enabledLanguages.filter(tag => tag !== "ar") });
    await call("GET", `${publicRoute}?language=ar`, 400, undefined, undefined, "FORM_LANGUAGE_NOT_ENABLED");
    console.log("PASS 表单权限与首版发布 — 未登录不能管理，只有读权限不能发布，公开端只读取明确发布的结构");
    console.log("PASS 运行时表单语言 — ar、ja-JP、sr-Latn 以站点语言配置为来源，翻译不修改字段键和类型，禁用语言停止读取");

    await admin("PUT", management, { expectedRevision: published.revision, enabled: false }, 400);
    const revised = await admin("PUT", management, { expectedRevision: published.revision, name: "登録", schemaJson: schema2 });
    assert.equal(revised.schemaVersion, 1);
    assert.deepEqual(await publicForm(), first);
    const race = await Promise.all([0, 1].map(() => raw("POST", `${management}/publish`, { expectedRevision: revised.revision }, adminToken)));
    assert.deepEqual(race.map(result => result.status).sort((a, b) => a - b), [200, 409]);
    assert.equal(race.find(result => result.status === 409).body.code, "FORM_REVISION_CONFLICT");
    const version2 = race.find(result => result.status === 200).body.data;
    const second = await publicForm();
    assert.deepEqual(second, { name: "登録", slug, schema: schema2, schemaVersion: 2, language: defaultLanguage });
    assert.equal((await submit(first.schemaVersion, { name: "Old version" }, 409, "FORM_SCHEMA_VERSION_STALE")).schemaVersion, 2);
    await submit(second.schemaVersion, { name: "Wrong schema" }, 400, "FORM_ENTRY_INVALID");
    await submit(second.schemaVersion, { note: "界".repeat(24000) }, 413);
    await submit(second.schemaVersion, { age: 27 });
    console.log("PASS 草稿、同基线竞争及精确结构校验 — 保存草稿不影响公开端，同基线发布仅一方成功，过期版本、非法数据和多字节超限提交被拒");

    const disabled = await admin("POST", `${management}/unpublish`, { expectedRevision: version2.revision });
    assert.equal(disabled.schemaVersion, 2);
    await call("GET", publicRoute, 404);
    await submit(2, { age: 29 }, 404);
    const version3 = await publish(disabled.revision);
    assert.equal(version3.schemaVersion, 3);
    await submit(2, { age: 29 }, 409, "FORM_SCHEMA_VERSION_STALE");
    await submit(3, { age: 30 });
    await submit(3, { age: 31 });
    await submit(3, { age: 32 }, 429);
    await admin("DELETE", management, { expectedRevision: version3.revision });
    await call("GET", publicRoute, 404);
    const entries = `${management}/entries`;
    await call("GET", entries, 401);
    const stored = (await call("GET", entries, 200, undefined, readerToken)).body.data;
    assert.equal(stored.total, 4);
    assert.deepEqual(stored.list.map(row => ({ schemaVersion: row.schemaVersion, schema: row.schema, data: row.dataJson, language: row.language })), [
        { schemaVersion: 3, schema: schema2, data: { age: 31 }, language: defaultLanguage },
        { schemaVersion: 3, schema: schema2, data: { age: 30 }, language: defaultLanguage },
        { schemaVersion: 2, schema: schema2, data: { age: 27 }, language: defaultLanguage },
        { schemaVersion: 1, schema: arabic, data: { name: "First entry" }, language: "ar" },
    ]);
    console.log("PASS 停用、再次发布和历史记录 — 停用即隐藏；再次发布拒绝旧版本；每分钟第 11 次请求限流；归档后历史仍带准确的 v1/v2/v3 结构");
    return { id: draft.id, slug, entries: stored };
}

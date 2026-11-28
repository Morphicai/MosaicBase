import assert from "node:assert/strict";

export async function verifyPayloadTranslations(origin, token) {
    const namespace = "payload-i18n";
    const entries = "/system/i18n/entries";
    const translations = { "zh-CN": "你好", ar: "مرحبًا", "ja-JP": "こんにちは", "sr-Latn": "Zdravo" };
    const request = async (method, path, data, bearer = token) => {
        const response = await fetch(origin + path, {
            method,
            signal: AbortSignal.timeout(10000),
            headers: {
                ...(bearer && { Authorization: `Bearer ${bearer}` }),
                ...(data !== undefined && { "Content-Type": "application/json" }),
            },
            ...(data !== undefined && { body: JSON.stringify(data) }),
        });
        return { status: response.status, body: await response.json() };
    };
    const expect = async (method, path, status, data, bearer) => {
        const result = await request(method, path, data, bearer);
        assert.equal(result.status, status, `${method} ${path}: ${result.body.message ?? result.body.msg ?? ""}`);
        return result.body.data;
    };

    await expect("POST", entries, 401, { namespace, key: "forbidden", translations }, null);
    const [created] = await Promise.all([
        expect("POST", entries, 201, { namespace, key: "greeting", translations }),
        expect("POST", entries, 201, { namespace, key: "another", translations: { "zh-CN": "另一条" } }),
    ]);
    await expect("POST", entries, 409, { namespace, key: "greeting", translations });
    const publicRead = locale => expect("GET", `/i18n/${namespace}?locale=${locale}`, 200, undefined, null);
    for (const locale of ["ar", "ja-JP", "sr-Latn"]) {
        const { messages } = await publicRead(locale);
        assert.equal(messages.greeting, translations[locale]);
        assert.equal(messages.another, "另一条");
    }

    const path = `${entries}/${created.id}`;
    const writes = await Promise.all([
        request("PUT", path, { expectedRevision: created.rowRevision, remark: "first edit" }),
        request("PUT", path, { expectedRevision: created.rowRevision, remark: "second edit" }),
    ]);
    assert.deepEqual(writes.map(result => result.status).sort(), [200, 409]);

    const input = { namespace, mode: "replace", entries: { deployed: { translations: { ar: "جاهز" } } } };
    const preview = () => expect("POST", "/system/i18n/import/preview", 201, input);
    const submit = (proof, status) => expect("POST", "/system/i18n/import", status, {
        ...input, expectedNamespaceRevision: proof.expectedNamespaceRevision, previewToken: proof.previewToken, previewDigest: proof.previewDigest,
    });
    const stale = await preview();
    await expect("POST", entries, 201, { namespace, key: "concurrent", translations: { "ja-JP": "更新" } });
    await submit(stale, 409);
    const applied = await submit(await preview(), 201);
    assert.equal(applied.created, 1);
    assert.equal((await publicRead("ar")).messages.deployed, "جاهز");
    assert.equal((await expect("GET", `${entries}?namespace=${namespace}&page=2&pageSize=2`, 200)).total, 4);
    await expect("DELETE", path, 200, { expectedRevision: created.rowRevision + 1 });
    assert.equal((await publicRead("ja-JP")).messages.greeting, undefined);
    console.log("PASS Payload 词条 — 新命名空间并发创建、重复键、三种语言及回退、CAS、过期导入确认、分页和删除");
}

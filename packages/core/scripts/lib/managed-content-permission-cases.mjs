import assert from "node:assert/strict";

/** Additional boundary checks against the disposable Core/Admin started by the pilot. */
export async function verifyContentPermissionRegressions({ who, ok, fails, pass }) {
    const root = who.root.token;
    const site = "/manage/content/site";
    const own = "/manage/content/self/models/speakers";
    const singleton = `${site}/models/activity-settings/records/_singleton`;

    const role = await ok("POST", "/role", { token: root, body: { name: "pilot-site-reader" } });
    await ok("PUT", `/role/${role.id}/perms`, { token: root, body: { menuCodes: ["platform:content:read"] } });
    // Reuse the isolated viewer's existing session/time-limited credentials after giving the
    // account the read role. Core resolves roles per request; the browser fixture is separate.
    const viewer = who.viewer;
    const login = await ok("GET", "/user/me", { token: viewer.token });
    const userId = String(login.id);
    await ok("PUT", "/user", { token: root, body: { id: userId, roleIds: [viewer.roleId, String(role.id)] } });
    try {
        const before = await ok("GET", singleton, { token: viewer.token, direct: true });
        await fails("PUT", singleton, 403, "CONTENT_FORBIDDEN", { token: viewer.token, direct: true, body: {
            values: { shared: { registrationOpen: false } },
            expectedDefinitionRevision: before.model.definitionRevision, expectedRevision: before.record.revision,
        } });
        await fails("PUT", singleton, 403, "CONTENT_FORBIDDEN", { token: who.developer.token, direct: true, body: {
            values: { shared: { registrationOpen: false } },
            expectedDefinitionRevision: before.model.definitionRevision, expectedRevision: before.record.revision,
        } });
        assert.deepEqual(await ok("GET", singleton, { token: viewer.token, direct: true }), before);
    } finally {
        await ok("PUT", "/user", { token: root, body: { id: userId, roleIds: [viewer.roleId] } });
    }
    pass("站内继承权限按动作校验", "只读及仅有模型管理权限的账号均不能改记录，原记录与修订不变");

    const events = who.events.token;
    const twin = who["events-twin"].token;
    const record = `${own}/records/s-001`;
    const original = await ok("GET", record, { token: events });
    assert.equal((await ok("GET", record, { token: twin })).record, null);
    const twinValues = { shared: { internalNote: "twin-owned record", track: "a" }, localized: { "en-US": { name: "Twin speaker" } } };
    const twinRecord = await ok("POST", `${own}/records`, {
        token: twin, body: { recordKey: "s-001", values: twinValues, expectedDefinitionRevision: 1 },
    });
    assert.equal(twinRecord.record.recordKey, original.record.recordKey);
    assert.equal((await ok("GET", record, { token: twin })).record.values.shared.internalNote, "twin-owned record");
    assert.deepEqual(await ok("GET", record, { token: events }), original);
    pass("同名模型及记录键按应用隔离", "events 与 events-twin 各保存 speakers/s-001，服务身份读取本应用的独立记录");

    for (const ownerField of ["ownerKey", "appKey"]) {
        await fails("PUT", record, 400, "CONTENT_INPUT_INVALID", { token: twin, body: {
            [ownerField]: "events", values: twinValues, expectedDefinitionRevision: 1, expectedRevision: twinRecord.record.revision,
        } });
    }
    assert.deepEqual(await ok("GET", record, { token: events }), original);
    assert.deepEqual((await ok("GET", record, { token: twin })).record, twinRecord.record);
    pass("服务身份不能通过请求更改归属", "服务端拒绝归属字段，原应用与同名记录均不变");

    const key = "pilot-content-grants";
    await ok("POST", "/system/services", { token: root, body: {
        key, name: "Pilot default content grants", baseUrl: "http://127.0.0.1:18967", enabled: true, trustLevel: "first-party",
    } });
    const firstParty = (await ok("GET", "/system/services", { token: root })).find(entry => entry.key === key);
    assert.ok(firstParty);
    assert.ok(firstParty.grants.includes("shortlink:create"), "ordinary first-party defaults still apply");
    for (const code of ["content-model:define", "content-record:read", "content-record:write"]) {
        assert.ok(!firstParty.grants.includes(code), `unexpected default grant: ${code}`);
    }
    pass("第一方应用不继承内容能力", "正常的第一方默认授权保留，内容定义、读写三项必须显式授予");
}

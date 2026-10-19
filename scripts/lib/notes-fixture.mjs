/** Isolated acceptance registration. call uses the existing authenticated management API. */
export async function provisionNotes({ call, serviceKey, scope, origin, nodeOrigin }) {
    const selections = {};
    for (const target of ["browser", "node"]) {
        const bindings = {};
        for (const [key, producer, expose, capability] of [
            ["shell", "shell", "./runtime"], ["http", "shell", "./http", "platform.http"],
            ...(target === "browser" ? [["storage", "shell", "./storage", "platform.storage"]] : []),
            ["auth", "auth", "./sdk", "auth.client"], ["site", "content", "./site", "site.config"],
            ["i18n", "content", "./sdk", "i18n.messages"], ["notes", "notes", "./sdk", "notes.personal"],
        ]) {
            const moduleKey = `${serviceKey}-${key}-${target}`;
            await call("system/federation/modules", "POST", { key: moduleKey, name: `${key} ${target}`, target,
                entry: target === "browser" ? `${origin}/${scope}/mf/${producer}/mf-manifest.json` : `${nodeOrigin}/mf/${producer === "content" ? "i18n" : producer}/mf-manifest.json`,
                expose, enabled: true });
            if (capability) bindings[capability] = moduleKey;
        }
        selections[target] = { shell: `${serviceKey}-shell-${target}`, bindings };
    }
    await call(`system/federation/applications/${serviceKey}`, "PUT", { appId: serviceKey, name: "Independent Notes", ownerServiceKey: serviceKey, enabled: true, expectedRevision: 0, ...selections });
}

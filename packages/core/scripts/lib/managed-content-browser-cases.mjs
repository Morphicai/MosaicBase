import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { expect as playwrightExpect } from "playwright/test";

const expect = playwrightExpect.configure({ timeout: 30000 });
const ROOT = "/content-models";
const API = "/api/content-models";
const MODEL = "browser-notes";
const siteModel = `/site/models/${MODEL}`;
const recordPage = `${ROOT}/records/site/${MODEL}`;
const browserRecord = "ui-speaker";
const browserSettings = {
    "en-US": "Browser maintained event",
    "zh-CN": "浏览器维护的活动",
};
const existingSettings = {
    "en-US": "春季活动 (EN)",
    "zh-CN": "春季开发者活动",
};

function button(page, name) {
    return page.getByRole("button", { name, exact: true });
}

function label(page, name) {
    return page.getByLabel(name, { exact: true });
}

function modelListLink(page) {
    return page.getByRole("navigation").getByRole("link", { name: "Content models", exact: true });
}

async function openNoteModel(page, action) {
    await modelListLink(page).click();
    const row = page.getByRole("row").filter({ has: page.getByRole("cell", { name: MODEL, exact: true }) });
    await row.getByRole("link", { name: action }).click();
}

function capture(page, method, pathname, test = () => true) {
    return page.waitForResponse(response => {
        const url = new URL(response.url());
        return response.request().method() === method && url.pathname === pathname && test(url.searchParams);
    }, { timeout: 45000 });
}

async function commit(page, action, method, pathname, test) {
    const [response] = await Promise.all([capture(page, method, pathname, test), action.click()]);
    assert.ok(response.ok(), `${method} ${pathname} → ${response.status()}`);
    return response;
}

async function choose(page, field, value, scope = page) {
    await scope.getByRole("combobox", { name: field, exact: true }).click();
    // Options are portaled, even when two different forms have the same combobox label.
    await page.getByRole("option", { name: value, exact: true }).click();
}

export async function chooseLanguage(page, field, code, scope = page) {
    await button(scope, field).click();
    await page.getByRole("combobox", { name: "Search languages by name or tag", exact: true }).fill(code);
    await page.getByRole("option", { name: new RegExp(`\\b${code}\\b`, "i") }).click();
}

async function adminTab(browser, origin, account, password) {
    const context = await browser.newContext({ locale: "en-US" });
    await context.addCookies([{ name: "mosaic_admin_locale", url: origin, value: "en-US" }]);
    const page = await context.newPage();
    page.setDefaultTimeout(30000);
    await page.goto(`${origin}/login`);
    await page.locator('#account').fill(account);
    // A Playwright diagnostic on fill may echo the value; don't propagate it.
    await page.locator('#password').fill(password).catch(() => { throw new Error("Could not fill the isolated Admin login form"); });
    await commit(page, page.locator("form button[type=submit]"), "POST", "/api/session");
    await expect(page).not.toHaveURL(/\/login(?:\?|$)/);
    return page;
}

const bilingual = (en, zh = en) => ({ "en-US": en, "zh-CN": zh });
const noteDefinition = {
    modelKey: MODEL,
    kind: "singleton",
    label: bilingual("Browser notes", "浏览器记录"),
    menu: { group: "browser-cases", groupLabel: bilingual("Browser cases", "浏览器用例"), order: 20 },
    listColumns: ["name"],
    fields: [{ key: "name", type: "text", label: bilingual("Note title", "记录标题"), required: true, localized: true }],
};

async function saveNoteCandidate(page) {
    await commit(page, button(page, "Save candidate"), "PUT", `${API}${siteModel}/candidate`);
    await expect(page.getByText("Candidate saved; public reads are not affected yet", { exact: true })).toBeVisible();
}

async function saveNoteDefinition(page, definition) {
    await button(page, "JSON").click();
    await label(page, "Candidate definition (JSON)").fill(JSON.stringify(definition));
    await saveNoteCandidate(page);
}

async function nameField(container, key, name) {
    await label(container.getByRole("group", { name: "New field", exact: true }), "Field key").fill(key);
    const field = container.getByRole("group", { name: key, exact: true });
    await label(field, "Label").fill(name);
    return field;
}

async function fillVisualNote(page, dialog) {
    await expect(button(dialog, "Visual")).toHaveAttribute("aria-pressed", "true");
    await expect(dialog.getByRole("checkbox", { name: "Show in sidebar" })).toBeChecked();
    await label(dialog, "Model name").fill("Browser notes");
    await label(dialog, "Model key").fill(MODEL);
    await label(dialog, "Menu group key").fill("browser-cases");
    await label(dialog, "Menu group name").fill("Browser cases");
    const title = await nameField(dialog, "name", "Note title");
    for (const flag of ["Required", "Localized", "Public"]) await title.getByRole("checkbox", { name: flag, exact: true }).check();

    await button(dialog, "Add field").click();
    const category = await nameField(dialog, "category", "Category");
    await choose(page, "Type", "Enum", category);
    await label(category, "Option key").fill("guide");
    await label(category, "Option name").fill("Guide");
    await category.getByRole("checkbox", { name: "Public", exact: true }).check();
    await category.getByRole("checkbox", { name: "Filterable", exact: true }).check();
    await choose(page, "Kind", "Multiple entries", dialog);
    await choose(page, "Add list column", "Note title", dialog);
    await choose(page, "Kind", "Single entry", dialog);

    await chooseLanguage(page, "Label language", "zh-CN", dialog);
    await label(dialog, "Model name").fill("浏览器记录");
    await label(title, "Label").fill("记录标题");
    await label(category, "Option name").fill("指南");
    await chooseLanguage(page, "Label language", "en-US", dialog);

    await button(dialog, "JSON").click();
    const json = label(dialog, "Definition (JSON)");
    const draft = JSON.parse(await json.inputValue());
    assert.deepEqual(draft.label, bilingual("Browser notes", "浏览器记录"));
    assert.deepEqual(draft.fields[1].options, [{ key: "guide", label: bilingual("Guide", "指南") }]);
    assert.deepEqual(draft.listColumns, ["name"]);
    assert.equal(draft.fields[1].filterable, true);

    await json.fill("{");
    await button(dialog, "Visual").click();
    await expect(dialog.getByRole("alert")).toContainText("Your draft is preserved");
    await expect(json).toHaveValue("{");
    const updated = { ...draft, menu: { ...draft.menu, order: 19 } };
    await json.fill(JSON.stringify(updated));
    await button(dialog, "Visual").click();
    await expect(label(dialog, "Menu order")).toHaveValue("19");
    await expect(label(category, "Option name")).toHaveValue("Guide");
    return updated;
}

async function defineModel(developer, adminOrigin, useVisual = false) {
    await modelListLink(developer).click();
    await expect(developer).toHaveURL(`${adminOrigin}${ROOT}/models`);
    await button(developer, "New model").click();
    const dialog = developer.getByRole("dialog", { name: "New model" });
    const definition = useVisual ? await fillVisualNote(developer, dialog) : noteDefinition;
    if (!useVisual) {
        await button(dialog, "JSON").click();
        await label(dialog, "Definition (JSON)").fill(JSON.stringify(definition));
    }
    await commit(developer, button(dialog, "Create model"), "POST", `${API}/site/models`);
    await expect(developer).toHaveURL(`${adminOrigin}${ROOT}/models/site/${MODEL}`);
    await expect(developer.getByRole("heading", { name: "Browser notes", exact: true })).toBeVisible();
    await expect(button(developer, "Confirm version and activate")).toHaveCount(0);
    await saveNoteDefinition(developer, { ...definition, menu: { ...definition.menu, order: 5 } });
}

async function grant(page, role, route) {
    await label(page, "Subject").fill(role);
    await page.getByRole("checkbox", { name: "Read", exact: true }).check();
    await page.getByRole("checkbox", { name: "Write", exact: true }).check();
    await commit(page, button(page, "Add permission"), "PUT", route);
    await expect(page.getByText("Permission added", { exact: true })).toBeVisible();
}

async function activateModel(manager, operator, adminOrigin, who, servePublic = false) {
    await openNoteModel(manager, /^(Edit|Manage) model$/);
    await expect(manager).toHaveURL(`${adminOrigin}${ROOT}/models/site/${MODEL}`);
    await commit(manager, button(manager, "Confirm version and activate"), "POST", `${API}${siteModel}/activate`);
    await expect(manager.getByText("Version 1 is active", { exact: true })).toBeVisible();
    await manager.getByRole("tab", { name: "Public scope and permissions" }).click();
    await choose(manager, "Access mode", "Explicit grants per model");
    if (servePublic) await manager.getByRole("checkbox", { name: "Serve publicly", exact: true }).check();
    await commit(manager, button(manager, "Save public scope"), "PUT", `${API}${siteModel}/access`);
    await expect(manager.getByText("Public scope saved", { exact: true })).toBeVisible();

    await operator.goto(`${adminOrigin}${ROOT}`);
    await expect(operator.getByRole("heading", { name: "Content catalog", exact: true })).toBeVisible();
    await expect(operator.locator(`a[href="${recordPage}"]`)).toHaveCount(0);
    await grant(manager, who.siteOperator.roleId, `${API}/site/grants`);

    await operator.reload();
    await expect(operator.getByRole("navigation").locator(`a[href="${recordPage}"]`)).toBeVisible();
    await operator.locator(`a[href="${recordPage}"]`).first().click();
    await expect(operator).toHaveURL(`${adminOrigin}${recordPage}`);
    await fillLanguages(operator, "Note title", bilingual("Operator-maintained note", "运营维护的记录"));
    await commit(operator, button(operator, "Create"), "POST", `${API}${siteModel}/records`);
    await expect(operator.getByText("Record created", { exact: true })).toBeVisible();
    await operator.reload();
    await expect(label(operator, "Note title")).toHaveValue("Operator-maintained note");
}

async function verifyModelEdit(maker, manager, editor) {
    await openNoteModel(maker, "Edit model");
    await expect(button(maker, "Visual")).toHaveAttribute("aria-pressed", "true");
    await expect(label(maker, "Model key")).toHaveValue(MODEL);
    await button(maker, "Add field").click();
    const subtitle = await nameField(maker, "subtitle", "Subtitle");
    await subtitle.getByRole("checkbox", { name: "Public", exact: true }).check();
    await maker.getByRole("checkbox", { name: "Show in sidebar" }).uncheck();
    await button(maker, "JSON").click();
    const updated = JSON.parse(await label(maker, "Candidate definition (JSON)").inputValue());
    assert.ok(updated.fields.some(field => field.key === "subtitle" && field.public));
    assert.equal(updated.menu.showInSidebar, false);
    await button(maker, "Visual").click();
    await saveNoteCandidate(maker);
    await manager.reload();
    const activate = button(manager, "Confirm version and activate");
    const activation = `${API}${siteModel}/activate`;
    await commit(manager, activate, "POST", activation);
    await expect(manager.getByText("Version 2 is active", { exact: true })).toBeVisible();

    const record = `${API}${siteModel}/records/_singleton`;
    await label(editor, "Note title").fill("Stale edit");
    const [stale] = await Promise.all([capture(editor, "PUT", record), button(editor, "Save").click()]);
    assert.equal(stale.status(), 409);
    assert.equal((await stale.json()).failureCode, "CONTENT_REVISION_CONFLICT");
    await editor.reload();
    const nav = editor.getByRole("navigation");
    await expect(nav.locator(`a[href="${recordPage}"]`)).toHaveCount(0);
    await nav.getByRole("link", { name: "Content catalog", exact: true }).click();
    const entry = editor.getByRole("main").locator(`a[href="${recordPage}"]`);
    await expect(entry).toContainText("Catalog only");
    await entry.click();
    await expect(label(editor, "Note title")).toHaveValue("Operator-maintained note");
    await expect(label(editor, "Subtitle")).toHaveValue("");
    await label(editor, "Subtitle").fill("Added after activation");
    await commit(editor, button(editor, "Save"), "PUT", record);

    await saveNoteDefinition(maker, {
        ...updated,
        listColumns: ["renamedTitle"],
        fields: updated.fields.map(field => field.key === "name" ? { ...field, key: "renamedTitle" } : field),
    });
    await manager.reload();
    const [blocked] = await Promise.all([capture(manager, "POST", activation), activate.click()]);
    assert.equal(blocked.status(), 409);
    assert.equal((await blocked.json()).failureCode, "CONTENT_INCOMPATIBLE_DEFINITION");
    await editor.reload();
    await expect(label(editor, "Note title")).toHaveValue("Operator-maintained note");
    await expect(label(editor, "Subtitle")).toHaveValue("Added after activation");
    console.log("PASS Edge model edit — optional field activation preserves existing values, stale forms and breaking changes rejected");
    console.log("PASS Edge content navigation — authorized model leaves sidebar but remains editable from catalog");
}

async function fillLanguages(page, field, values) {
    for (const [code, value] of Object.entries(values)) {
        await chooseLanguage(page, "Content language", code);
        await label(page, field).fill(value);
    }
}

async function saveActivity(operator, adminOrigin, values) {
    await operator.goto(`${adminOrigin}${ROOT}/records/site/activity-settings`);
    await fillLanguages(operator, "Name", values);
    await commit(operator, button(operator, "Save"), "PUT", `${API}/site/models/activity-settings/records/_singleton`);
    await expect(operator.getByText("Record updated", { exact: true })).toBeVisible();
}

async function createSpeaker(manager, operator, adminOrigin, who, scope = "app/events") {
    if (scope !== "site") {
        await manager.goto(`${adminOrigin}${ROOT}/models/${scope}/speakers?tab=access`);
        await grant(manager, who.appOperator.roleId, `${API}/${scope}/grants`);
    }
    const page = `${ROOT}/records/${scope}/speakers`;
    await operator.goto(`${adminOrigin}${page}?new=1`);
    await fillLanguages(operator, "Name", bilingual("Browser speaker", "浏览器讲师"));
    await label(operator, "Record key").fill(browserRecord);
    await label(operator, "Internal note").fill("Private browser test note");
    // The create form and the table may each have a direction filter.
    const form = operator.getByRole("button", { name: "Create", exact: true }).locator("xpath=ancestor::form");
    await choose(operator, "Track", "Backend", form);
    const records = `${API}/${scope}/models/speakers/records`;
    await commit(operator, button(operator, "Create"), "POST", records);
    await expect(operator.getByText("Record created", { exact: true })).toBeVisible();

    // Newly created records are hidden. Find it via the real status filter,
    // then publish it with the existing list action.
    await operator.goto(`${adminOrigin}${page}`);
    await choose(operator, "Status", "Hidden");
    await commit(operator, button(operator, "Apply filters"), "GET", records, query => query.get("state") === "hidden");
    const row = operator.getByRole("row").filter({ has: operator.getByRole("cell", { name: browserRecord, exact: true }) });
    await expect(row).toBeVisible();
    await commit(operator, button(row, `Show record ${browserRecord}`), "PATCH", `${records}/${browserRecord}/visibility`);
    await expect(operator.getByText("Record shown", { exact: true })).toBeVisible();
}

async function archiveSpeaker(operator, adminOrigin, scope = "app/events") {
    const records = `${API}/${scope}/models/speakers/records`;
    await operator.goto(`${adminOrigin}${ROOT}/records/${scope}/speakers`);
    await choose(operator, "Track", "Backend");
    await commit(operator, button(operator, "Apply filters"), "GET", records, query => query.get("track") === "b");
    const row = operator.getByRole("row").filter({ has: operator.getByRole("cell", { name: browserRecord, exact: true }) });
    await button(row, "Archive").click();
    const dialog = operator.getByRole("alertdialog", { name: "Archive", exact: true });
    await commit(operator, button(dialog, "Continue"), "DELETE", `${records}/${browserRecord}`);
    await expect(operator.getByText("Record archived", { exact: true })).toBeVisible();
}

async function consumeBrowserContent(page, siteOrigin) {
    const { build } = await import("esbuild");
    const { outputFiles } = await build({
        stdin: { resolveDir: fileURLToPath(new URL("../../", import.meta.url)), contents: `
            import { createModuleLoader, readPublicBootstrap, startShell } from '@mosaic-base/shell/bootstrap';
            async function renderContent() {
                const bootstrap = await readPublicBootstrap('mosaic-default-site');
                const shell = await startShell({ bootstrap, loader: createModuleLoader({ target: 'browser' }), host: { apiBaseUrl: '/api' } });
                try {
                    const content = await shell.getSdk('content.entries');
                    const note = await content.getSingleton({ model: ${JSON.stringify(MODEL)}, locale: 'zh-CN' });
                    const list = await content.list({ model: 'speakers', locale: 'ja-JP', filter: { track: 'b' } });
                    document.querySelector('#note').textContent = note?.data.name ?? '';
                    document.querySelector('#speakers').replaceChildren(...(list?.items ?? []).map(item => {
                        if (Object.hasOwn(item.data, 'internalNote')) throw new Error('Private field in public result');
                        const heading = document.createElement('h2');
                        heading.textContent = item.data.name;
                        return heading;
                    }));
                } finally { await shell.dispose(); }
            }
            window.readContent = renderContent;
        ` },
        bundle: true, platform: "browser", target: "es2022", write: false,
    });
    const url = `${siteOrigin}/__content_consumer_fixture`;
    await page.route(url, route => route.fulfill({ contentType: "text/html", body: '<!doctype html><main><p id="note"></p><div id="speakers"></div></main>' }));
    await page.goto(url);
    await page.addScriptTag({ content: outputFiles[0].text });
    await page.evaluate(() => window.readContent());
    await expect(page.locator("#note")).toHaveText("运营维护的记录");
}

async function verifyCatalogAccess(browser, adminOrigin, password, reader, outsider) {
    const readOnly = await adminTab(browser, adminOrigin, reader.account, password);
    const denied = await adminTab(browser, adminOrigin, outsider.account, password);
    const speakers = `${ROOT}/records/site/speakers`;
    const apiRecord = `${adminOrigin}${API}/site/models/speakers/records/s-002`;
    await readOnly.getByRole("navigation").getByRole("link", { name: "Content catalog", exact: true }).click();
    await expect(readOnly.getByRole("main").locator(`a[href="${speakers}"]`)).toContainText("Read only");
    await expect(readOnly.getByRole("main").locator('a[href="/i18n"]')).toBeVisible();
    await expect(readOnly.getByRole("main").locator('a[href="/articles"]')).toHaveCount(0);
    await expect(readOnly.getByRole("main").locator(`a[href="${ROOT}/models"]`)).toHaveCount(0);
    await readOnly.goto(`${adminOrigin}${speakers}?edit=s-002`);
    await expect(readOnly.getByRole("heading", { name: "Speakers", exact: true })).toBeVisible();
    await expect(readOnly.getByRole("main").locator(`a[href="${ROOT}/models/site/speakers"]`)).toHaveCount(0);
    await expect(button(readOnly, "Save")).toHaveCount(0);
    assert.equal((await readOnly.request.put(apiRecord, {
        headers: { Origin: adminOrigin },
        data: { expectedDefinitionRevision: 1, expectedRevision: 3, values: { localized: { "en-US": { name: "Denied edit" } } } },
    })).status(), 403);
    await expect(denied.getByRole("navigation").getByRole("link", { name: "Content catalog", exact: true })).toHaveCount(0);
    await denied.goto(`${adminOrigin}${speakers}?edit=s-002`);
    await expect(denied.getByRole("heading", { name: "Speakers", exact: true })).toHaveCount(0);
    assert.equal((await denied.request.get(apiRecord)).status(), 403);
}

/** Runs the same Admin UI actions on isolated production images with the site scope. */
export async function verifyProductionContentRoles({ adminOrigin, siteOrigin, manager, password, developer, operator, notesOperator, reader, outsider, channel }) {
    const browser = await chromium.launch(channel ? { channel } : {});
    try {
        const maker = await adminTab(browser, adminOrigin, developer.account, password);
        const admin = await adminTab(browser, adminOrigin, manager.account, password);
        const editor = await adminTab(browser, adminOrigin, operator.account, password);
        const notesEditor = await adminTab(browser, adminOrigin, notesOperator.account, password);
        await expect(modelListLink(notesEditor)).toHaveCount(0);
        await expect(modelListLink(editor)).toHaveCount(0);
        await defineModel(maker, adminOrigin, true);
        await activateModel(admin, notesEditor, adminOrigin, { siteOperator: notesOperator }, true);
        await verifyModelEdit(maker, admin, notesEditor);
        console.log("PASS Edge model builder — Visual and JSON drafts round-trip, invalid JSON preserved, visual create and edit saved");
        await editor.reload();
        await expect(editor.getByRole("navigation").locator(`a[href="${recordPage}"]`)).toHaveCount(0);
        await expect(editor.getByRole("navigation").getByRole("link", { name: "Content catalog", exact: true })).toBeVisible();
        await expect(notesEditor.getByRole("navigation").locator(`a[href="${ROOT}/records/site/speakers"]`)).toHaveCount(0);
        await expect(notesEditor.getByRole("main").locator(`a[href="${ROOT}/models/site/${MODEL}"]`)).toHaveCount(0);
        await verifyCatalogAccess(browser, adminOrigin, password, reader, outsider);

        await createSpeaker(admin, editor, adminOrigin, {}, "site");
        const front = await browser.newPage({ locale: "en-US" });
        await consumeBrowserContent(front, siteOrigin);
        await expect(front.getByRole("heading", { name: "日本語の講師", exact: true })).toBeVisible();
        await expect(front.getByRole("heading", { name: "Browser speaker", exact: true })).toBeVisible();
        await expect(front.getByText("Private browser test note", { exact: true })).toHaveCount(0);
        await archiveSpeaker(editor, adminOrigin, "site");
        await front.evaluate(() => window.readContent());
        await expect(front.getByRole("heading", { name: "Browser speaker", exact: true })).toHaveCount(0);
        console.log("PASS Edge production Admin — developer registers new model from sidebar, manager grants per model, distinct operators edit their records, Browser SDK renders new model");
    } finally {
        await browser.close();
    }
}

async function publicBrowser(browser, siteOrigin) {
    const context = await browser.newContext({ locale: "en-US" });
    const page = await context.newPage();
    await page.goto(`${siteOrigin}/events`);
    await expect(page.getByRole("heading", { name: browserSettings["en-US"], exact: true })).toBeVisible();
    const navigations = [];
    page.on("request", request => {
        if (request.isNavigationRequest() && request.frame() === page.mainFrame()) navigations.push(request.url());
    });
    const isChinese = query => query.get("locale") === "zh-CN";
    const prefix = "/api/managed-content-preview/public/content";
    const otherModel = await page.request.get(`${siteOrigin}${prefix}/site/${MODEL}`);
    assert.equal(otherModel.status(), 404, "the preview relay exposes only the event reads");
    const [settings, speakers] = await Promise.all([
        capture(page, "GET", `${prefix}/site/activity-settings`, isChinese),
        capture(page, "GET", `${prefix}/app/events/speakers/records`, isChinese),
        page.getByTestId("events-language-select").selectOption("zh-CN"),
    ]);
    for (const response of [settings, speakers]) {
        assert.equal(new URL(response.url()).origin, siteOrigin, "the real Browser SDK stays same-origin");
        assert.equal(response.status(), 200, "Browser SDK reads the public projection");
        const headers = await response.request().allHeaders();
        assert.equal(headers.authorization, undefined, "public requests use no management credentials");
        assert.equal(headers.cookie, undefined, "the preference cookie is not sent with public content reads");
    }
    const settingsBody = await settings.json();
    const speakersBody = await speakers.json();
    assert.equal(settingsBody.data.data.name, browserSettings["zh-CN"]);
    const fallback = speakersBody.data.items.find(item => item.recordKey === "s-001");
    assert.deepEqual([fallback.data.name, fallback.fieldLocales.name], ["Speaker 1", "en-US"]);
    for (const item of speakersBody.data.items) assert.equal("internalNote" in item.data, false);

    await expect(page.getByRole("heading", { name: browserSettings["zh-CN"], exact: true })).toBeVisible();
    await expect(page.locator('[data-record-key="s-001"] h3 [lang="en-US"]')).toHaveText("Speaker 1");
    assert.deepEqual(navigations, [], "changing language fetches content without reloading the document");

    const keys = page.locator('[data-content-section="speakers"]');
    await expect(keys).toHaveAttribute("data-record-keys", "s-001 s-002 s-003 s-004 s-005");
    await page.getByRole("link", { name: "下一页", exact: true }).click();
    await expect(keys).toHaveAttribute("data-record-keys", "s-007 s-008 s-010 s-011 s-012");
    await page.getByRole("link", { name: "后端", exact: true }).click();
    await expect(keys).toHaveAttribute("data-record-keys", `s-002 s-005 s-008 s-011 ${browserRecord}`);
    await expect(page.getByText("浏览器讲师", { exact: true })).toBeVisible();
    await expect(page.getByText("Private browser test note", { exact: true })).toHaveCount(0);
    for (const key of ["s-006", "s-009"]) await expect(page.locator(`[data-record-key="${key}"]`)).toHaveCount(0);
    await context.close();
}

async function checkRuntimeLanguages(browser, manager, adminOrigin, siteOrigin) {
    const names = { ar: "اسم الموقع", "ja-JP": "サイト名", "sr-Latn": "Ime sajta" };
    await manager.goto(`${adminOrigin}/site`);
    await manager.getByRole("tab", { name: "Language", exact: true }).click();
    for (const code of ["ar", "ja-JP", "SR-latn"]) {
        await chooseLanguage(manager, "Add language", code);
    }
    await button(manager, "Add language").click();
    await button(manager, "Enter a custom tag").click();
    await label(manager, "Language tag").fill("SR-latn");
    await button(manager.getByRole("dialog", { name: "Add language" }), "Add language").click();
    await expect(manager.getByRole("alert")).toHaveText("This language is already enabled.");
    await manager.keyboard.press("Escape");
    await manager.getByRole("tab", { name: "Brand", exact: true }).click();
    for (const [code, name] of Object.entries(names)) {
        await manager.locator(`#site-name-${code}`).fill(name);
    }
    const saved = await commit(manager, button(manager, "Save all"), "PUT", "/api/site");
    const result = await saved.json();
    for (const code of Object.keys(names)) assert.ok(result.config.enabledLanguages.includes(code));

    const context = await browser.newContext();
    try {
        const page = await context.newPage();
        for (const [code, name] of Object.entries(names)) {
            await page.setExtraHTTPHeaders({ "Accept-Language": code });
            await page.goto(siteOrigin);
            await expect(page.getByRole("heading", { level: 1, name, exact: true })).toBeVisible();
        }
    } finally {
        await context.close();
    }
}

/** Uses only the synthetic accounts and loopback services built by the isolated harness. */
export async function verifyContentBrowser({ adminOrigin, siteOrigin, password, who, pass }) {
    const browser = await chromium.launch({ headless: true, channel: "msedge" });
    try {
        const developer = await adminTab(browser, adminOrigin, "pilot-browser-dev", password);
        await defineModel(developer, adminOrigin);
        const manager = await adminTab(browser, adminOrigin, "pilot-owner", password);
        const siteOperator = await adminTab(browser, adminOrigin, "pilot-site-operator", password);
        await activateModel(manager, siteOperator, adminOrigin, who);
        pass("真实浏览器：开发者定义、管理者启用授权、运营保存", "Edge 实际登录操作；仅有定义权限不能启用；站内模型显式授权前不显示菜单，授权后运营能保存双语值并重新打开读回");

        await saveActivity(siteOperator, adminOrigin, browserSettings);
        const appOperator = await adminTab(browser, adminOrigin, "pilot-app-operator", password);
        await createSpeaker(manager, appOperator, adminOrigin, who);
        await publicBrowser(browser, siteOrigin);
        await archiveSpeaker(appOperator, adminOrigin);
        await saveActivity(siteOperator, adminOrigin, existingSettings);
        pass("真实浏览器：运营改值与 Browser SDK 消费", "Edge 操作活动和讲师表单；匿名 /events 从 SSR 首屏切换语言时同源调用 Browser SDK、无整页刷新；验证缺译回退、筛选分页、隐藏及私有值隔离，并用后台归档测试讲师");

        await checkRuntimeLanguages(browser, manager, adminOrigin, siteOrigin);
        pass("真实浏览器：运行时新增内容语言", "后台添加 ar、ja-JP、sr-Latn，拒绝大小写重复项；分别保存站名并在匿名 Default Site 首屏读回三种文案");
    } finally {
        await browser.close();
    }
}

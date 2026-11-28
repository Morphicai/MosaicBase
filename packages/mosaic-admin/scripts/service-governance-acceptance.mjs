import assert from "node:assert/strict";
import { join } from "node:path";

export async function runServiceGovernanceAcceptance({
    page,
    origin,
    samplePort,
    artifacts,
    check,
    chooseLanguage,
    command,
}) {
    page.setDefaultTimeout(20000);
    const dialog = () => page.getByRole("dialog");
    const entries = async () =>
        (await page.request.get(origin + "/api/services")).json();
    const row = (key) => page.getByTestId("service-row-" + key);
    const serviceAction = async (key, name) => {
        await row(key).getByRole("button", { name: "More actions", exact: true }).click();
        await page.getByRole("menuitem", { name, exact: true }).click();
    };
    const detail = () => page.locator('[data-slot="sheet-content"]');
    const openDetail = key => row(key).locator('#service-detail-trigger-' + key).click();
    const manualKey = "audit-" + "k".repeat(44);
    await chooseLanguage(page, "en-US");
    await page.goto(origin + "/services");
    await page.getByRole("button", { name: "Add application", exact: true }).click();
    await page
        .getByRole("button", { name: "Register manually", exact: true })
        .click();
    await dialog().locator("#service-key").fill(manualKey);
    await dialog()
        .locator("#service-baseUrl")
        .fill(`http://127.0.0.1:${samplePort}`);
    await dialog().locator("#service-name").fill("Manual registration");
    await page.route(
        "**/api/services",
        (route) =>
            route.request().method() === "POST"
                ? route.abort()
                : route.continue(),
        { times: 1 },
    );
    await dialog()
        .getByRole("button", { name: "Save service", exact: true })
        .click();
    await check(
        "service registration failure preserves all inputs and its canonical key bound",
        async () => {
            await dialog().getByRole("alert").waitFor();
            assert.equal(
                await dialog().locator("#service-key").inputValue(),
                manualKey,
            );
            assert.equal(
                await dialog()
                    .locator("#service-key")
                    .getAttribute("maxlength"),
                "50",
            );
            assert.equal(
                await dialog().locator("#service-name").inputValue(),
                "Manual registration",
            );
            assert.equal(
                await dialog()
                    .getByRole("button", { name: "Save service", exact: true })
                    .isEnabled(),
                true,
            );
        },
    );
    let release, started;
    const held = new Promise((resolve) => {
            release = resolve;
        }),
        begun = new Promise((resolve) => {
            started = resolve;
        });
    let writes = 0;
    await page.route(
        "**/api/services",
        async (route) => {
            if (route.request().method() !== "POST") return route.continue();
            writes++;
            started();
            await held;
            await route.continue();
        },
        { times: 1 },
    );
    await dialog()
        .getByRole("button", { name: "Save service", exact: true })
        .click();
    await begun;
    await check(
        "a pending governance write locks fields and prevents duplicate submission or dismissal",
        async () => {
            assert.equal(
                await dialog().locator("#service-name").isDisabled(),
                true,
            );
            assert.equal(
                await dialog()
                    .getByRole("button", { name: "Save service", exact: true })
                    .isEnabled(),
                false,
            );
            await page.keyboard.press("Escape");
            assert.equal(await dialog().isVisible(), true);
            assert.equal(writes, 1);
        },
    );
    release();
    await row(manualKey).waitFor();
    await serviceAction(manualKey, "Edit");
    assert.equal(await dialog().locator("#service-key").isDisabled(), true);
    await dialog().locator("#service-name").fill("Edited manual service");
    await dialog()
        .getByRole("button", { name: "Save service", exact: true })
        .click();
    await dialog().waitFor({ state: "hidden" });
    await check(
        "a fifty-character key creates and edits through real Core without changing identity",
        async () => {
            assert.equal(
                (await entries()).find((entry) => entry.key === manualKey).name,
                "Edited manual service",
            );
        },
    );

    const issue = await page.request.post(
        origin + "/api/embed/audit-demo/session",
        { headers: { Origin: origin }, data: {} },
    );
    assert.equal(issue.status(), 200);
    const delegation = await issue.json();
    const actual = () =>
        page.request.get(origin + "/admin/audit-demo/api/records", {
            headers: { Authorization: "Bearer " + delegation.token },
        });
    assert.equal((await actual()).status(), 200);
    const before = (await entries()).find(
        (entry) => entry.key === "audit-demo",
    );
    await serviceAction("audit-demo", "Edit");
    await dialog()
        .locator("#service-targets")
        .fill(
            JSON.stringify({
                ...before.gatewayTargets,
                admin: { ...before.gatewayTargets.admin, basePath: "/broken" },
            }),
        );
    await dialog()
        .getByRole("button", { name: "Save service", exact: true })
        .click();
    await dialog().waitFor({ state: "hidden" });
    await check(
        "editing an admin target changes the actual Gateway route",
        async () => {
            assert.equal((await actual()).status(), 404);
            assert(
                (await entries()).find((entry) => entry.key === "audit-demo")
                    .gatewayConfigVersion > before.gatewayConfigVersion,
            );
        },
    );
    await serviceAction("audit-demo", "Rollback");
    await dialog()
        .getByRole("button", { name: "Confirm", exact: true })
        .click();
    await dialog().waitFor({ state: "hidden" });
    await check(
        "Gateway rollback restores the exact effective target and actual authorized response",
        async () => {
            const after = (await entries()).find(
                (entry) => entry.key === "audit-demo",
            );
            assert.deepEqual(after.gatewayTargets, before.gatewayTargets);
            assert(after.gatewayConfigVersion > before.gatewayConfigVersion);
            assert.equal((await actual()).status(), 200);
        },
    );
    const noHistory = {
        key: "audit-no-history",
        name: "No Gateway history",
        baseUrl: `http://127.0.0.1:${samplePort}`,
        scope: "audit-no-history",
        entryType: "none",
        enabled: true,
        gatewayTargets: {
            publicApi: { serviceKey: "audit-demo", basePath: "/api" },
        },
    };
    assert.equal(
        (
            await page.request.post(origin + "/api/services", {
                headers: { Origin: origin },
                data: noHistory,
            })
        ).status(),
        200,
    );
    await page.reload();
    await row(noHistory.key).getByRole("button", { name: "More actions", exact: true }).click();
    await check("rollback is unavailable without a previous configuration", async () => {
        assert.equal(await page.getByRole("menuitem", { name: "Rollback", exact: true }).count(), 0);
        const current = (await entries()).find((entry) => entry.key === noHistory.key);
        const response = await page.request.post(origin + "/api/services/" + noHistory.key + "/gateway/rollback", {
            headers: { Origin: origin },
            data: { expectedServiceId: current.id, expectedRevision: current.configurationRevision },
        });
        assert.equal(response.status(), 200);
        assert.equal((await response.json()).rolledBack, false);
    });
    await page.keyboard.press("Escape");

    await page.clock.install();
    await page.reload();
    let oldArrived, releaseOld;
    const oldStarted = new Promise((resolve) => {
            oldArrived = resolve;
        }),
        oldHeld = new Promise((resolve) => {
            releaseOld = resolve;
        });
    let oldStatus;
    await page.route(
        "**/api/services/status",
        async (route) => {
            const response = await route.fetch();
            oldStatus = await response.json();
            oldArrived();
            await oldHeld;
            await route.fulfill({ response });
        },
        { times: 1 },
    );
    await page.clock.fastForward(10001);
    await oldStarted;
    await new Promise((resolve) => setTimeout(resolve, 1100));
    await command({ action: "probe" });
    await serviceAction("audit-demo", "Edit");
    await dialog().locator("#service-name").fill("Updated while polling");
    await dialog()
        .getByRole("button", { name: "Save service", exact: true })
        .click();
    await dialog().waitFor({ state: "hidden" });
    const fresh = await (
        await page.request.get(origin + "/api/services/status")
    ).json();
    const freshDate = fresh.find(
        (status) => status.key === "audit-demo",
    ).checkedAt;
    assert.notEqual(
        freshDate,
        oldStatus.find((status) => status.key === "audit-demo").checkedAt,
    );
    const dateLabel = await page.evaluate(
        (value) => new Date(value).toLocaleString("en-US"),
        freshDate,
    );
    await openDetail("audit-demo");
    await page
        .getByTestId("service-status-audit-demo")
        .getByText(dateLabel, { exact: true })
        .waitFor();
    const finished = page.waitForResponse((response) =>
        response.url().endsWith("/api/services/status"),
    );
    releaseOld();
    await finished;
    await page.evaluate(async () => {
        await new Promise(requestAnimationFrame);
        await new Promise(requestAnimationFrame);
    });
    await check(
        "a held stale status response cannot overwrite the newer post-write probe",
        async () => {
            await page
                .getByTestId("service-status-audit-demo")
                .getByText(dateLabel, { exact: true })
                .waitFor();
        },
    );
    await page.route("**/api/services/status", (route) => route.abort(), {
        times: 1,
    });
    await page.clock.fastForward(10001);
    await check(
        "background polling failure is visible and clears after an actual successful poll",
        async () => {
            await page.getByText("Read failed", { exact: true }).waitFor();
            const recovered = page.waitForResponse(
                (response) =>
                    response.url().endsWith("/api/services/status") &&
                    response.status() === 200,
            );
            await page.clock.fastForward(10001);
            await recovered;
            await page
                .getByText("Read failed", { exact: true })
                .waitFor({ state: "hidden" });
        },
    );
    await page.screenshot({
        path: join(artifacts, "services-runtime-en.png"),
        fullPage: true,
    });
    await page.keyboard.press("Escape");
    await detail().waitFor({state:"hidden"});
    await serviceAction(manualKey, "Edit");
    await dialog().locator("#service-targets").fill("{broken");
    await dialog()
        .getByRole("button", { name: "Save service", exact: true })
        .click();
    const validation = dialog().getByRole("alert");
    await validation.waitFor();
    const message = await validation.textContent();
    await check(
        "a successful background poll retains the active form validation error",
        async () => {
            const polled = page.waitForResponse(
                (response) =>
                    response.url().endsWith("/api/services/status") &&
                    response.status() === 200,
            );
            await page.clock.fastForward(10001);
            await polled;
            assert.equal(await validation.textContent(), message);
            assert.equal(
                await dialog().locator("#service-targets").inputValue(),
                "{broken",
            );
        },
    );
    await dialog().locator("#service-targets").fill("{}");
    await dialog().locator("#service-name").focus();
    await page.keyboard.press("Tab");
    assert.equal(
        await dialog().getByRole("button", { name: "Gateway scope", exact: true })
            .evaluate((el) => el === document.activeElement),
        true,
    );
    await page.keyboard.press("Tab");
    assert.equal(
        await dialog()
            .locator("#service-scope")
            .evaluate((el) => el === document.activeElement),
        true,
    );
    await page.screenshot({
        path: join(artifacts, "services-editor-en.png"),
        fullPage: true,
    });
    await page.keyboard.press("Escape");
    await dialog().waitFor({ state: "hidden" });
    await chooseLanguage(page, "zh-CN");
    await page.goto(origin + "/services");
    await page.getByLabel("切换主题", { exact: true }).click();
    await openDetail("audit-demo");
    await page.screenshot({
        path: join(artifacts, "services-events-dark-zh.png"),
        fullPage: true,
    });
    await page.setViewportSize({ width: 360, height: 780 });
    await check(
        "service events and editor support narrow dark layout and keyboard dismissal",
        async () => {
            assert(
                await page.evaluate(
                    () => document.documentElement.scrollWidth <= innerWidth,
                ),
            );
            await page.keyboard.press("Escape");
            await detail().waitFor({state:"hidden"});
            await page.getByRole("button", { name: "新增应用", exact: true }).click();
            await page
                .getByRole("button", { name: "手动登记", exact: true })
                .click();
            await dialog().locator("#service-key").fill("audit-mobile");
            await page.screenshot({
                path: join(artifacts, "services-editor-mobile-dark-zh.png"),
                fullPage: true,
            });
            assert(
                await page.evaluate(
                    () => document.documentElement.scrollWidth <= innerWidth,
                ),
            );
            assert(
                await dialog().evaluate(
                    (el) =>
                        el.getBoundingClientRect().left >= 0 &&
                        el.getBoundingClientRect().right <= innerWidth,
                ),
            );
            await page.keyboard.press("Escape");
            await dialog().waitFor({ state: "hidden" });
        },
    );
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.getByLabel("切换主题", { exact: true }).click();
    await page.goto(origin + "/services");
}

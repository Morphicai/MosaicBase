import assert from "node:assert/strict";

export async function verifyAdminPreview({ core, http, platform, adminOrigin, browser, embed, password, project, operators }) {
    const appPath = app => `/admin/commerce/v1/apps/${app}`;
    const control = (app, resource, method, body) => http(core, appPath(app) + "/" + resource, { token: embed, method, body });
    const role = await platform("role", "POST", { name: "Preview operator" });
    await platform(`role/${role.id}/perms`, "PUT", { menuCodes: ["order-service:product:read", "order-service:product:write"] });
    await platform("user/role/update", "POST", { userIds: operators.map(operator => operator.id), roleId: String(role.id), type: "create" });

    const title = app => `Product in ${app}`;
    const salesPlan = app => ({ connectionId: `preview-mock-${app}`, enabled: true, source: "mosaic", amountMinor: 700, currency: "USD" });
    for (const { app } of operators) {
        await control(app, "provider-connections", "POST", {
            connectionId: salesPlan(app).connectionId, providerCode: "mock", mode: "mock", accountLabel: "Preview Mock", salesEnabled: true,
        });
        await control(app, "products", "POST", { productCode: "preview-pack", name: title(app) });
        await control(app, "products/preview-pack/channels", "PUT", salesPlan(app));
        await control(app, "products/preview-pack", "PATCH", { status: "active" });
    }
    await control("demo", "product-types/booking", "PUT", { expectedRevision: 0, name: "Booking", subscriptions: false, fields: [
        { key: "notice", type: "text", label: "Notice", public: true, required: true, localized: true },
    ] });
    await control("demo", "products", "POST", {
        productCode: "field-review", name: "Field review", typeKey: "booking",
        presentation: { shared: {}, localized: { "zh-CN": { notice: "原有预约说明" } } },
    });
    await control("demo", "products/field-review/channels", "PUT", salesPlan("demo"));

    for (const { app, account } of operators) {
        const other = operators.find(operator => operator.app !== app);
        const context = await browser.newContext({ locale: "en-US" });
        try {
            assert.equal((await context.request.post(adminOrigin + "/api/session", {
                headers: { Origin: adminOrigin }, data: { account, password },
            })).status(), 200, `Admin login failed for ${app}`);
            const page = await context.newPage();
            const dialog = page.getByRole("dialog");
            const productRow = name => page.getByRole("row").filter({ hasText: name });
            const preview = name => productRow(name).getByRole("button", { name: /^(预览|Preview)$/ }).click();
            await page.goto(`${adminOrigin}/commerce/product?app=${app}`);
            await productRow(title(app)).waitFor({ timeout: 30_000 });
            assert.equal(await productRow(title(other.app)).count(), 0);

            if (app === "demo") {
                await preview("Field review");
                await dialog.getByRole("button", { name: /^(确认上架|Confirm publication)$/ }).click();
                const editor = page.getByRole("dialog", { name: /^(编辑商品|Edit product)$/ });
                const english = editor.getByRole("textbox", { name: "Notice (en)", exact: true });
                const chinese = editor.getByRole("textbox", { name: "Notice (zh-CN)", exact: true });
                await editor.getByRole("alert").getByText("Missing required category field", { exact: true }).waitFor();
                assert.equal(await english.getAttribute("aria-invalid"), "true");
                assert.equal(await english.getAttribute("aria-describedby"), await editor.getByRole("alert").getAttribute("id"));
                await page.waitForFunction(id => document.activeElement?.id === id, await english.getAttribute("id"), { timeout: 5000 });
                assert.equal(await chinese.getAttribute("aria-invalid"), null);
                assert.equal(await chinese.inputValue(), "原有预约说明");
                await english.fill("Booking information");
                await editor.getByRole("button", { name: /^(保存|Save)$/ }).click();
                await editor.waitFor({ state: "hidden" });
                await preview("Field review");
                await dialog.getByRole("button", { name: /^(确认上架|Confirm publication)$/ }).click();
                await dialog.waitFor({ state: "hidden" });
                await productRow("Field review").getByText(/^(已上架|Published)$/).waitFor();
                console.log("PASS: publication error focuses the exact language field in ESMApp, retains draft values, and allows correction and publication");
            }

            await preview(title(app));
            await dialog.getByRole("heading", { name: title(app) }).waitFor();
            const login = await platform("login", "POST", { account, password });
            const { token } = await http(core, "/api/auth/embed/order-service/session", { method: "POST", token: login.accessToken, body: {} });
            assert.deepEqual((await http(core, "/admin/commerce/v1/apps", { token })).items, [app]);
            const fragment = (section, requestedApp) => "/admin/commerce/_esmapp/fragment?" + new URLSearchParams({
                protocolMajor: "1", appId: "order-service", instanceId: "commerce-orders", generation: "1", requestId: "1",
                pathname: "/" + section, search: "?app=" + requestedApp, hash: "", mount: "/commerce",
            });
            await http(core, fragment("product", other.app), { token, expected: 403 });
            await http(core, fragment("order", app), { token, expected: 403 });
            await http(core, appPath(other.app) + "/products", { token, expected: 403 });
            await http(core, appPath(other.app) + "/products/preview-pack/preview", { token, expected: 403 });
            await page.goto(`${adminOrigin}/commerce/product?app=${other.app}`);
            await page.getByRole("heading", { name: /^(你没有访问此工作区的权限|You do not have access to this workspace)$/ }).waitFor();
            assert.equal(await productRow(title(other.app)).count(), 0);
            console.log(`PASS ${project}: ${app} operator signs in, sees only own App and product preview, and is denied cross-App and order access`);
        } finally {
            await context.close();
        }
    }
}

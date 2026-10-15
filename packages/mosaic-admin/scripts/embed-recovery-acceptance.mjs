import assert from "node:assert/strict";

export async function exerciseEmbedBootstrapRecovery({
    page,
    origin,
    labels,
    check,
}) {
    const endpoint = "**/api/embed/audit-demo/session";
    await page.route(endpoint, (route) => route.abort(), { times: 1 });
    await page.goto(origin + "/embed/audit-demo");
    await check(
        "embedded identity network failure is visible and never reports a connected child",
        async () => {
            await page
                .getByRole("alert")
                .getByText(labels.embedUi.identityUnavailable, { exact: true })
                .waitFor();
            await page
                .getByText(labels.embedUi.connectionFailed, { exact: true })
                .waitFor();
            assert.equal(await page.locator("iframe").count(), 0);
        },
    );
    let externalRequested = false;
    const guard = (route) => {
        externalRequested = true;
        return route.abort();
    };
    await page.route("**://internal.invalid/**", guard);
    await page.route(
        endpoint,
        async (route) => {
            const response = await route.fetch();
            const session = await response.json();
            await route.fulfill({
                response,
                json: {
                    ...session,
                    entry: {
                        ...session.entry,
                        url: "http://internal.invalid/private/",
                    },
                },
            });
        },
        { times: 1 },
    );
    await page
        .getByRole("button", { name: labels.embedUi.retry, exact: true })
        .click();
    await check(
        "malformed identity cannot bootstrap an internal or cross-origin URL",
        async () => {
            await page
                .getByRole("alert")
                .getByText(labels.embedUi.identityUnavailable, { exact: true })
                .waitFor();
            assert.equal(await page.locator("iframe").count(), 0);
            assert.equal(externalRequested, false);
        },
    );
    await page.route(
        "**/admin/audit-demo/",
        (route) =>
            route.fulfill({
                status: 503,
                contentType: "text/plain",
                body: "Restarting",
            }),
        { times: 1 },
    );
    await page
        .getByRole("button", { name: labels.embedUi.retry, exact: true })
        .click();
    await check(
        "embedded HTML load failure has its own visible recoverable state",
        async () => {
            await page
                .getByRole("alert")
                .getByText(labels.embedUi.loadFailed, { exact: true })
                .waitFor();
            await page
                .getByText(labels.embedUi.connectionFailed, { exact: true })
                .waitFor();
        },
    );
    await page
        .getByRole("button", { name: labels.embedUi.retry, exact: true })
        .click();
    await page
        .frameLocator("iframe")
        .locator("#status")
        .getByText("Connected", { exact: true })
        .waitFor();
    await page.unroute("**://internal.invalid/**", guard);
    await check(
        "bootstrap retry obtains a fresh authorized session and restores actual child API access",
        async () => {
            assert.equal(
                await page.getByRole("main").getByRole("alert").count(),
                0,
            );
            await page
                .getByText(labels.embedUi.connected, { exact: true })
                .waitFor();
        },
    );
}

export async function exerciseEmbedRefreshRecovery({
    page,
    check,
    frameLocator,
}) {
    await page.route(
        "**/api/embed/audit-demo/session",
        (route) =>
            route.fulfill({
                status: 503,
                contentType: "application/json",
                body: '{"error":"unavailable"}',
            }),
        { times: 1 },
    );
    await frameLocator
        .getByRole("button", { name: "Refresh identity", exact: true })
        .click();
    await check(
        "refresh rejection is shown by both host and SDK consumer without a success badge",
        async () => {
            await page
                .getByRole("alert")
                .getByText("Identity expired", { exact: true })
                .waitFor();
            await page
                .getByText("Connection unavailable", { exact: true })
                .waitFor();
            assert.equal(
                await page
                    .getByText("Identity delivered", { exact: true })
                    .count(),
                0,
            );
            await frameLocator
                .locator("#status")
                .getByText("Identity unavailable. Retry.", { exact: true })
                .waitFor();
        },
    );
    await frameLocator
        .getByRole("button", { name: "Refresh identity", exact: true })
        .click();
    await check(
        "a subsequent authorized refresh recovers the child and clears the host error",
        async () => {
            await frameLocator
                .locator("#status")
                .getByText("Connected", { exact: true })
                .waitFor();
            await page
                .getByText("Identity delivered", { exact: true })
                .waitFor();
            assert.equal(
                await page.getByRole("main").getByRole("alert").count(),
                0,
            );
        },
    );
}

import assert from "node:assert/strict";
import { join } from "node:path";
import { runBetterAuthAcceptance } from "./better-auth-acceptance.mjs";

export async function runAuthManagementAcceptance({
    page,
    browser,
    origin,
    apiPort,
    root,
    realmKey,
    clientUserId,
    artifacts,
    password,
    check,
    chooseLanguage,
    command,
}) {
    page.setDefaultTimeout(20000);
    const summary = async () =>
        (await page.request.get(origin + "/api/auth/control/summary")).json();
    const snapshot = await summary();
    const realm = snapshot.realms.find((item) => item.realmKey === realmKey);
    const domain = snapshot.identityDomains.find(
        (item) => item.identityDomainId === realm.identityDomainId,
    );
    const originalPolicy = domain.linkPolicy;
    await chooseLanguage(page, "en-US");
    await page.goto(origin + "/auth-providers");
    await page.getByRole("tab", { name: "Advanced", exact: true }).click();
    const directory = page
        .locator("div.rounded-md")
        .filter({ hasText: domain.name });
    const dialog = () => page.getByRole("dialog");
    await directory
        .getByRole("button", { name: "Link policy", exact: true })
        .click();
    await dialog().locator("#domain-policy").fill("{");
    await dialog().getByRole("button", { name: "Save", exact: true }).click();
    await check(
        "invalid link-policy JSON keeps the draft and existing stored policy",
        async () => {
            await dialog()
                .getByRole("alert")
                .getByText("Enter valid JSON for the link policy.", {
                    exact: true,
                })
                .waitFor();
            assert.equal(
                await dialog().locator("#domain-policy").inputValue(),
                "{",
            );
            assert.deepEqual(
                (await summary()).identityDomains.find(
                    (item) => item.domainKey === domain.domainKey,
                ).linkPolicy,
                originalPolicy,
            );
        },
    );
    const invalid = {
        version: 1,
        trustedEmailSources: [],
        autoLinkEmailSources: ["google-id-token"],
        trustedPhoneSources: [],
        unverifiedEmailAction: "independent",
    };
    await dialog().locator("#domain-policy").fill(JSON.stringify(invalid));
    await dialog().getByRole("button", { name: "Save", exact: true }).click();
    await check(
        "server rejects auto-linking from an untrusted source without changing ownership policy",
        async () => {
            await dialog()
                .getByRole("alert")
                .getByText("Identity Domain link policy is invalid", {
                    exact: true,
                })
                .waitFor();
            assert.deepEqual(
                (await summary()).identityDomains.find(
                    (item) => item.domainKey === domain.domainKey,
                ).linkPolicy,
                originalPolicy,
            );
        },
    );
    const valid = {
        ...invalid,
        trustedEmailSources: ["google-id-token"],
        autoLinkEmailSources: [],
    };
    await dialog().locator("#domain-policy").fill(JSON.stringify(valid));
    await page.route(
        "**/api/auth/control/identity-domains/" +
            domain.domainKey +
            "/link-policy",
        (route) => route.abort(),
        { times: 1 },
    );
    await dialog().getByRole("button", { name: "Save", exact: true }).click();
    await check(
        "link-policy transport failure preserves input and permits a real retry",
        async () => {
            await dialog()
                .getByRole("alert")
                .getByText("Action failed. Try again.", { exact: true })
                .waitFor();
            assert.deepEqual(
                JSON.parse(
                    await dialog().locator("#domain-policy").inputValue(),
                ),
                valid,
            );
            assert.equal(
                await dialog()
                    .getByRole("button", { name: "Save", exact: true })
                    .isEnabled(),
                true,
            );
        },
    );
    await dialog().getByRole("button", { name: "Save", exact: true }).click();
    await dialog().waitFor({ state: "hidden" });
    await check(
        "a legal domain policy is stored and available when the editor reopens",
        async () => {
            assert.deepEqual(
                (await summary()).identityDomains.find(
                    (item) => item.domainKey === domain.domainKey,
                ).linkPolicy,
                valid,
            );
            await directory
                .getByRole("button", { name: "Link policy", exact: true })
                .click();
            assert.deepEqual(
                JSON.parse(
                    await dialog().locator("#domain-policy").inputValue(),
                ),
                valid,
            );
            await page.keyboard.press("Escape");
            await dialog().waitFor({ state: "hidden" });
        },
    );

    await directory
        .getByRole("button", { name: "Link policy", exact: true })
        .click();
    let releaseWrite, startedWrite;
    const heldWrite = new Promise((resolve) => {
            releaseWrite = resolve;
        }),
        started = new Promise((resolve) => {
            startedWrite = resolve;
        });
    let writes = 0;
    await page.route(
        "**/api/auth/control/identity-domains/" +
            domain.domainKey +
            "/link-policy",
        async (route) => {
            writes++;
            startedWrite();
            await heldWrite;
            await route.continue();
        },
        { times: 1 },
    );
    await dialog().getByRole("button", { name: "Save", exact: true }).click();
    await started;
    await check(
        "an in-flight authentication write locks input and keeps its dialog open",
        async () => {
            assert.equal(
                await dialog().locator("#domain-policy").isDisabled(),
                true,
            );
            assert.equal(
                await dialog()
                    .getByRole("button", { name: "Save", exact: true })
                    .isEnabled(),
                false,
            );
            await page.keyboard.press("Escape");
            assert.equal(await dialog().isVisible(), true);
            assert.equal(writes, 1);
        },
    );
    releaseWrite();
    await dialog().waitFor({ state: "hidden" });
    const fixture = await command({
        action: "auth-review-fixture",
        realmKey,
        actorUserId: clientUserId,
    });
    await page.reload();
    await page.getByRole("tab", { name: "Advanced", exact: true }).click();
    for (const [index, decision, label] of [
        [0, "no-transfer", "Keep current ownership"],
        [1, "manual-recovery-required", "Manual recovery required"],
    ]) {
        const id = fixture.ids[index],
            row = page.getByTestId("auth-dispute-" + id);
        await row.getByText(/Email · Open/).waitFor();
        assert(!(await row.innerText()).includes("undefined"));
        await row
            .getByRole("button", { name: "Record review", exact: true })
            .click();
        await dialog()
            .getByRole("combobox", { name: "Review decision", exact: true })
            .click();
        await page.getByRole("option", { name: label, exact: true }).click();
        await dialog()
            .getByRole("button", { name: "Confirm", exact: true })
            .click();
        await dialog().waitFor({ state: "hidden" });
        await check(
            `actual dispute ${decision} review reads back canonical identity and preserves the owner`,
            async () => {
                await row.getByText(label, { exact: true }).waitFor();
                assert.equal(
                    await row
                        .getByRole("button", {
                            name: "Record review",
                            exact: true,
                        })
                        .isEnabled(),
                    false,
                );
                const state = await command({ action: "auth-review-state" });
                assert.equal(state.ownerUserId, fixture.ownerUserId);
                const review = state.reviews.find((item) => item.id === id);
                assert.equal(review.decision, decision);
                const admin = await (
                    await page.request.get(origin + "/api/me")
                ).json();
                assert.equal(review.adminActorId, admin.id);
            },
        );
    }
    await check(
        "repeat dispute review returns conflict and does not create another audit",
        async () => {
            const response = await page.request.post(
                origin +
                    "/api/auth/control/identifier-disputes/" +
                    fixture.ids[0] +
                    "/review",
                {
                    headers: { Origin: origin },
                    data: { decision: "no-transfer" },
                },
            );
            assert.equal(response.status(), 409);
            assert.equal(
                (await command({ action: "auth-review-state" })).reviews.length,
                2,
            );
        },
    );
    await check(
        "runtime readiness describes actual persistent SQLite and development memory separately",
        async () => {
            const response = await page.request.get(
                origin + "/api/auth/control/readiness",
            );
            const readiness = await response.json();
            assert.equal(readiness.databaseProvider, "sqlite");
            assert.equal(readiness.persistentDatabase, true);
            assert.equal(readiness.atomicState, false);
            assert.equal(readiness.requiresSingleInstance, true);
            assert.equal(readiness.productionReady, false);
            await page
                .getByText("sqlite · Persistent", { exact: true })
                .waitFor();
            await page
                .getByText("memory · Development memory", { exact: true })
                .waitFor();
        },
    );
    await page.screenshot({
        path: join(artifacts, "auth-advanced-en.png"),
        fullPage: true,
    });
    await runBetterAuthAcceptance({
        command,
        page,
        browser,
        origin,
        apiPort,
        root,
        realmKey,
        artifacts,
        password,
        check,
        chooseLanguage,
    });
    await chooseLanguage(page, "zh-CN");
    await page.goto(origin + "/auth-providers");
}

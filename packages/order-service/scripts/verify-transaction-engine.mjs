import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { MosaicServiceClient } from "@mosaic-base/server-sdk";
import { CommerceServiceSdk } from "../../commerce-server-sdk/dist/index.js";
import { CommerceBuyerSdk } from "../../commerce-web-sdk/dist/index.js";

export async function verifyTransactionEngine({ core, portal, context, cookie, identity, serviceSdk, adminApi, dir, revokeDraftGrant, restoreDraftGrant, nextAuthWindow }) {
    const service = new CommerceServiceSdk(new MosaicServiceClient({ gatewayUrl: core, sdk: serviceSdk }), "demo");
    const headers = { Cookie: `clientAccessToken=${cookie}`, Origin: portal };
    async function request(path, method, data) {
        const response = await context.request.fetch(`${portal}/api${path}`, { method, headers, data });
        const json = await response.json();
        if (!response.ok()) throw Object.assign(new Error(json.msg || "Commerce request failed"), { status: response.status(), data: json });
        return json;
    }
    const browserSdk = new CommerceBuyerSdk({
        get: path => request(path, "GET"),
        post: (path, data) => request(path, "POST", data),
    }, "demo");

    const catalog = [
        { productCode: "dentistry-cleaning", name: "Dental cleaning voucher", kind: "dental", amountMinor: 700 },
        { productCode: "launch-bonus", name: "Launch campaign package", kind: "campaign", amountMinor: 900 },
    ];
    let fulfillmentCursor;
    let refundCursor;
    const voucherLedger = join(dir, "business-vouchers.sqlite");
    function issueVoucher(orderNo, kind) {
        return JSON.parse(execFileSync(process.execPath, ["--no-warnings", "-e", `
            const { DatabaseSync } = require("node:sqlite");
            const [path, orderNo, kind] = process.argv.slice(1);
            const db = new DatabaseSync(path);
            db.exec("CREATE TABLE IF NOT EXISTS voucher (order_no TEXT PRIMARY KEY, receipt TEXT NOT NULL)");
            const issued = db.prepare("INSERT OR IGNORE INTO voucher VALUES (?, ?)").run(orderNo, kind + ":" + orderNo).changes;
            const { receipt } = db.prepare("SELECT receipt FROM voucher WHERE order_no = ?").get(orderNo);
            console.log(JSON.stringify({ issued, receipt }));
            db.close();
        `, voucherLedger, orderNo, kind], { encoding: "utf8" }));
    }
    const evidence = [];
    for (const item of catalog) {
        // This is the business application's own catalog and fulfillment policy.
        const extension = { [item.kind]: { version: 1, data: { label: item.name, ruleRef: item.productCode }, buyerFields: ["label"] } };
        const input = {
            requestId: randomUUID(), handoff: true, userId: identity.userId, connectionId: "dynamic-automatic",
            productCode: item.productCode, name: item.name, orderExtensions: extension,
            pricing: { source: "mosaic", amountMinor: item.amountMinor, currency: "USD" },
        };
        const draft = await service.prepareTransaction(input);
        assert.deepEqual(await service.prepareTransaction(input), draft);
        await assert.rejects(() => service.prepareTransaction({ ...input, name: "Conflicting draft" }), { status: 409 });
        const quote = await browserSdk.getTransaction(draft.quoteId);
        assert.equal(quote.amountMinor, item.amountMinor);
        assert.deepEqual(quote.orderExtensions, { [item.kind]: { version: 1, data: { label: item.name } } });

        const order = await browserSdk.confirmTransaction(draft.quoteId);
        assert.equal((await browserSdk.confirmTransaction(draft.quoteId)).orderNo, order.orderNo);
        const payment = await browserSdk.startPayment(order.orderNo);
        assert.equal(payment.order.status, "paid");
        const captured = await service.getOrder(order.orderNo);
        assert.equal(captured.payment.status, "succeeded");
        assert.deepEqual(captured.extensions, extension);

        const handoff = await service.listFulfillments(fulfillmentCursor);
        const replay = await service.listFulfillments(fulfillmentCursor);
        assert.deepEqual(replay, handoff);
        const task = handoff.items.find(row => row.orderNo === order.orderNo);
        assert(task);
        // The issuer process exits after committing but before Commerce gets a report.
        const first = issueVoucher(task.orderNo, item.kind);
        assert.equal(first.issued, 1);
        const restarted = issueVoucher(task.orderNo, item.kind);
        assert.deepEqual(restarted, { issued: 0, receipt: first.receipt });
        assert.equal((await service.reportFulfillment(task.orderNo, restarted.receipt)).status, "succeeded");
        assert.equal((await service.reportFulfillment(task.orderNo, restarted.receipt)).attempts, 1);
        fulfillmentCursor = handoff.nextCursor;

        const refundInput = { requestId: randomUUID(), amountMinor: 200, reason: "Partial business refund" };
        const refund = await service.requestRefund(order.orderNo, refundInput);
        assert.equal((await service.requestRefund(order.orderNo, refundInput)).refundId, refund.refundId);
        assert.equal((await service.recoverRefund(order.orderNo, refund.refundId)).refundId, refund.refundId);
        for (let tries = 0; tries < 12; tries++) {
            const page = await service.listRefundChanges(refundCursor);
            if (page.items.some(change => change.refundId === refund.refundId && change.amountMinor === 200)) {
                refundCursor = page.nextCursor;
                break;
            }
            if (tries === 11) assert.fail("Approved refund did not arrive in original order's delivery stream");
            await delay(750);
        }

        const result = await browserSdk.getOrder(order.orderNo);
        assert.equal(result.delivery, "delivered");
        assert(result.refunds.some(row => row.refundId === refund.refundId && row.status === "approved"));
        const staff = await adminApi(`orders/${order.orderNo}`);
        assert.equal(staff.status, "paid");
        assert.deepEqual(staff.extensions, extension);
        evidence.push({ productCode: item.productCode, orderNo: order.orderNo, paymentId: captured.payment.paymentId,
            amountMinor: captured.amountMinor, refundId: refund.refundId, refundMinor: 200 });
    }
    console.log("PASS: dental and campaign purchases, handoff replay and original partial refunds");
    await nextAuthWindow();
    const checkOnlyDraft = await service.prepareTransaction({
        requestId: randomUUID(), userId: identity.userId, connectionId: "dynamic-automatic",
        productCode: "verification-only", name: "Verification only", pricing: { source: "mosaic", amountMinor: 700, currency: "USD" },
    });
    const checkOnly = await browserSdk.confirmTransaction(checkOnlyDraft.quoteId);
    assert.equal((await browserSdk.startPayment(checkOnly.orderNo)).order.status, "paid");
    assert.equal((await service.getOrder(checkOnly.orderNo)).payment.status, "succeeded");
    assert(!(await service.listFulfillments(fulfillmentCursor)).items.some(row => row.orderNo === checkOnly.orderNo));
    await assert.rejects(() => service.reportFulfillment(checkOnly.orderNo, "should-not-apply"), { status: 404 });
    const checkOnlyRefund = await service.requestRefund(checkOnly.orderNo, { requestId: randomUUID(), amountMinor: 200, reason: "SDK-only refund" });
    assert.equal((await service.recoverRefund(checkOnly.orderNo, checkOnlyRefund.refundId)).refundId, checkOnlyRefund.refundId);
    console.log("PASS: self-managed payment and original refund without delivery binding");
    const revoked = await service.prepareTransaction({
        requestId: randomUUID(), handoff: true, userId: identity.userId, connectionId: "dynamic-automatic",
        productCode: "revoked-item", name: "Revoked item", pricing: { source: "mosaic", amountMinor: 700, currency: "USD" },
    });
    await revokeDraftGrant();
    try {
        await assert.rejects(() => browserSdk.confirmTransaction(revoked.quoteId), { code: "quote_changed" });
        assert.equal((await service.getOrder(evidence[0].orderNo)).status, "paid");
    } finally {
        await restoreDraftGrant();
    }
    await assert.rejects(adminApi("products", "POST", {
        productCode: "unassigned-delivery", name: "Unassigned delivery", fulfillmentServiceKey: "commerce-ungranted",
    }), /403/);
    await adminApi("products", "POST", { productCode: "hosted-regression", name: "Hosted catalog regression" });
    const extension = { version: 1, data: { label: "Hosted", privateRef: "business-owned" }, buyerFields: ["label"] };
    await service.writeProductExtension("hosted-regression", "commerce-consumer", extension);
    assert.deepEqual(await service.getProductExtensions("hosted-regression"), { "commerce-consumer": extension });
    const binding = await adminApi("products/hosted-regression/channels", "PUT", {
        connectionId: "dynamic-automatic", enabled: true, source: "mosaic", amountMinor: 500, currency: "USD",
    });
    await adminApi("products/hosted-regression", "PATCH", { status: "active" });
    const [listed] = await browserSdk.listProducts();
    assert.equal(listed.productCode, "hosted-regression");
    assert.deepEqual(listed.extensions, { "commerce-consumer": { version: 1, data: { label: "Hosted" } } });
    const quote = await browserSdk.quote("hosted-regression", { bindingId: binding.bindingId });
    const hosted = await browserSdk.createOrder({ quoteId: quote.quoteId, requestId: randomUUID() });
    const hostedPayment = await browserSdk.startPayment(hosted.orderNo);
    assert.equal(hostedPayment.order.status, "paid");
    assert.equal(hostedPayment.order.delivery, "delivered");
    const staffHosted = await adminApi(`orders/${hosted.orderNo}`);
    assert.equal(staffHosted.fulfillment.status, "succeeded");
    assert(!staffHosted.product.fulfillmentKey);
    const hostedRefund = await adminApi(`orders/${hosted.orderNo}/refunds`, "POST", {
        requestId: randomUUID(), amountMinor: 100, reason: "Hosted partial refund",
    });
    for (let tries = 0; tries < 12; tries++) {
        const result = await adminApi(`orders/${hosted.orderNo}/refunds/${hostedRefund.refundId}/recover`, "POST", {});
        if (result.status === "approved") {
            assert.equal(result.currency, "USD");
            assert.equal(result.amountMinor, 100);
            break;
        }
        if (tries === 11) assert.fail("Hosted refund approval did not arrive");
        await delay(750);
    }
    console.log("PASS: managed product paid and refunded without explicit delivery configuration");
    await nextAuthWindow();
    await adminApi("subscription-groups/membership", "PUT", { name: "Membership" });
    assert((await adminApi("subscription-groups")).items.some(group => group.subscriptionGroup === "membership"));
    await adminApi("products", "POST", { productCode: "one-membership", name: "Membership", purchaseType: "subscription",
        subscriptionGroup: "membership" });
    const planBinding = await adminApi("products/one-membership/channels", "PUT", {
        connectionId: "dynamic-automatic", enabled: true, priceOptions: [
            { priceOptionId: "month", source: "mosaic", currency: "USD", amountMinor: 700, billingInterval: "month" },
            { priceOptionId: "quarter", source: "mosaic", currency: "USD", amountMinor: 1800, billingInterval: "quarter" },
            { priceOptionId: "year", source: "mosaic", currency: "USD", amountMinor: 6000, billingInterval: "year" },
        ],
    });
    await adminApi("products/one-membership", "PATCH", { status: "active" });
    const [planProduct] = await browserSdk.listProducts("membership");
    assert.deepEqual(planProduct.channels.map(option => option.billingInterval), ["month", "quarter", "year"]);
    const quarter = await browserSdk.quote("one-membership", { bindingId: planBinding.bindingId, priceOptionId: "quarter" });
    const quarterOrder = await browserSdk.createOrder({ quoteId: quarter.quoteId, requestId: randomUUID() });
    const quarterPaid = (await browserSdk.startPayment(quarterOrder.orderNo)).order;
    assert.equal(quarterPaid.status, "paid");
    assert.equal(quarterPaid.product.billingInterval, "quarter");
    assert.equal(quarterPaid.amountMinor, 1800);
    const annual = await browserSdk.quote("one-membership", { bindingId: planBinding.bindingId, priceOptionId: "year" });
    await assert.rejects(() => browserSdk.createOrder({ quoteId: annual.quoteId, requestId: randomUUID() }),
        { code: "subscription_group_occupied" });
    console.log(JSON.stringify({ externalCatalog: evidence, hostedOrderNo: hosted.orderNo,
        checkOnly: checkOnly.orderNo, quarterOrderNo: quarterOrder.orderNo, subscriptionId: quarterPaid.subscriptionId }, null, 2));
}

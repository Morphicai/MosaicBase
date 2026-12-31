import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { CommerceServiceSdk } from "../../packages/commerce-server-sdk/dist/index.js";
import { openHandoffConsumer } from "./handoff-consumer.mjs";

const serviceKey = "handoff-example";
const assignment = (orderNo, periodId = null, mode = "mock") => ({ orderNo, periodId, mode });
const approved = (orderNo, refundId, amountMinor) => ({ orderNo, refundId, amountMinor, currency: "USD", status: "approved" });

function fixture(t) {
    const directory = mkdtempSync(join(tmpdir(), "commerce-handoffs-"));
    const filename = join(directory, "delivery.sqlite");
    const orders = new Map();
    const pages = new Map();
    const calls = [];
    const reports = [];
    const consumers = new Set();
    let loseReceiptResponse = false;
    t.after(() => {
        for (const consumer of consumers) consumer.close();
        rmSync(directory, { recursive: true, force: true });
    });

    const key = (app, orderNo) => JSON.stringify([app, orderNo]);
    const client = {
        async call({ scope, targetServiceKey, path, method, query, body }) {
            assert.equal(scope, "commerce");
            assert.equal(targetServiceKey, "order-service");
            const [, app, route, orderNo, operation] = path.match(/^\/v1\/apps\/([^/]+)\/([^/]+)(?:\/([^/]+))?(?:\/([^/]+))?$/);
            calls.push({ app, route, cursor: query?.cursor });
            let data;
            if (route === "orders") {
                const order = orders.get(key(app, orderNo));
                assert(order, path);
                if (operation === "fulfillment") {
                    assert.equal(method, "PUT");
                    reports.push(body.receipt);
                    if (order.fulfillment) assert.equal(body.receipt, order.fulfillment.receipt);
                    order.fulfillment ??= { status: "succeeded", receipt: body.receipt };
                    if (loseReceiptResponse) {
                        loseReceiptResponse = false;
                        throw new Error("Receipt saved upstream, response lost");
                    }
                    data = order.fulfillment;
                } else {
                    assert.equal(method, "GET");
                    data = order;
                }
            } else {
                assert.equal(method, "GET");
                data = pages.get(key(app, route))?.(query?.cursor) ?? { items: [], nextCursor: null };
            }
            return { data: { code: 200, data: structuredClone(data) } };
        },
    };

    function open(appKey = "sample", environment = "sandbox", assignedService = serviceKey) {
        const commerce = new CommerceServiceSdk(client, appKey);
        const consumer = openHandoffConsumer({ filename, commerce, appKey, serviceKey: assignedService, environment });
        consumers.add(consumer);
        return { ...consumer, close() { consumers.delete(consumer); consumer.close(); } };
    }

    return {
        filename, open, calls, reports,
        dropReceiptResponse() { loseReceiptResponse = true; },
        order(orderNo, { appKey = "sample", periodId = null, mode = "mock" } = {}) {
            const record = {
                appKey, orderNo, status: "paid", verification: "confirmed", amountMinor: 100, currency: "USD",
                product: { fulfillmentServiceKey: serviceKey }, period: periodId ? { periodId } : null,
                payment: { mode, status: "succeeded", amountMinor: 100, currency: "USD" }, refunds: [],
            };
            orders.set(key(appKey, orderNo), record);
            return record;
        },
        page(route, items, { app = "sample", nextCursor = route + "-1", after } = {}) {
            pages.set(key(app, route), cursor => cursor === after ? { items, nextCursor } : { items: [], nextCursor: cursor ?? null });
        },
    };
}

test("full refund received first blocks repeated fulfillment, including after restart", async t => {
    const demo = fixture(t);
    const order = demo.order("fully-refunded");
    const refund = approved(order.orderNo, "full-refund", 100);
    order.refunds.push(refund);
    demo.page("refund-changes", [{ ...refund, periodId: null, mode: "mock" }]);
    demo.page("fulfillments", [assignment(order.orderNo)]);
    const before = demo.open();
    assert.equal(await before.consumeRefunds(), 1);
    before.close();

    const after = demo.open();
    assert.equal(await after.consumeFulfillments(), 1);
    demo.page("fulfillments", [assignment(order.orderNo)], { after: "fulfillments-1", nextCursor: "fulfillments-2" });
    assert.equal(await after.consumeFulfillments(), 1);
    assert.equal(await after.reportPending(), 0);
    assert.deepEqual(after.getCard(order.orderNo), { periodId: null, receipt: null, refundedMinor: 100, active: false });
    assert.equal(await after.consumeRefunds(), 0);
    assert(demo.calls.some(call => call.route === "refund-changes" && call.cursor === "refund-changes-1"));
});

test("full refund after issue revokes the card while retaining its receipt", async t => {
    const demo = fixture(t);
    const order = demo.order("delivered");
    demo.page("fulfillments", [assignment(order.orderNo)]);
    const consumer = demo.open();
    await consumer.consumeFulfillments();
    const issued = consumer.getCard(order.orderNo);
    assert(issued.active);
    await consumer.reportPending();
    assert.equal(order.fulfillment.receipt, issued.receipt);

    const refund = approved(order.orderNo, "later-refund", 100);
    order.refunds.push(refund);
    demo.page("refund-changes", [{ ...refund, periodId: null, mode: "mock" }]);
    await consumer.consumeRefunds();
    assert.deepEqual(consumer.getCard(order.orderNo), { ...issued, active: false, refundedMinor: 100 });
});

test("concurrent fulfillment polls keep one cursor and check refunds even before their stream", async t => {
    const demo = fixture(t);
    const refunded = demo.order("refunded-with-lagging-stream");
    refunded.refunds.push(approved(refunded.orderNo, "refund-with-lagging-stream", 100));
    demo.order("eligible-card");
    demo.page("fulfillments", [assignment(refunded.orderNo), assignment("eligible-card")]);
    const first = demo.open();
    const second = demo.open();
    assert.deepEqual((await Promise.all([first.consumeFulfillments(), second.consumeFulfillments()])).sort(), [0, 2]);
    assert.equal(first.getCard(refunded.orderNo).active, false);
    assert.equal(first.getCard(refunded.orderNo).receipt, null);
    assert(first.getCard("eligible-card").active);
    assert.equal(await second.reportPending(), 1);
    assert.equal(await first.reportPending(), 0);
    assert.deepEqual(demo.reports, [first.getCard("eligible-card").receipt]);
});

test("restarts across the cursor write and the lost receipt response keep one card", async t => {
    const demo = fixture(t);
    demo.order("card-order");
    demo.page("fulfillments", [assignment("card-order")]);
    const before = demo.open();
    const fault = new DatabaseSync(demo.filename);
    t.after(() => fault.close());
    fault.exec(`
        CREATE TRIGGER fail_cursor BEFORE INSERT ON delivery_cursors
        BEGIN SELECT RAISE(ABORT, 'Interrupted before saving cursor'); END;
    `);
    await assert.rejects(before.consumeFulfillments(), /Interrupted before saving cursor/);
    assert.equal(before.getCard("card-order"), null);
    before.close();
    fault.exec("DROP TRIGGER fail_cursor");

    const issued = demo.open();
    assert.equal(await issued.consumeFulfillments(), 1);
    const { receipt } = issued.getCard("card-order");
    assert(receipt);
    issued.close(); // Issuance and cursor committed. No receipt request sent.
    assert.equal(demo.reports.length, 0);

    const reporting = demo.open();
    assert.equal(await reporting.consumeFulfillments(), 0);
    demo.dropReceiptResponse();
    await assert.rejects(reporting.reportPending(), /response lost/);
    reporting.close();

    const recovered = demo.open();
    assert.equal(await recovered.reportPending(), 1);
    assert.equal(await recovered.reportPending(), 0);
    assert.equal(recovered.getCard("card-order").receipt, receipt);
    assert.deepEqual(demo.reports, [receipt, receipt]);
});

test("partial refund replay affects only the original period, app, service and environment", async t => {
    const demo = fixture(t);
    const first = demo.order("first", { periodId: "period-1" });
    demo.order("second", { periodId: "period-2" });
    demo.order("first", { appKey: "other", periodId: "period-1" });
    const refund = approved(first.orderNo, "partial-refund", 25);
    first.refunds.push(refund);
    const item = { ...refund, periodId: "period-1", mode: "mock" };
    demo.page("refund-changes", [item, item]);
    demo.page("fulfillments", [assignment("first", "period-1"), assignment("second", "period-2")]);
    demo.page("fulfillments", [assignment("first", "period-1")], { app: "other" });
    const consumer = demo.open();
    const other = demo.open("other");
    await consumer.consumeFulfillments();
    await other.consumeFulfillments();
    await consumer.consumeRefunds();
    demo.page("refund-changes", [item], { after: "refund-changes-1", nextCursor: "refund-changes-2" });
    await consumer.consumeRefunds();
    assert.equal(consumer.getCard("first").refundedMinor, 25);
    assert.equal(consumer.getCard("first").active, true);
    assert.equal(consumer.getCard("second").refundedMinor, 0);
    assert.equal(other.getCard("first").refundedMinor, 0);
    assert.equal(demo.open("sample", "live").getCard("first"), null);
    assert.equal(demo.open("sample", "sandbox", "another-service").getCard("first"), null);
    demo.page("fulfillments", [assignment("first", "period-1")]);
    const live = demo.open("sample", "live");
    await assert.rejects(live.consumeFulfillments(), /does not match/);
    assert.equal(demo.calls.filter(call => call.route === "fulfillments").at(-1).cursor, undefined);
    const another = demo.open("sample", "sandbox", "another-service");
    await assert.rejects(another.consumeFulfillments(), /does not match/);
    assert.equal(demo.calls.filter(call => call.route === "fulfillments").at(-1).cursor, undefined);
});

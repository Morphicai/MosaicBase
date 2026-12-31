import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";

// Reference policy for an unused service card. A partial refund records an
// adjustment. A full refund blocks issue or deactivates an already issued card.
export function openHandoffConsumer({ filename, commerce, appKey, serviceKey, environment }) {
    if (!appKey || !serviceKey || !["sandbox", "live"].includes(environment)) {
        throw new TypeError("App, service and delivery environment are required");
    }
    const scope = JSON.stringify([appKey, serviceKey, environment]);
    const db = new DatabaseSync(filename);
    db.exec(`
        PRAGMA busy_timeout = 5000;
        CREATE TABLE IF NOT EXISTS delivery_cursors (
            scope TEXT NOT NULL, stream TEXT NOT NULL, value TEXT NOT NULL,
            PRIMARY KEY (scope, stream)
        );
        CREATE TABLE IF NOT EXISTS delivery_orders (
            scope TEXT NOT NULL, order_no TEXT NOT NULL, period_id TEXT,
            amount_minor INTEGER NOT NULL, currency TEXT NOT NULL,
            receipt TEXT, reported INTEGER NOT NULL DEFAULT 0,
            PRIMARY KEY (scope, order_no)
        );
        CREATE TABLE IF NOT EXISTS delivery_refunds (
            scope TEXT NOT NULL, refund_id TEXT NOT NULL, order_no TEXT NOT NULL,
            amount_minor INTEGER NOT NULL,
            PRIMARY KEY (scope, refund_id),
            FOREIGN KEY (scope, order_no) REFERENCES delivery_orders (scope, order_no)
        );
    `);

    const getCursor = db.prepare("SELECT value FROM delivery_cursors WHERE scope = ? AND stream = ?");
    const saveCursor = db.prepare(`
        INSERT INTO delivery_cursors (scope, stream, value) VALUES (?, ?, ?)
        ON CONFLICT (scope, stream) DO UPDATE SET value = excluded.value
    `);
    const saveOrder = db.prepare(`
        INSERT INTO delivery_orders (scope, order_no, period_id, amount_minor, currency) VALUES (?, ?, ?, ?, ?)
        ON CONFLICT (scope, order_no) DO NOTHING
    `);
    const getOrder = db.prepare("SELECT * FROM delivery_orders WHERE scope = ? AND order_no = ?");
    const saveRefund = db.prepare(`
        INSERT INTO delivery_refunds (scope, refund_id, order_no, amount_minor) VALUES (?, ?, ?, ?)
        ON CONFLICT (scope, refund_id) DO NOTHING
    `);
    const getRefund = db.prepare("SELECT * FROM delivery_refunds WHERE scope = ? AND refund_id = ?");
    const refundTotal = db.prepare(`
        SELECT COALESCE(SUM(amount_minor), 0) AS amount FROM delivery_refunds WHERE scope = ? AND order_no = ?
    `);
    const issue = db.prepare("UPDATE delivery_orders SET receipt = ? WHERE scope = ? AND order_no = ?");
    const pending = db.prepare(`
        SELECT order_no, receipt FROM delivery_orders
        WHERE scope = ? AND receipt IS NOT NULL AND reported = 0 ORDER BY order_no
    `);
    const markReported = db.prepare(`
        UPDATE delivery_orders SET reported = 1 WHERE scope = ? AND order_no = ? AND receipt = ?
    `);
    const readCursor = stream => getCursor.get(scope, stream)?.value;

    function assertAssignment(item, order) {
        const payment = order.payment;
        if (item.orderNo !== order.orderNo || order.appKey !== appKey || order.status !== "paid" ||
            order.verification !== "confirmed" || payment?.status !== "succeeded" || payment.mode !== item.mode ||
            (payment.mode === "live" ? "live" : "sandbox") !== environment ||
            (order.period?.periodId ?? null) !== item.periodId ||
            order.product.fulfillmentServiceKey !== serviceKey ||
            !Number.isSafeInteger(payment.amountMinor) || payment.amountMinor <= 0 ||
            order.amountMinor !== payment.amountMinor || order.currency !== payment.currency) {
            throw new Error("Order does not match the verified fulfillment assignment");
        }
    }

    function applyOrder(order, item, stream) {
        saveOrder.run(scope, order.orderNo, item.periodId, order.amountMinor, order.currency);
        const stored = getOrder.get(scope, order.orderNo);
        if (stored.period_id !== item.periodId || stored.amount_minor !== order.amountMinor || stored.currency !== order.currency) {
            throw new Error("Order evidence differs from the stored assignment");
        }
        // Reading the original order also covers a refund the refund cursor
        // has not reached yet. Persist each approved refund only once.
        const approved = (order.refunds ?? []).filter(refund => refund.status === "approved");
        if (stream === "refund-changes" && !approved.some(refund =>
            refund.refundId === item.refundId && refund.amountMinor === item.amountMinor && refund.currency === item.currency)) {
            throw new Error("Refund change does not match the approved original order");
        }
        for (const refund of approved) {
            if (!refund.refundId || refund.orderNo !== order.orderNo || refund.currency !== order.currency ||
                !Number.isSafeInteger(refund.amountMinor) || refund.amountMinor <= 0 || refund.amountMinor > order.amountMinor) {
                throw new Error("Invalid approved refund evidence");
            }
            saveRefund.run(scope, refund.refundId, order.orderNo, refund.amountMinor);
            const persisted = getRefund.get(scope, refund.refundId);
            if (persisted.order_no !== order.orderNo || persisted.amount_minor !== refund.amountMinor) {
                throw new Error("Refund reference was reused with different evidence");
            }
        }
        const refunded = refundTotal.get(scope, order.orderNo).amount;
        if (refunded > order.amountMinor) throw new Error("Approved refunds exceed original payment");
        if (stream === "fulfillments" && order.fulfillment?.status === "succeeded" &&
            (!stored.receipt || stored.receipt !== order.fulfillment.receipt)) {
            throw new Error("Order was fulfilled outside this consumer");
        }
        if (stream === "fulfillments" && !stored.receipt && refunded < order.amountMinor) {
            issue.run("card-" + randomUUID(), scope, order.orderNo);
        }
    }

    async function consume(stream, list) {
        const cursor = readCursor(stream);
        const page = await list(cursor);
        if (!page.items.length) return 0;
        if (!page.nextCursor) throw new Error("Commerce omitted the cursor for a nonempty page");
        const orders = new Map();
        for (const item of page.items) {
            if (!orders.has(item.orderNo)) orders.set(item.orderNo, await commerce.getOrder(item.orderNo));
            assertAssignment(item, orders.get(item.orderNo));
        }

        db.exec("BEGIN IMMEDIATE");
        try {
            // Another process may have committed while this one was fetching.
            // Keep the newer cursor and let the next poll read from it.
            if (readCursor(stream) !== cursor) {
                db.exec("ROLLBACK");
                return 0;
            }
            for (const item of page.items) applyOrder(orders.get(item.orderNo), item, stream);
            saveCursor.run(scope, stream, page.nextCursor);
            db.exec("COMMIT");
            return page.items.length;
        } catch (error) {
            db.exec("ROLLBACK");
            throw error;
        }
    }

    return {
        consumeFulfillments: () => consume("fulfillments", cursor => commerce.listFulfillments(cursor)),
        consumeRefunds: () => consume("refund-changes", cursor => commerce.listRefundChanges(cursor)),
        async reportPending() {
            const receipts = pending.all(scope);
            for (const { order_no: orderNo, receipt } of receipts) {
                const result = await commerce.reportFulfillment(orderNo, receipt);
                if (result.status !== "succeeded" || result.receipt !== receipt) {
                    throw new Error("Commerce did not confirm the stored fulfillment receipt");
                }
                markReported.run(scope, orderNo, receipt);
            }
            return receipts.length;
        },
        getCard(orderNo) {
            const order = getOrder.get(scope, orderNo);
            if (!order) return null;
            const refundedMinor = refundTotal.get(scope, orderNo).amount;
            return {
                periodId: order.period_id,
                receipt: order.receipt,
                refundedMinor,
                active: Boolean(order.receipt) && refundedMinor < order.amount_minor,
            };
        },
        close: () => db.close(),
    };
}

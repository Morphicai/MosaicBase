import { randomBytes, randomUUID } from "node:crypto";
import { BILLING_INTERVAL_MONTHS, isBillingInterval, isMoney } from "@mosaic-base/commerce-contract";
import { isMockMerchant, openMockCatalog } from "./catalog.mjs";
import { MockError, openMockDatabase, transaction as inTransaction } from "./runtime.mjs";

function periodEnd(instant, interval, anchor = instant) {
    const date = new Date(instant);
    const day = new Date(anchor).getUTCDate();
    date.setUTCDate(1);
    date.setUTCMonth(date.getUTCMonth() + BILLING_INTERVAL_MONTHS[interval]);
    const lastDay = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
    date.setUTCDate(Math.min(day, lastDay));
    return date.toISOString();
}

const sameConnection = (left, right) => ["appKey", "connectionId", "accountId", "providerCode", "mode"].every(key => left?.[key] === right?.[key]);
const sameBuyer = (left, right) => left?.userId === right?.userId && left?.realmKey === right?.realmKey;

export function openMockStore(path, { apps, origin, refundDelay, fixtures = false }) {
    const db = openMockDatabase(path);
    db.exec(`CREATE TABLE IF NOT EXISTS payments (id TEXT PRIMARY KEY, ticket TEXT UNIQUE NOT NULL, body TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS refunds (id TEXT PRIMARY KEY, body TEXT NOT NULL, approve_at INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS events (id TEXT PRIMARY KEY, body TEXT NOT NULL, next_at INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0);`);
    const catalog = openMockCatalog(db);
    const readPayment = db.prepare("SELECT body FROM payments WHERE id = ?");
    const byTicket = db.prepare("SELECT body FROM payments WHERE ticket = ?");
    const updatePayment = db.prepare("UPDATE payments SET body = ? WHERE id = ?");
    const readRefund = db.prepare("SELECT body FROM refunds WHERE id = ?");
    const get = (statement, key) => { const row = statement.get(key); return row && JSON.parse(row.body); };
    const writePayment = record => updatePayment.run(JSON.stringify(record), record.request.paymentId);
    const transaction = callback => inTransaction(db, callback);

    function connection(value) {
        if (!value || value.providerCode !== "commerce-mock" || value.mode !== "mock" || !apps.has(value.appKey) ||
            !isMockMerchant(value.accountId) || typeof value.connectionId !== "string" || !value.connectionId) {
            throw new MockError(403, "Unknown Mock connection or merchant");
        }
        return value;
    }

    function payment(request) {
        connection(request.quote?.connection);
        const row = get(readPayment, request.paymentId);
        if (row && (!sameConnection(request.quote.connection, row.request.quote.connection) ||
            !sameBuyer(request.buyer, row.request.buyer) || request.orderNo !== row.request.orderNo ||
            request.quote.quoteId !== row.request.quote.quoteId || request.amountMinor !== row.request.amountMinor ||
            request.currency !== row.request.currency || request.billingInterval !== row.request.billingInterval ||
            (request.externalRef && request.externalRef !== row.result.externalRef))) {
            throw new MockError(409, "Payment reference conflicts with the stored attempt");
        }
        return row;
    }

    function notify(scope, externalRef, fields) {
        const { appKey, connectionId, accountId, mode, providerCode } = scope;
        const event = { eventId: randomUUID(), connection: { appKey, connectionId, accountId, mode, providerCode }, externalRef, ...fields };
        db.prepare("INSERT INTO events (id, body, next_at) VALUES (?, ?, ?)").run(event.eventId, JSON.stringify(event), Date.now());
    }

    function finish(row, close) {
        if (row.result.status !== "pending") return row.result;
        const { request } = row;
        const expires = Date.parse(request.quote.expiresAt);
        const expired = expires <= Date.now();
        const capturedAt = !close && !expired ? new Date().toISOString() : null;
        const externalRef = row.result.externalRef;
        row.result = { ...request, externalRef, status: capturedAt ? "succeeded" : "failed", evidence: {
            externalTransactionId: externalRef, externalAttemptId: `mock-attempt:${request.paymentId}`,
            amountMinor: request.amountMinor, currency: request.currency, state: capturedAt ? "captured" : "failed",
            providerStatus: close ? "canceled" : expired ? "expired" : "completed", capturedAt,
        } };
        if (capturedAt && request.billingInterval) {
            const binding = { appKey: request.appKey, connectionId: request.quote.connection.connectionId,
                externalSubscriptionId: `mock-sub:${request.paymentId}`, mode: "mock", buyer: request.buyer };
            const endsAt = periodEnd(capturedAt, request.billingInterval);
            row.subscription = { ...binding, revision: 1, status: "active", nextChargeAt: endsAt, cancelEffectiveAt: null };
            row.initial = { ...binding, kind: "initial", externalTransactionId: externalRef, productCode: request.productCode,
                amountMinor: request.amountMinor, currency: request.currency, startsAt: capturedAt, endsAt,
                attempts: [{ externalAttemptId: row.result.evidence.externalAttemptId, status: "succeeded", paidAt: capturedAt }] };
            row.result.initialSubscription = { subscription: row.subscription, transaction: row.initial };
        }
        writePayment(row);
        notify(request.quote.connection, externalRef, { kind: "payment", paymentId: request.paymentId });
        return row.result;
    }

    function start(request) {
        return transaction(() => {
            const prior = payment(request);
            if (prior) return prior.result;
            const quote = request.quote;
            const expires = Date.parse(quote.expiresAt);
            if (!isMoney(request) || !Number.isFinite(expires) || request.appKey !== quote.connection.appKey ||
                request.providerCode !== quote.connection.providerCode || request.mode !== quote.connection.mode ||
                (request.billingInterval !== undefined && !isBillingInterval(request.billingInterval)) ||
                request.productCode !== quote.productCode || request.amountMinor !== quote.amountMinor || request.currency !== quote.currency) {
                throw new MockError(409, "Payment terms do not match the quote");
            }
            if (expires <= Date.now()) throw new MockError(409, "Mock quote expired");
            if (quote.pricing.source === "provider") {
                const price = catalog.availablePrice(quote.connection.accountId, quote.pricing);
                if (price.amountMinor !== quote.amountMinor || price.currency !== quote.currency ||
                    price.billingInterval !== (request.billingInterval ?? null)) throw new MockError(409, "Mock price changed");
            }
            const ticket = randomBytes(32).toString("base64url");
            const row = { request, renewals: [], result: { ...request, status: "pending", externalRef: `mock:${request.paymentId}` } };
            if (quote.connection.accountId === "mock-manual") {
                row.result.checkout = { type: "browser-mf", paymentId: request.paymentId, capabilityId: "app.commerce-mock.payment",
                    contractMajor: 1, scope: "commerce-provider-mock", context: ticket, expiresAt: quote.expiresAt, origin };
            }
            db.prepare("INSERT INTO payments VALUES (?, ?, ?)").run(request.paymentId, ticket, JSON.stringify(row));
            return quote.connection.accountId === "mock-automatic" ? finish(row, false) : row.result;
        });
    }

    function refund(request, create) {
        const scope = connection(request.connection);
        const key = `${scope.connectionId}:${request.refundId}`;
        const prior = get(readRefund, key);
        if (prior) {
            if (!sameConnection(prior.request.connection, scope) || ["externalTransactionId", "amountMinor", "currency", "reason"].some(field => prior.request[field] !== request[field])) {
                throw new MockError(409, "Refund reference conflicts with the stored request");
            }
            return prior.result;
        }
        if (!create) return null;
        const original = get(readPayment, request.externalTransactionId.replace(/^mock:/, ""));
        if (original?.result.status !== "succeeded" || original.result.externalRef !== request.externalTransactionId ||
            !sameConnection(scope, original.request.quote.connection) || !isMoney(request) || request.currency !== original.request.currency) {
            throw new MockError(409, "Refund does not match a captured payment");
        }
        const { reserved } = db.prepare(`SELECT COALESCE(SUM(json_extract(body, '$.request.amountMinor')), 0) AS reserved
            FROM refunds WHERE json_extract(body, '$.request.externalTransactionId') = ?`).get(request.externalTransactionId);
        if (request.amountMinor > original.request.amountMinor - reserved) throw new MockError(409, "Refund exceeds captured payment");
        const result = { externalRefundId: `mock-refund:${request.refundId}`, externalTransactionId: request.externalTransactionId,
            amountMinor: request.amountMinor, currency: request.currency, status: refundDelay ? "pending_approval" : "approved" };
        db.prepare("INSERT INTO refunds VALUES (?, ?, ?)").run(key, JSON.stringify({ request, result }), refundDelay ? Date.now() + refundDelay : 0);
        if (!refundDelay) notify(scope, result.externalRefundId, { kind: "refund", refundId: request.refundId });
        return result;
    }

    function subscription(binding) {
        const row = get(readPayment, binding.externalSubscriptionId.replace(/^mock-sub:/, ""));
        const current = row?.subscription;
        if (!current || current.externalSubscriptionId !== binding.externalSubscriptionId || current.connectionId !== binding.connectionId ||
            current.appKey !== binding.appKey || current.mode !== binding.mode || !sameBuyer(current.buyer, binding.buyer)) {
            throw new MockError(404, "Mock subscription not found");
        }
        return row;
    }

    const operations = {
        connection: input => {
            const { accountId } = connection(input.connection);
            try {
                // Exercise the same read used for a payment query without creating an attempt.
                payment({ paymentId: "readiness", quote: { connection: input.connection } });
                return { accountId, transactionLookupReady: true };
            } catch {
                return { accountId, transactionLookupReady: false };
            }
        },
        products: input => catalog.listProducts(connection(input.connection).accountId, input.cursor),
        product: input => catalog.getProduct(connection(input.connection).accountId, input.productId),
        prices: input => catalog.listPrices(connection(input.connection).accountId, input.productId, input.cursor),
        price: input => catalog.getPrice(connection(input.connection).accountId, input.priceId),
        quote: input => {
            const price = catalog.availablePrice(connection(input.connection).accountId, input.price);
            return { amountMinor: price.amountMinor, currency: price.currency, subtotalMinor: price.amountMinor, taxMinor: 0 };
        },
        pay: start,
        payment: request => payment(request)?.result ?? { ...request, status: "pending" },
        close: request => transaction(() => {
            const row = payment(request);
            if (!row) throw new MockError(404, "Mock attempt not found");
            return finish(row, true);
        }),
        refund: request => transaction(() => refund(request, true)),
        "refund-status": request => refund(request, false),
        subscription: binding => subscription(binding).subscription,
        renewals: binding => subscription(binding).renewals,
        "cancel-subscription": binding => transaction(() => {
            const row = subscription(binding);
            const current = row.subscription;
            if (current.nextChargeAt) {
                row.subscription = { ...current, revision: current.revision + 1, cancelEffectiveAt: current.nextChargeAt, nextChargeAt: null };
                writePayment(row);
                notify(row.request.quote.connection, current.externalSubscriptionId, { kind: "subscription" });
            }
            return row.subscription;
        }),
    };

    return {
        operations,
        checkout(ticket, buyer, confirm) {
            const access = () => {
                const row = get(byTicket, ticket);
                if (!row || !sameBuyer(row.request.buyer, buyer)) throw new MockError(404, "Checkout not found");
                if (!row.result.checkout || row.result.status !== "pending" || Date.parse(row.request.quote.expiresAt) <= Date.now()) {
                    throw new MockError(409, "Checkout is closed");
                }
                if (confirm) finish(row, false);
                const { orderNo, amountMinor, currency } = row.request;
                return { orderNo, amountMinor, currency };
            };
            return confirm ? transaction(access) : access();
        },
        pendingEvents(limit = 20) {
            return db.prepare("SELECT id, body, attempts FROM events WHERE next_at <= ? ORDER BY next_at LIMIT ?").all(Date.now(), limit);
        },
        acknowledge(id) { db.prepare("DELETE FROM events WHERE id = ?").run(id); },
        retry(id, attempts) {
            db.prepare("UPDATE events SET next_at = ?, attempts = attempts + 1 WHERE id = ?")
                .run(Date.now() + Math.min(60_000, 500 * 2 ** attempts), id);
        },
        approveRefunds() {
            transaction(() => {
                const rows = db.prepare("SELECT id, body FROM refunds WHERE approve_at > 0 AND approve_at <= ? LIMIT 20").all(Date.now());
                for (const { id, body } of rows) {
                    const row = JSON.parse(body);
                    row.result.status = "approved";
                    db.prepare("UPDATE refunds SET body = ?, approve_at = 0 WHERE id = ?").run(JSON.stringify(row), id);
                    notify(row.request.connection, row.result.externalRefundId, { kind: "refund", refundId: row.request.refundId });
                }
            });
        },
        fixturePrice({ accountId, priceId, amountMinor, status }) {
            if (!fixtures) throw new MockError(404, "Fixture unavailable");
            if (!isMockMerchant(accountId)) throw new MockError(400, "Unknown Mock merchant");
            const price = catalog.getPrice(accountId, priceId);
            catalog.apply(accountId, { prices: [{ ...price, amountMinor, status }] });
        },
        fixtureRenewal({ binding, outcome }) {
            if (!fixtures) throw new MockError(404, "Fixture unavailable");
            return transaction(() => {
                const row = subscription(binding);
                const current = row.subscription;
                let renewal = row.renewals.at(-1);
                if (outcome === "failed" && !renewal && current.nextChargeAt) {
                    const startsAt = current.nextChargeAt;
                    const endsAt = periodEnd(startsAt, row.request.billingInterval, row.initial.startsAt);
                    const externalTransactionId = `mock-renewal:${row.request.paymentId}`;
                    renewal = { ...row.initial, kind: "renewal", externalTransactionId, startsAt, endsAt,
                        attempts: [{ externalAttemptId: `${externalTransactionId}:1`, status: "failed", paidAt: null }] };
                    row.renewals.push(renewal);
                    current.nextChargeAt = endsAt;
                    current.status = "past_due";
                } else if (outcome === "recovered" && renewal?.attempts.at(-1)?.status === "failed") {
                    renewal.attempts.push({ externalAttemptId: `${renewal.externalTransactionId}:2`, status: "succeeded", paidAt: renewal.startsAt });
                    current.status = "active";
                } else if (outcome === "ended" && current.cancelEffectiveAt && current.status !== "canceled") {
                    current.status = "canceled";
                } else {
                    throw new MockError(409, "Unknown renewal fixture transition");
                }
                current.revision++;
                writePayment(row);
                notify(row.request.quote.connection, current.externalSubscriptionId, { kind: "subscription" });
                return renewal ?? null;
            });
        },
        close() { db.close(); },
    };
}

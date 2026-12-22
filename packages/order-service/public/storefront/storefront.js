import { createModuleLoader, readPublicBootstrap, startShell } from "@mosaic-base/shell/bootstrap";

const products = document.querySelector("#products");
const orderBox = document.querySelector("#order");
const status = document.querySelector("#status");
const signIn = document.querySelector("#sign-in");
signIn.href = `/auth?redirect=${encodeURIComponent(location.pathname + location.search)}`;
const paymentsLoader = createModuleLoader({ target: "browser" });
let registry;

async function request(path, body) {
    const options = body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {};
    const response = await fetch(new URL(path, location.href), { ...options, cache: "no-store" });
    const result = await response.json();
    if (!response.ok || result.code !== 200) {
        if (response.status === 401) signIn.hidden = false;
        const error = new Error(result.msg || `Request failed (${response.status})`);
        error.status = response.status;
        throw error;
    }
    return result.data;
}

function amount({ amountMinor, currency }) {
    const format = new Intl.NumberFormat(undefined, { style: "currency", currency });
    return format.format(amountMinor / (10 ** format.resolvedOptions().maximumFractionDigits));
}

function element(tag, value) {
    const node = document.createElement(tag);
    node.textContent = value;
    return node;
}

function action(label, execute) {
    const button = element("button", label);
    button.onclick = async () => {
        button.disabled = true;
        status.textContent = "";
        try { await execute(); }
        catch (error) { status.textContent = error.message; }
        finally { button.disabled = false; }
    };
    return button;
}

function orderLink(orderNo) {
    const link = element("a", orderNo);
    const url = new URL(location.href);
    url.searchParams.set("order", orderNo);
    link.href = url;
    return link;
}

function showSubscription(detail, subscription) {
    const panel = element("div", "");
    const route = `subscriptions/${subscription.subscriptionId}`;
    const labels = { active: "Active", past_due: "Past due", canceled: "Canceled" };
    panel.append(element("h3", "Subscription"), element("p", labels[subscription.status]),
        element("p", `Next charge: ${subscription.nextChargeAt ?? "—"}`),
        element("p", `Latest paid period ends: ${subscription.paidThrough ?? "—"}`));
    if (subscription.cancelEffectiveAt) {
        panel.append(element("p", `Cancellation effective: ${subscription.cancelEffectiveAt}`));
    } else if (subscription.status !== "canceled") {
        panel.append(action("Cancel at period end", async () => {
            const current = await request(`${route}/cancel`, {});
            panel.remove();
            showSubscription(detail, current);
        }));
    }
    const periods = element("ul", "");
    for (const period of subscription.periods) {
        const item = element("li", `${period.startsAt} – ${period.endsAt} · ${period.paidAt ? "Paid" : "Unpaid"} · `);
        item.append(orderLink(period.orderNo));
        periods.append(item);
    }
    panel.append(periods);
    detail.append(panel);
}

async function showOrder(order) {
    const detail = element("section", "");
    detail.append(element("h2", order.product.name), element("p", `Order ${order.orderNo}`),
        element("p", `${amount(order)} · ${order.status === "paid" ? (order.payment?.mode === "mock" ? "Paid (simulation)" : "Paid") : "Awaiting payment"}`));
    if (order.payment) detail.append(element("p", `Payment ${order.payment.paymentId} · ${order.payment.status}`));
    if (order.fulfillment?.receipt) detail.append(element("p", `Sample receipt ${order.fulfillment.receipt}`));
    if (order.refunds?.length) {
        const refunds = element("ul", "");
        const states = { requested: "Requested", unknown: "Pending verification", pending_approval: "Pending approval",
            approved: "Approved", rejected: "Rejected", failed: "Failed" };
        for (const refund of order.refunds) refunds.append(element("li", `${amount(refund)} · ${states[refund.status]} · ${refund.refundId}`));
        detail.append(element("h3", "Refunds"), refunds);
    }
    if (order.status === "pending" && order.kind !== "subscription_renewal" && order.quote?.mode === "mock") {
        const retry = order.payment?.status === "failed";
        detail.append(action(retry ? "Retry simulated payment" : "Confirm simulated payment", async () => {
            const next = await request(`orders/${order.orderNo}/pay`, retry ? { retryOf: order.payment.paymentId } : {});
            await showOrder(next);
            if (next.checkout) await openCheckout(next);
        }));
        if (order.quote.connection.capability && order.payment?.status === "pending" && order.payment.externalRef) {
            detail.append(action("Cancel payment", async () => {
                const next = await request(`orders/${order.orderNo}/payments/${order.payment.paymentId}/checkout/cancel`, {});
                await showOrder(next);
            }));
        }
    }
    orderBox.replaceChildren(detail);
    if (order.subscriptionId) {
        const subscription = await request(`subscriptions/${order.subscriptionId}`);
        showSubscription(detail, subscription);
    }
}

async function openCheckout(order) {
    const checkout = order.checkout;
    if (checkout.paymentId !== order.payment?.paymentId || !(Date.parse(checkout.expiresAt) > Date.now())) {
        throw new Error("This checkout is no longer available.");
    }
    if (checkout.type === "redirect") {
        const url = new URL(checkout.url);
        if (url.protocol !== "https:" || url.origin !== checkout.origin || url.username || url.password) throw new Error("Unexpected checkout URL.");
        location.assign(url.href);
        return;
    }
    if (checkout.type === "browser-mf") {
        if (checkout.origin !== location.origin) throw new Error("Unexpected checkout origin.");
        registry ??= readPublicBootstrap("commerce-storefront").catch(error => { registry = undefined; throw error; });
        const bootstrap = await registry;
        if (bootstrap.modules[checkout.capabilityId]?.contractMajor !== checkout.contractMajor) {
            throw new Error("This checkout version is unavailable. Reload the shop to continue.");
        }
        const shell = await startShell({ bootstrap, loader: paymentsLoader, host: {
            apiBaseUrl: new URL("/api", location.origin).href, contractMajors: { [checkout.capabilityId]: checkout.contractMajor },
            capabilityOptions: { [checkout.capabilityId]: { scope: checkout.scope } },
        } });
        const refresh = async () => {
            try {
                for (let attempt = 0; attempt < 10; attempt++) {
                    const original = await request(`orders/${order.orderNo}`);
                    const finished = original.status === "paid" || original.payment?.status === "failed";
                    if (attempt === 0 || finished) await showOrder(original);
                    if (finished) break;
                    await new Promise(resolve => setTimeout(resolve, 750));
                }
            } catch (error) { status.textContent = error.message; }
            finally { await shell.dispose(); }
        };
        try {
            const provider = await shell.getSdk(checkout.capabilityId);
            await provider.open(checkout, { container: document.body, onReturn: refresh });
        } catch (error) {
            await shell.dispose();
            throw error;
        }
        return;
    }
    if (checkout.type !== "mock" || order.payment.mode !== "mock") throw new Error("This checkout is unavailable.");
    const dialog = element("dialog", "");
    const title = element("h2", "Simulated checkout");
    title.id = "checkout-title";
    dialog.setAttribute("aria-labelledby", title.id);
    const message = element("p", "");
    message.setAttribute("role", "status");
    const route = `orders/${encodeURIComponent(order.orderNo)}/payments/${encodeURIComponent(checkout.paymentId)}/checkout`;
    const submit = async path => {
        pay.disabled = true;
        cancel.disabled = true;
        message.textContent = "";
        try {
            const updated = await request(path, {});
            dialog.close();
            await showOrder(updated);
        } catch (error) {
            message.textContent = error.message;
            pay.disabled = false;
            cancel.disabled = false;
        }
    };
    const pay = element("button", "Pay " + amount(order));
    pay.onclick = () => submit(route);
    const cancel = element("button", "Cancel payment");
    cancel.onclick = () => submit(route + "/cancel");
    const back = element("button", "Back to order");
    back.onclick = () => dialog.close();
    const actions = element("div", "");
    actions.className = "checkout-actions";
    actions.append(pay, back, cancel);
    dialog.append(title, element("p", order.product.name), element("p", "Order " + order.orderNo),
        element("p", "Test payment. No money will be collected."), actions, message);
    dialog.addEventListener("close", () => dialog.remove(), { once: true });
    document.body.append(dialog);
    dialog.showModal();
}

function billingFields() {
    const form = element("form", "");
    for (const [name, label, type, pattern] of [
        ["email", "Billing email", "email"], ["countryCode", "Billing country (two-letter code)", "text", "[A-Za-z]{2}"],
        ["postalCode", "Billing postal code", "text", "[A-Za-z0-9 -]{1,24}"],
    ]) {
        const input = element("input", "");
        Object.assign(input, { name, type, required: name !== "postalCode" });
        if (pattern) input.pattern = pattern;
        const field = element("label", label + " ");
        field.append(input);
        form.append(field);
    }
    form.addEventListener("submit", event => event.preventDefault());
    return form;
}

function showProduct(product) {
    const card = element("article", "");
    const selector = element("select", "");
    selector.setAttribute("aria-label", "Payment channel");
    for (const { bindingId, providerCode, mode, label } of product.channels) {
        const option = element("option", `${label ?? providerCode} · ${mode}`);
        option.value = bindingId;
        selector.append(option);
    }
    const price = element("p", "");
    const billing = billingFields();
    const review = element("div", "");
    const suffix = { month: " / month", quarter: " / quarter", year: " / year" }[product.billingInterval] ?? "";
    const key = `commerce:purchase:${location.pathname}:${product.productCode}`;
    const readPending = () => JSON.parse(sessionStorage.getItem(key));
    const controls = () => {
        const pending = readPending();
        const channel = product.channels.find(item => item.bindingId === selector.value);
        selector.disabled = Boolean(pending);
        price.textContent = channel.price ? amount(channel.price) + suffix : "Final price calculated from billing details";
        billing.hidden = Boolean(pending || channel.price);
        buy.textContent = pending ? "Continue purchase" : "Buy";
        buy.hidden = !pending && review.hasChildNodes();
    };
    const placeOrder = async purchase => {
        const pending = readPending();
        if (pending && pending.quoteId !== purchase.quoteId) throw new Error("Continue the pending purchase first.");
        sessionStorage.setItem(key, JSON.stringify(purchase));
        review.replaceChildren();
        controls();
        let order;
        try {
            const { quoteId, requestId } = purchase;
            order = await request("orders", { quoteId, requestId });
        } catch (error) {
            if (error.status === 404 || error.status === 409) {
                sessionStorage.removeItem(key);
                controls();
            }
            throw error;
        }
        const url = new URL(location.href);
        url.searchParams.set("order", order.orderNo);
        history.replaceState(null, "", url);
        sessionStorage.removeItem(key);
        controls();
        await showOrder(order);
    };
    const buy = action("Buy", async () => {
        const pending = readPending();
        if (pending) return placeOrder(pending);
        const bindingId = selector.value;
        const input = { bindingId };
        if (!billing.hidden) {
            if (!billing.reportValidity()) return;
            const { email, countryCode, postalCode } = Object.fromEntries(new FormData(billing));
            input.billing = { email, countryCode: countryCode.toUpperCase(), ...(postalCode ? { postalCode } : {}) };
        }
        const quote = await request(`products/${encodeURIComponent(product.productCode)}/quotes`, input);
        if (selector.value !== bindingId || readPending()) return;
        const breakdown = (label, amountMinor) => element("p", `${label} ${amount({ amountMinor, currency: quote.currency })}`);
        review.replaceChildren(breakdown("Subtotal", quote.subtotalMinor), breakdown("Tax", quote.taxMinor),
            element("p", `Total ${amount(quote)} ${quote.currency}${suffix}`),
            action("Confirm order", () => placeOrder({ quoteId: quote.quoteId, bindingId, requestId: crypto.randomUUID() })),
            action("Get a new quote", async () => { review.replaceChildren(); controls(); }));
        controls();
    });
    selector.onchange = () => {
        review.replaceChildren();
        controls();
    };
    card.append(element("h2", product.name));
    if (product.channels.length > 1) card.append(selector);
    const pending = readPending();
    if (pending?.bindingId && product.channels.some(channel => channel.bindingId === pending.bindingId)) selector.value = pending.bindingId;
    card.append(price, billing, review, buy);
    controls();
    return card;
}

async function start() {
    const { items } = await request("products");
    status.textContent = items.length ? "" : "No products are on sale.";
    for (const product of items) products.append(showProduct(product));
    const existing = new URL(location.href).searchParams.get("order");
    if (existing && /^[a-f0-9-]{36}$/.test(existing)) await showOrder(await request(`orders/${existing}`));
}

start().catch(error => { status.textContent = error.message; });

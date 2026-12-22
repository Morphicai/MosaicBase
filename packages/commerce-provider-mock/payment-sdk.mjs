import { defineSdk } from "@mosaic-base/app-runtime";

function nodePayment(call) {
    return {
        modes: ["mock"], priceSources: ["mosaic", "provider"], checkout: "browser-mf",
        inspectConnection: connection => call("connection", { connection }),
        pay: request => call("pay", request),
        query: request => call("payment", request),
        closeCheckout: request => call("close", request),
        catalog: {
            listProducts: (connection, cursor) => call("products", { connection, cursor }),
            getProduct: (connection, productId) => call("product", { connection, productId }),
            listPrices: (connection, productId, cursor) => call("prices", { connection, productId, cursor }),
            getPrice: (connection, priceId) => call("price", { connection, priceId }),
        },
        quote: request => call("quote", request),
        refunds: { idempotentRequest: true, request: request => call("refund", request), query: request => call("refund-status", request) },
        subscriptions: {
            getSubscription: binding => call("subscription", binding),
            listRenewals: binding => call("renewals", binding),
            cancelAtPeriodEnd: binding => call("cancel-subscription", binding),
        },
    };
}

function browserPayment(scope) {
    return {
        async open(action, { container, onReturn }) {
            const url = `/api/${scope}/v1/checkout`;
            const request = async pathname => {
                const response = await fetch(url + pathname, {
                    method: "POST", credentials: "same-origin", cache: "no-store",
                    headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ticket: action.context }),
                });
                if (!response.ok) throw new Error("The original checkout is no longer available.");
                return response.json();
            };
            const session = await request("/details");
            const dialog = document.createElement("dialog");
            const title = document.createElement("h2");
            title.textContent = "Simulated checkout";
            dialog.setAttribute("aria-label", title.textContent);
            const order = document.createElement("p");
            order.textContent = `Order ${session.orderNo}`;
            const status = document.createElement("p");
            status.setAttribute("role", "status");
            const pay = document.createElement("button");
            const format = new Intl.NumberFormat(undefined, { style: "currency", currency: session.currency });
            pay.textContent = `Pay ${format.format(session.amountMinor / 10 ** format.resolvedOptions().maximumFractionDigits)}`;
            const back = document.createElement("button");
            back.textContent = "Back to order";
            back.onclick = () => dialog.close();
            pay.onclick = async () => {
                pay.disabled = true;
                try {
                    await request("/confirm");
                    dialog.close();
                } catch (error) {
                    status.textContent = error.message;
                    pay.disabled = false;
                }
            };
            dialog.append(title, order, status, pay, back);
            dialog.addEventListener("close", () => { dialog.remove(); onReturn(); }, { once: true });
            container.append(dialog);
            dialog.showModal();
        },
    };
}

export default defineSdk(({ target, options }) => target === "node" ? nodePayment(options.call) : browserPayment(options.scope));

import { CommerceBuyerSdk } from "../../packages/commerce-web-sdk/src/index.ts";

const root = "/api/commerce-demo/v1";
const element = id => document.getElementById(id);
const price = amount => `USD ${(amount / 100).toFixed(2)}`;
const notice = element("notice");
const dialog = element("quote");
const confirm = element("confirm");
const refund = element("refund");
let orderNo = new URL(location.href).searchParams.get("order");
let pending;
let busy = false;

async function request(url, method = "GET", body) {
    const response = await fetch(url, {
        method, cache: "no-store",
        ...(body && { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
    });
    const data = await response.json();
    if (!response.ok) throw Object.assign(new Error(data.message || data.msg || "请求未完成"), { status: response.status, data });
    return data;
}

const sdk = new CommerceBuyerSdk({
    get: path => request("/api" + path),
    post: (path, body) => request("/api" + path, "POST", body),
}, "demo");

async function run(work) {
    if (busy) return;
    busy = true;
    confirm.disabled = refund.disabled = true;
    notice.textContent = "";
    try {
        await work();
    } catch (error) {
        notice.textContent = error.status === 401 || error.code === "sign_in" ? "请先登录，然后继续购买。" :
            (error.code === "transport" ? "请求未完成，可重试或刷新原订单。" : error.message);
    } finally {
        busy = false;
        confirm.disabled = refund.disabled = false;
    }
}

async function refresh() {
    if (!orderNo || busy && element("result").hidden) return;
    const current = orderNo;
    const [order, fulfillment] = await Promise.all([
        sdk.getOrder(current), request(`${root}/orders/${encodeURIComponent(current)}`),
    ]);
    if (current !== orderNo) return;
    element("result").hidden = false;
    element("order-link").href = "/shop/orders/" + encodeURIComponent(current);
    const payment = order.status === "paid" ? "已支付" : "待付款";
    const progress = fulfillment.receipt ? ` · 履约凭证 ${fulfillment.receipt}` :
        order.status === "paid" ? " · 等待业务履约" : "";
    const refundLabel = fulfillment.amountApplied ? ` · 业务已收到退款 ${price(fulfillment.amountApplied)}` :
        order.refunds?.length ? " · 退款处理中" : "";
    element("order-status").textContent = `${order.product.name} · ${payment} ${price(order.amountMinor)}${progress}${refundLabel}`;
    refund.hidden = order.status !== "paid" || !!fulfillment.amountApplied;
}

confirm.addEventListener("click", () => run(async () => {
    if (!pending) return;
    const order = await sdk.confirmTransaction(pending.quoteId);
    orderNo = order.orderNo;
    const url = new URL(location.href);
    url.searchParams.set("order", orderNo);
    history.replaceState(null, "", url);
    element("result").hidden = false;
    dialog.close();
    pending = undefined;
    const payment = await sdk.startPayment(orderNo);
    if (payment.canOpen) notice.textContent = "请打开原订单继续付款。";
    await refresh();
}));
refund.addEventListener("click", () => run(async () => {
    await request(`${root}/orders/${encodeURIComponent(orderNo)}/refund`, "POST");
    await refresh();
}));

const requests = new Map();
const { catalog } = await request(root + "/catalog");
for (const [code, item] of Object.entries(catalog)) {
    const card = document.createElement("article");
    card.className = "card";
    const name = document.createElement("h2");
    name.textContent = item.name;
    const description = document.createElement("p");
    description.textContent = item.description;
    const cost = document.createElement("p");
    cost.textContent = price(item.amountMinor);
    const button = document.createElement("button");
    button.textContent = `购买${item.name}`;
    button.addEventListener("click", () => run(async () => {
        if (!requests.has(code)) requests.set(code, crypto.randomUUID());
        const draft = await request(`${root}/drafts/${code}/${requests.get(code)}`, "POST");
        pending = await sdk.getTransaction(draft.quoteId);
        if (Date.parse(pending.expiresAt) <= Date.now()) {
            requests.delete(code);
            throw new Error("报价已过期，请重新购买。");
        }
        requests.delete(code);
        element("quote-detail").textContent = `${pending.name} · ${price(pending.amountMinor)}`;
        dialog.showModal();
    }));
    card.append(name, description, cost, button);
    element("catalog").append(card);
}
if (orderNo) void refresh().catch(error => { notice.textContent = error.message; });
setInterval(() => { if (orderNo && !busy) void refresh().catch(() => {}); }, 5_000);

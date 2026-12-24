import React from "react";
import { renderToString } from "react-dom/server";
import { OrderWorkspace } from "./order-workspace";
import { loadOrderWorkspace } from "./order-workspace-data";
import { OrderFulfillment } from "./orders";

export function renderFulfillmentSummary(order, locale) {
  const t = (zh, en) => locale.startsWith("zh") ? zh : en;
  return renderToString(<div className="grid gap-4" data-commerce-fulfillment-ssr>
    <h1 className="break-all text-lg font-semibold">{order.orderNo}</h1>
    <OrderFulfillment order={order} t={t} />
  </div>);
}

export async function renderOrderWorkspace({ api, orderNo, locale, perms, identifierPrefix }) {
  const snapshot = { ...(await loadOrderWorkspace(api, orderNo)), orderNo, locale, perms };
  return {
    html: renderToString(<OrderWorkspace snapshot={snapshot} />, { identifierPrefix }),
    snapshot,
  };
}

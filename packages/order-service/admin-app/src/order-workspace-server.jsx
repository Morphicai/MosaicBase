import React from "react";
import { renderToString } from "react-dom/server";
import { OrderWorkspace } from "./order-workspace";
import { loadOrderWorkspace } from "./order-workspace-data";

export async function renderOrderWorkspace({ api, orderNo, locale, perms, identifierPrefix }) {
  const snapshot = { ...(await loadOrderWorkspace(api, orderNo)), orderNo, locale, perms };
  return {
    html: renderToString(<OrderWorkspace snapshot={snapshot} />, { identifierPrefix }),
    snapshot,
  };
}

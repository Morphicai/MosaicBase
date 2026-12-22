import React from "react";
import "./order-workspace.css";
import { hydrateRoot } from "react-dom/client";
import { OverlayContainer } from "@mosaic-admin/ui/overlay-container";
import { OrderWorkspace } from "./order-workspace";

export function activate({ root, overlayRoot, snapshot, identifierPrefix, navigate, location, request }) {
  const api = async (path, method = "GET", body) => {
    const response = await request(`${encodeURIComponent(snapshot.appKey)}/${path}`, {
      method,
      ...(body === undefined ? {} : {
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }),
    });
    const result = await response.json();
    if (!response.ok || result.code !== 200) {
      const error = new Error(result.msg || `HTTP ${response.status}`);
      error.status = response.status;
      error.details = result.data;
      throw error;
    }
    return result.data;
  };

  const selectOrder = orderNo => {
    const current = location.getSnapshot();
    const params = new URLSearchParams(current.search);
    if (orderNo) params.set("order", orderNo);
    else params.delete("order");
    const query = params.toString();
    navigate({ ...current, search: query ? "?" + query : "" });
  };

  let ready;
  function Workspace() {
    React.useEffect(ready, []);
    return <OverlayContainer.Provider value={overlayRoot}>
      <OrderWorkspace {...{ snapshot, api, selectOrder }} />
    </OverlayContainer.Provider>;
  }
  const rendered = new Promise(resolve => { ready = resolve; });
  const app = hydrateRoot(root, <Workspace />, { identifierPrefix });
  return { ready: rendered, dispose: () => app.unmount() };
}

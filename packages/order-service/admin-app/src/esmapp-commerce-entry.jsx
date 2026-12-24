import React, { useCallback } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router";
import { activateESMAppRouter } from "@norejs/esmapp/react-router";
import { useESMAppHostData } from "@norejs/esmapp/react";
import { OverlayContainer } from "@mosaic-admin/ui/overlay-container";
import { App, fetchResult } from "./main.jsx";
import "./style.css";

function Workspace({ context }) {
  const [params, setParams] = useSearchParams();
  const { pathname, state } = useLocation();
  const navigate = useNavigate();
  const snapshot = context.snapshot;
  const host = useESMAppHostData();
  const request = useCallback(async (path, _token, method = "GET", body) =>
    fetchResult(await context.request(path, {
      method,
      ...(body === undefined ? {} : {
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }),
    })), [context]);
  const selection = { app: params.get("app") ?? snapshot.appKey, order: params.get("order") };
  function updateSearch(values, options = {}) {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(values)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    if (next.toString() !== params.toString()) setParams(next, {
      preventScrollReset: true,
      ...options,
    });
  }

  function select(app, order) {
    if (!order && state?.orderOpenedFromList === params.get("order")) {
      navigate(-1);
      return;
    }
    const previousState = { orderCursorTrail: state?.orderCursorTrail };
    updateSearch({
      app: app && (order || app !== selection.app) ? app : params.get("app"),
      order,
    }, order ? { state: { ...previousState, orderOpenedFromList: order } }
      : { replace: true, state: previousState });
  }
  return <OverlayContainer.Provider value={context.overlayRoot}><App request={request} hostContext={{ ...snapshot, locale: host?.locale ?? snapshot.locale, theme: host?.theme ?? snapshot.theme, token: "esmapp", overlayRoot: context.overlayRoot }}
    route={{ pathname, selection, select, params, state, updateSearch }} /></OverlayContainer.Provider>;
}

export function activate(context) {
  const layout = context.getHostContext()?.layout?.content;
  for (const [key, property] of Object.entries({
    maxWidth: "max-width", paddingInline: "padding-inline", paddingBlock: "padding-block",
  })) {
    if (layout?.[key]) context.root.style.setProperty(`--commerce-content-${property}`, layout[key]);
  }
  return activateESMAppRouter(context, <Workspace context={context} />);
}

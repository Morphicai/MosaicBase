import { openPaddleCheckout } from "@mosaic-base/commerce-provider-paddle/web";
import { createBrowserLocaleHost, createModuleLoader, readPublicBootstrap, startShell } from "@mosaic-base/shell/bootstrap";

const apiBaseUrl = new URL("/api", location.origin).href;
const loader = createModuleLoader({ target: "browser" });

async function read(path, envelope = true) {
  const response = await fetch(path, { cache: "no-store", signal: AbortSignal.timeout(10_000) });
  if (!response.ok) throw new Error("Shop configuration unavailable");
  const body = await response.json();
  if (!envelope) return body;
  if (body?.code !== 200) throw new Error("Shop configuration unavailable");
  return body.data;
}

export async function startStorefront() {
  const app = new URLSearchParams(location.search).get("app");
  const query = app ? "?" + new URLSearchParams({ app }) : "";
  const [config, bootstrap] = await Promise.all([read(`/${location.pathname.split("/")[1]}/config.json${query}`, false), readPublicBootstrap("commerce-storefront")]);
  const locale = createBrowserLocaleHost();
  const shell = await startShell({ bootstrap, loader, host: {
    apiBaseUrl,
    storageArea: localStorage,
    contractMajors: { "auth.client": 1 },
    httpPolicies: { "auth.client": { credentials: "same-origin" } },
    capabilityOptions: { "auth.client": { realmKey: config.realmKey }, "platform.locale": locale },
  } });
  try {
    const auth = await shell.getSdk("auth.client");
    const [nav] = await Promise.all([
      read("/api/public/site-navigation").catch(() => []),
      locale.initialize().catch(() => {}),
      auth.getUser(),
    ]);
    const safeLinks = nav.filter(link => typeof link.href === "string" && /^\/(?!\/)[a-zA-Z0-9/_-]+$/.test(link.href));
    return { config, bootstrap, loader, auth, locale, nav: safeLinks, shell };
  } catch (error) {
    await shell.dispose();
    throw error;
  }
}

export async function openBuyerSdk(runtime, userId) {
  const shell = await startShell({ bootstrap: runtime.bootstrap, loader, host: {
    apiBaseUrl, storageArea: localStorage, subject: { realmKey: runtime.config.realmKey, userId },
    contractMajors: { "commerce.buyer": 1 },
    httpPolicies: { "commerce.buyer": { credentials: "same-origin" } },
    capabilityOptions: { "commerce.buyer": { appKey: runtime.config.appKey } },
  } });
  try {
    return { sdk: await shell.getSdk("commerce.buyer"), close: () => shell.dispose() };
  } catch (error) {
    await shell.dispose();
    throw error;
  }
}

export function safeReturn(raw, allowed) {
  if (!raw || !raw.startsWith("/") || raw.startsWith("//")) return null;
  const url = new URL(raw, location.origin);
  return url.origin === location.origin && allowed.includes(url.pathname) ? url.pathname + url.search + url.hash : null;
}

export function pendingPurchase(config, userId) {
  if (!userId) return null;
  const key = "mosaic-commerce:intent:" + JSON.stringify([config.appKey, config.realmKey, userId]);
  return {
    read() {
      try { return JSON.parse(sessionStorage.getItem(key)); } catch { return null; }
    },
    save(value) { sessionStorage.setItem(key, JSON.stringify(value)); },
    clear() { sessionStorage.removeItem(key); },
  };
}


let paddleScript;
function loadPaddle() {
  paddleScript ??= new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://cdn.paddle.com/paddle/v2/paddle.js";
    script.onload = () => window.Paddle ? resolve(window.Paddle) : reject(new Error("Paddle checkout unavailable"));
    script.onerror = () => reject(new Error("Paddle checkout unavailable"));
    document.head.append(script);
  }).catch(error => { paddleScript = undefined; throw error; });
  return paddleScript;
}

export async function openOriginalPaddleCheckout(appKey, orderNo, paymentId, signal, onComplete) {
  const path = [appKey, orderNo, paymentId].map(encodeURIComponent);
  const response = await fetch(`/api/commerce/v1/apps/${path[0]}/orders/${path[1]}/payments/${path[2]}/paddle-checkout`, {
    method: "POST", credentials: "same-origin", cache: "no-store", signal,
  });
  if (!response.ok) throw new Error("Paddle checkout unavailable");
  const { code, data } = await response.json();
  if (code !== 200 || data?.type !== "paddle" || data.mode !== "sandbox") throw new Error("Paddle checkout unavailable");
  const paddle = await loadPaddle();
  if (!signal.aborted) openPaddleCheckout(paddle, data, location.origin, onComplete);
}

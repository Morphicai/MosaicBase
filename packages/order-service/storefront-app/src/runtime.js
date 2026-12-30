import { PUBLIC_SITE_NAMESPACE, parsePublicSiteMenu, parseResolvedSiteConfig, resolvePublicSiteCopy } from "@mosaic-base/site-contract";
import { parseMosaicPageMount } from "@mosaic-base/common/dist/utils/mosaic-link";
import { joinPortalPath } from "@mosaic-base/common/dist/utils/portal-origin";
import { createCheckoutStorage } from "@mosaic-base/commerce-web-sdk";
import { bindRegistry, createBrowserLocaleHost, createModuleLoader, officialCapability, officialModule, startShell } from "@mosaic-base/shell/bootstrap";

const apiBaseUrl = new URL("/api", location.origin).href;
const loader = createModuleLoader({ target: "browser" });

function refreshRequired(cause) {
  return Object.assign(new Error("Refresh to load the store configuration", { cause }), { code: "registry_refresh" });
}

const documentLoader = {
  load: definition => loader.load(definition).catch(error => { throw refreshRequired(error); }),
};
const mountedPath = document.querySelector('meta[name="mosaic-shop-path"]')?.content;
export const shopPath = mountedPath === "/__MOSAIC_SHOP_MOUNT__" ? "/" : mountedPath || "/";
export const shopRoute = suffix => joinPortalPath(shopPath, suffix);

const navigationMount = parseMosaicPageMount(document.getElementById("mosaic-shop-navigation")?.textContent);
const initialLocale = JSON.parse(document.getElementById("mosaic-shop-locale")?.textContent || "null");
export const shopLocale = createBrowserLocaleHost(initialLocale?.supportedLocales?.length ? initialLocale : undefined);

function documentBootstrap(appId) {
  try {
    const json = document.getElementById("mosaic-browser-registry")?.textContent;
    return bindRegistry(JSON.parse(json), appId, "browser");
  } catch (error) {
    throw refreshRequired(error);
  }
}

async function read(path, envelope = true) {
  const response = await fetch(path, { cache: "no-store", signal: AbortSignal.timeout(10_000) });
  if (!response.ok) throw new Error("Shop configuration unavailable");
  const body = await response.json();
  if (!envelope) return body;
  if (body?.code !== 200) throw new Error("Shop configuration unavailable");
  return body.data;
}

function safeLink(href) {
  if (typeof href !== "string") return false;
  try {
    const url = new URL(href, location.origin);
    return !url.username && !url.password && (url.protocol === "https:" ||
      url.protocol === "http:" && location.protocol === "http:");
  } catch { return false; }
}

export async function readStorefrontChrome(locale) {
  const language = new URLSearchParams({ language: locale });
  const messages = new URLSearchParams({ locale });
  const [site, menu, navigation, dictionary] = await Promise.all([
    read("/api/public/site?" + language).then(parseResolvedSiteConfig).catch(() => null),
    read("/api/public/site/menu?" + language).then(parsePublicSiteMenu).catch(() => null),
    read("/api/public/site-navigation?chrome=1").catch(() => null),
    read("/api/i18n/" + PUBLIC_SITE_NAMESPACE + "?" + messages).catch(() => undefined),
  ]);
  const links = items => (items || []).filter(item => safeLink(item.href));
  const nav = links(Array.isArray(navigation) ? navigation : navigation?.items);
  const homeHref = safeLink(navigation?.homeHref) ? navigation.homeHref : null;
  return { site, menu: menu && links(menu), nav, homeHref, copy: resolvePublicSiteCopy(locale, dictionary) };
}

export async function startStorefront() {
  const app = new URLSearchParams(location.search).get("app");
  const query = app ? "?" + new URLSearchParams({ app }) : "";
  const bootstrap = documentBootstrap("commerce-storefront");
  const config = await read(shopRoute("/config.json") + query, false);
  const authKey = officialCapability(bootstrap, "mosaic.auth");
  const navigationKey = officialCapability(bootstrap, "mosaic.navigation");
  const localeKey = officialCapability(bootstrap, "mosaic.locale");
  const navigationMajor = officialModule(bootstrap, "mosaic.navigation")?.contractMajor;
  const shell = await startShell({ bootstrap, loader: documentLoader, host: {
    apiBaseUrl,
    storageArea: localStorage,
    contractMajors: { [authKey]: 1, [navigationKey]: navigationMajor === 2 ? 2 : 1 },
    httpPolicies: { [authKey]: { credentials: "same-origin" } },
    capabilityOptions: { [authKey]: { realmKey: config.realmKey, applicationKey: config.applicationKey }, [localeKey]: shopLocale,
      [navigationKey]: navigationMajor === 2 ? { version: 2, mount: navigationMount } : config.navigation },
  } });
  try {
    const auth = config.publicOnly ? null : await shell.getSdk(authKey);
    if (config.siteLogin && typeof auth?.restoreSession === "function") await auth.restoreSession();
    else await auth?.getUser();
    const localHref = async path => {
      const navigation = await shell.getSdk(navigationKey);
      return navigationMajor === 2 ? navigation.href(path) : navigation.href(path, { local: true });
    };
    return { config, bootstrap, loader, auth, shell, localHref };
  } catch (error) {
    await shell.dispose();
    throw error;
  }
}

export async function openBuyerSdk(runtime, userId) {
  const buyerKey = requireBuyerCapability(runtime.bootstrap);
  const shell = await startShell({ bootstrap: runtime.bootstrap, loader: documentLoader, host: {
    apiBaseUrl, storageArea: localStorage, subject: { realmKey: runtime.config.realmKey, userId },
    contractMajors: { [buyerKey]: 1 },
    httpPolicies: { [buyerKey]: { credentials: "same-origin" } },
    capabilityOptions: { [buyerKey]: { appKey: runtime.config.appKey } },
  } });
  try {
    return { sdk: await shell.getSdk(buyerKey), close: () => shell.dispose() };
  } catch (error) {
    await shell.dispose();
    throw error;
  }
}

function requireBuyerCapability(bootstrap) {
  const definition = officialModule(bootstrap, "mosaic.commerce.buyer");
  if (!definition?.enabled || definition.contractMajor !== 1) {
    throw refreshRequired(new Error("Compatible buyer capability unavailable in the document projection"));
  }
  return officialCapability(bootstrap, "mosaic.commerce.buyer");
}

export async function openCheckoutSdk(appKey, authOptions) {
  const bootstrap = documentBootstrap("commerce-checkout");
  const authKey = officialCapability(bootstrap, "mosaic.auth");
  const buyerKey = requireBuyerCapability(bootstrap);
  const hasAuth = Boolean(authOptions?.realmKey && officialModule(bootstrap, "mosaic.auth")?.enabled);
  const shell = await startShell({ bootstrap, loader: documentLoader, host: {
    apiBaseUrl, storageArea: localStorage,
    contractMajors: {
      [buyerKey]: 1,
      ...(hasAuth ? { [authKey]: 1 } : {}),
    },
    httpPolicies: {
      [buyerKey]: { credentials: "same-origin" },
      ...(hasAuth ? { [authKey]: { credentials: "same-origin" } } : {}),
    },
    capabilityOptions: {
      [buyerKey]: { appKey },
      ...(hasAuth ? {
        [authKey]: {
          realmKey: authOptions.realmKey,
          ...(authOptions.applicationKey ? { applicationKey: authOptions.applicationKey } : {}),
        },
      } : {}),
    },
  } });
  try {
    const [sdk, auth] = await Promise.all([
      shell.getSdk(buyerKey),
      hasAuth ? shell.getSdk(authKey).catch(() => null) : Promise.resolve(null),
    ]);
    if (auth && typeof auth.getUser === "function") {
      await auth.getUser().catch(() => null);
    }
    return { sdk, auth, bootstrap, loader, close: () => shell.dispose() };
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
  return createCheckoutStorage(sessionStorage, {
    appKey: config.appKey,
    realmKey: config.realmKey,
    userId,
  });
}

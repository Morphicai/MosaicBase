import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import { ArrowLeft } from "lucide-react";
import { createCheckoutBrowserAdapter, notifyCheckoutOpener } from "@mosaic-base/commerce-web-sdk/browser";
import { ThemeProvider } from "../../../site-kit/src/design-system/ThemeProvider";
import { SiteButton as Button } from "../../../site-kit/src/components/layout/SiteButton";
import { SiteHeaderView } from "../../../site-kit/src/components/layout/SiteHeaderView";
import { SiteAppearance } from "../../../site-kit/src/components/layout/SitePreferences";
import { siteSignInPath } from "../../../site-kit/src/lib/auth-return-path";
import { writingDirection } from "../../../site-kit/src/lib/locale";
import { openCheckoutSdk, readStorefrontChrome, shopLocale } from "./runtime";
import { CheckoutPanel, safeReturnLink } from "./CheckoutPanel";
import "./style.css";
import "./checkout.css";

const mountedPath = document.querySelector('meta[name="mosaic-checkout-path"]')?.content || "/checkout";
const mount = mountedPath === "/__MOSAIC_CHECKOUT_MOUNT__" ? "/checkout" : mountedPath;
const currentPath = location.pathname.replace(/\/$/, "");
const rawSuffix = currentPath.startsWith(mount + "/") ? currentPath.slice(mount.length + 1) : "";
const checkoutId = /^[a-f0-9-]{36}$/i.test(rawSuffix) ? rawSuffix : "";
const login = JSON.parse(document.getElementById("mosaic-checkout-login")?.textContent || "{}").checkoutLogin;
const signIn = siteSignInPath(location.pathname + "?resume=1", login?.realmKey, login?.applicationKey);

function redirectStorageKey() {
  return "mosaic:checkout:redirect:" + checkoutId;
}

function wasReturningFromRedirect(order) {
  try {
    const paymentId = sessionStorage.getItem(redirectStorageKey());
    if (!paymentId || paymentId !== order?.payment?.paymentId) return false;
    sessionStorage.removeItem(redirectStorageKey());
    return true;
  } catch {
    return false;
  }
}

function notifyOpenerIfPresent(snapshot) {
  if (!checkoutId || !window.opener) return;
  const candidates = [];
  if (snapshot?.returnUrl) {
    try { candidates.push(new URL(snapshot.returnUrl, location.origin).origin); } catch {}
  }
  if (document.referrer) {
    try { candidates.push(new URL(document.referrer).origin); } catch {}
  }
  candidates.push(location.origin);
  for (const targetOrigin of new Set(candidates)) {
    notifyCheckoutOpener(checkoutId, targetOrigin);
  }
}

function Link(props) {
  return <a {...props} />;
}

function CheckoutHeader({ locale }) {
  const [chrome, setChrome] = useState(null);
  useEffect(() => {
    let current = true;
    readStorefrontChrome(locale).then(value => { if (current) setChrome(value); });
    return () => { current = false; };
  }, [locale]);
  if (!chrome) return <div className="site-header shop-header-placeholder" aria-hidden="true" />;
  return <SiteHeaderView {...chrome} language={locale} pathname={location.pathname} Link={Link}
    nav={[]} languageControl={<SiteAppearance copy={chrome.copy} />} />;
}

function Checkout() {
  const locale = useSyncExternalStore(shopLocale.subscribe, shopLocale.getLocale);
  const t = (en, zh) => locale.startsWith("zh") ? zh : en;
  const [flow, setFlow] = useState(null);
  const [runtimeCtx, setRuntimeCtx] = useState(null);
  const [loading, setLoading] = useState(Boolean(checkoutId && login?.appKey));
  const [initError, setInitError] = useState(checkoutId && login?.appKey ? "" : "invalid_session");
  const [manualMock, setManualMock] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const [returnHref, setReturnHref] = useState(null);
  const [hasOrder, setHasOrder] = useState(false);
  const region = useRef(null);

  useEffect(() => {
    if (!checkoutId || !login?.appKey) return;
    let active = true;
    let loadStale = false;
    let acquired = null;
    let activeFlow = null;
    let unsubscribeAuth = null;
    let onFocusCheck = null;
    setLoading(true);
    setInitError("");
    setManualMock(null);
    setReturnHref(null);
    setHasOrder(false);

    (async () => {
      acquired = await openCheckoutSdk(login.appKey, {
        realmKey: login.realmKey,
        applicationKey: login.applicationKey,
      });
      if (!active) {
        void acquired.close();
        return;
      }
      let currentUserId = acquired.auth?.getState?.()?.user?.userId ?? null;
      if (typeof acquired.auth?.onAuthStateChange === "function") {
        unsubscribeAuth = acquired.auth.onAuthStateChange((_event, state) => {
          if (!active) return;
          const nextUserId = state?.user?.userId ?? null;
          if (nextUserId !== currentUserId) {
            currentUserId = nextUserId;
            loadStale = true;
            activeFlow?.dispose();
            activeFlow = null;
            setFlow(null);
            setManualMock(null);
            setReturnHref(null);
            setHasOrder(false);
            if (!nextUserId) {
              setInitError("sign_in");
              setLoading(false);
            } else {
              setAttempt(count => count + 1);
            }
          }
        });
      }
      if (typeof acquired.auth?.getUser === "function") {
        onFocusCheck = () => { void acquired.auth.getUser().catch(() => {}); };
        window.addEventListener("focus", onFocusCheck);
      }
      setRuntimeCtx(acquired);
      const resumed = await acquired.sdk.resumeCheckout(checkoutId);
      if (!active || loadStale) {
        resumed.dispose();
        if (!active) void acquired.close();
        return;
      }
      activeFlow = resumed;
      const snap = resumed.snapshot();
      setReturnHref(safeReturnLink(snap?.returnUrl, currentPath));
      setHasOrder(Boolean(snap?.order));
      const returned = snap?.order ? wasReturningFromRedirect(snap.order) : false;
      if (snap?.order?.status === "paid") {
        notifyOpenerIfPresent(snap);
        const destination = safeReturnLink(snap.returnUrl, currentPath);
        if (returned && destination) location.replace(destination);
      } else if (returned) {
        void resumed.refresh().catch(() => {});
      }
      setFlow(resumed);
      setLoading(false);
    })().catch(error => {
      if (!active || loadStale) return;
      setInitError(error?.code || "unavailable");
      setLoading(false);
    });

    const revisit = event => { if (event.persisted) location.reload(); };
    window.addEventListener("pageshow", revisit);
    return () => {
      active = false;
      window.removeEventListener("pageshow", revisit);
      if (onFocusCheck) window.removeEventListener("focus", onFocusCheck);
      unsubscribeAuth?.();
      activeFlow?.dispose();
      if (acquired) void acquired.close();
    };
  }, [attempt]);

  const host = useMemo(() => {
    if (!runtimeCtx) return undefined;
    const base = createCheckoutBrowserAdapter({
      origin: location.origin,
      bootstrap: runtimeCtx.bootstrap,
      loader: runtimeCtx.loader,
      container: () => region.current,
      language: locale,
      handoffMode: "same_tab",
      onManualMock: api => setManualMock(api),
    });
    return {
      origin: base.origin,
      dispose: () => base.dispose?.(),
      async execute(action, context) {
        if (action.type === "redirect") {
          try { sessionStorage.setItem(redirectStorageKey(), action.paymentId); } catch {}
        }
        return base.execute(action, context);
      },
    };
  }, [runtimeCtx, locale]);

  useEffect(() => () => host?.dispose?.(), [host]);

  useEffect(() => {
    document.documentElement.lang = locale;
    document.documentElement.dir = writingDirection(locale);
    document.title = t("Checkout", "收银台");
  }, [locale]);

  return <div className="shop-shell">
    <CheckoutHeader locale={locale} />
    <main className="checkout-main">
      <CheckoutPanel
        flow={flow}
        host={host}
        locale={locale}
        t={t}
        loading={loading}
        initError={initError}
        payPreference="auto"
        manualMock={manualMock}
        onManualMockClear={() => setManualMock(null)}
        signInHref={signIn}
        switchAccountHref={login?.realmKey ? signIn : undefined}
        onRetryInit={() => initError === "registry_refresh" ? location.reload() : setAttempt(count => count + 1)}
        onOrderCreated={snap => {
          setHasOrder(Boolean(snap?.order));
          setReturnHref(safeReturnLink(snap?.returnUrl, currentPath));
        }}
        onSettled={snap => {
          notifyOpenerIfPresent(snap);
          const destination = safeReturnLink(snap?.returnUrl, currentPath);
          setReturnHref(destination);
          if (destination && !window.opener) location.replace(destination);
        }}
        onTerminal={snap => {
          notifyOpenerIfPresent(snap);
        }}
        footerSlot={returnHref ? (
          <Button asChild variant="ghost">
            <a href={returnHref}>
              <ArrowLeft aria-hidden="true" />
              {hasOrder ? t("Back to order", "返回订单") : t("Back to application", "返回应用")}
            </a>
          </Button>
        ) : null}
      />
      <div ref={region} className="shop-checkout-region" />
    </main>
  </div>;
}

createRoot(document.getElementById("root")).render(<ThemeProvider><Checkout /></ThemeProvider>);

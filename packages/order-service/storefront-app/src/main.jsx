import { AuthProvider } from "@mosaic-base/auth-ui";
import { ContentPresentation } from "../../../content-ui/src/presentation";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { ArrowLeft, ArrowRight, CalendarDays, Check, ChevronDown, Coins, ReceiptText, X } from "lucide-react";
import { Dialog, Select } from "radix-ui";
import { browserCheckoutHost, createCheckoutBrowserAdapter } from "@mosaic-base/commerce-web-sdk/browser";
import { NavigationProvider, usePortalHref } from "../../../site-kit/src/components/MosaicLink";
import { ThemeProvider } from "../../../site-kit/src/design-system/ThemeProvider";
import { SiteButton as Button } from "../../../site-kit/src/components/layout/SiteButton";
import { SiteHeaderView, SiteSignIn } from "../../../site-kit/src/components/layout/SiteHeaderView";
import SiteFooterView from "../../../site-kit/src/components/layout/SiteFooterView";
import { SiteAppearance, SiteLanguage } from "../../../site-kit/src/components/layout/SitePreferences";
import { SiteText } from "../../../site-kit/src/components/layout/SiteText";
import { SiteAuthDialog } from "../../../site-kit/src/components/layout/SiteAuthDialog";
import { redirectSiteAuth, siteSignInPath } from "../../../site-kit/src/lib/auth-return-path";
import { writingDirection } from "../../../site-kit/src/lib/locale";
import { resolvePublicSiteCopy } from "@mosaic-base/site-contract";
import { openBuyerSdk, pendingPurchase, readStorefrontChrome, safeReturn, startStorefront, shopLocale, shopPath, shopRoute } from "./runtime";
import { CheckoutDialog } from "./CheckoutDialog";
import { BillingFields, money, optionKey, quoteSelection, TaxBreakdown, usesDemoBilling } from "./purchase";
import "./style.css";
import "./checkout.css";

const siteName = "Mosaic Base";
const billingTerms = {
  month: { name: ["Monthly subscription", "月付订阅"], amount: ["/ month", "/ 月"] },
  quarter: { name: ["Quarterly subscription", "季付订阅"], amount: ["/ quarter", "/ 季度"] },
  year: { name: ["Annual subscription", "年付订阅"], amount: ["/ year", "/ 年"] },
};
const purchaseLabel = (product, t) => product.purchaseType === "subscription" ?
  t(...(billingTerms[product.billingInterval]?.name ?? ["Subscription", "订阅"])) : t("One-time purchase", "一次性购买");
function isTerminalOrReusableExpired(snap) {
  if (!snap) return false;
  if (snap.phase === "paid") return true;
  const sessionExpired = Boolean(snap.expired) || (Boolean(snap.expiresAt) && Date.parse(snap.expiresAt) <= Date.now());
  const quoteExpired = Boolean(snap.quote?.expiresAt) && Date.parse(snap.quote.expiresAt) <= Date.now();
  if (!snap.order) return sessionExpired;
  if (snap.phase === "payable" || snap.phase === "failed") {
    return sessionExpired || quoteExpired;
  }
  return false;
}
const periodSuffix = (product, t) => billingTerms[product.billingInterval] ? " " + t(...billingTerms[product.billingInterval].amount) : "";
const ordersPath = shopRoute("/orders");
const shopQuery = (values = {}) => {
  const params = new URLSearchParams(values);
  const app = new URLSearchParams(location.search).get("app");
  if (app) params.set("app", app);
  return params.size ? "?" + params : "";
};
const routeOrder = () => location.pathname.startsWith(ordersPath + "/")
  ? /^([a-f0-9-]{36})\/?$/.exec(location.pathname.slice(ordersPath.length + 1))?.[1] ?? null : null;
const routeProduct = () => new URLSearchParams(location.search).get("product");
const signInPath = ({ realmKey, applicationKey }) => siteSignInPath(
  location.pathname + location.search + location.hash,
  realmKey === "default-client" ? undefined : realmKey,
  realmKey === "default-client" ? undefined : applicationKey,
);

function pendingSubscriptionIntent(config, userId) {
  if (!userId) return null;
  const key = "mosaic-commerce:subscription-intent:" + JSON.stringify([config.appKey, config.realmKey, userId]);
  return {
    read() {
      try { return JSON.parse(sessionStorage.getItem(key)); } catch { return null; }
    },
    save(value) { try { sessionStorage.setItem(key, JSON.stringify(value)); } catch {} },
    clear() { try { sessionStorage.removeItem(key); } catch {} },
  };
}

function Notice({ children, error = false, action, label }) {
  return <div className="shop-notice" role={error ? "alert" : "status"}>
    <span>{children}</span>{action && <Button variant="outline" onClick={action}>{label}</Button>}
  </div>;
}

function ShopSelect({ label, value, options, onValueChange, disabled }) {
  return <Select.Root {...{ value, onValueChange, disabled }}>
    <Select.Trigger className="shop-select" aria-label={label}>
      <Select.Value />
      <Select.Icon asChild><ChevronDown size={14} aria-hidden="true" /></Select.Icon>
    </Select.Trigger>
    <Select.Portal>
      <Select.Content className="shop-select-menu" position="popper" sideOffset={5} collisionPadding={8}>
        <Select.Viewport>{options.map(option => <Select.Item className="shop-select-item" key={option.value} value={option.value}>
          <Select.ItemText>{option.label}</Select.ItemText>
          <Select.ItemIndicator><Check size={14} aria-hidden="true" /></Select.ItemIndicator>
        </Select.Item>)}</Select.Viewport>
      </Select.Content>
    </Select.Portal>
  </Select.Root>;
}

function ShopSkeleton({ label, kind }) {
  return <div role="status" aria-label={label}>
    <div aria-hidden="true" className={kind === "order" ? undefined : "shop-grid"}>
      {Array.from({ length: kind === "catalog" ? 3 : kind === "subscriptions" ? 2 : 1 }, (_, index) =>
        <div key={index} className={kind === "catalog" ? "shop-card shop-placeholder" : "shop-panel shop-placeholder"}>
          {kind === "catalog" && <div className="shop-skeleton shop-skeleton-art" />}
          <div className="shop-skeleton h-3 w-24" />
          <div className="shop-skeleton h-6 w-3/5" />
          <div className="shop-skeleton h-4 w-2/5" />
          <div className="shop-skeleton h-10 w-full" />
        </div>)}
    </div>
  </div>;
}

// Only attach the storefront selection after resolving the public page.
function LocalShopLink({ to, query = shopQuery(), ...props }) {
  const href = usePortalHref(to);
  if (!href) return typeof props.children === "string" ? <span>{props.children}</span> : null;
  const target = new URL(href, location.origin);
  return target.origin === location.origin ? <a {...props} href={target.pathname + query} /> : null;
}

function ShopLink(props) {
  return <a {...props} />;
}

function StorefrontLayout({ children, runtime, t, locale, session, chrome, copy, onSignIn }) {
  const [savingLanguage, setSavingLanguage] = useState(false);
  const [languageError, setLanguageError] = useState(null);
  const subscriptionsPath = shopRoute("/subscriptions");
  const defaultNav = chrome?.nav.map(link => {
    const known = {
      "/blog": copy["nav.blog"],
      "/products": t("Products", "产品"),
      "/docs": t("Docs", "文档"),
      "/use-cases": t("Use Cases", "使用场景"),
    };
    return { ...link, label: known[link.href] || link.label };
  }) ?? [];
  const nav = chrome?.menu ?? defaultNav;
  async function selectLocale(language) {
    if (savingLanguage) return;
    setLanguageError(null);
    setSavingLanguage(true);
    try {
      await shopLocale.setLocale(language);
    } catch {
      setLanguageError(language);
    } finally {
      setSavingLanguage(false);
    }
  }

  return <div className="shop-shell">
    <a className="site-skip-link" href="#shop-main"><SiteText copy={copy} label="nav.skipMain" /></a>
    {chrome ? <SiteHeaderView homeHref={chrome.homeHref} site={chrome.site} nav={nav} language={locale} pathname={location.pathname} copy={copy} Link={ShopLink}
      user={session?.user} profileHref={chrome.homeHref && runtime?.config.realmKey === "default-client" ? new URL("/profile", new URL(chrome.homeHref, location.href)).href : undefined}
      onSignOut={runtime?.auth ? async () => !(await runtime.auth.signOut()).error : undefined}
      signIn={runtime?.auth && <SiteSignIn copy={copy} onClick={onSignIn} />}
      languageControl={<>
        <SiteLanguage copy={copy} locale={locale} locales={shopLocale.getSupportedLocales()}
          disabled={savingLanguage} onSelect={selectLocale} />
        <SiteAppearance copy={copy} />
      </>}
      actions={session?.user && <Button asChild variant="ghost" className="size-9 rounded-full px-0"
        aria-label={t("My subscriptions", "我的订阅")}>
        <LocalShopLink to="/subscriptions" aria-current={location.pathname === subscriptionsPath ? "page" : undefined}>
          <CalendarDays aria-hidden />
        </LocalShopLink>
      </Button>}
    /> : <div className="site-header shop-header-placeholder" aria-hidden="true">
      <div className="site-container site-header-inner"><div className="shop-skeleton h-7 w-32" /></div>
    </div>}
    {languageError && <p role="alert" className="site-container pt-3 text-sm text-muted-foreground">
      {copy["site.switchError"]} <button type="button" className="underline"
        onClick={() => void selectLocale(languageError)}>{copy["site.retry"]}</button>
    </p>}
    {runtime?.config.shops?.length > 1 && <div className="site-container pt-4">
      <ShopSelect label={t("Shop application", "店铺应用")}
        value={runtime.config.appKey} options={runtime.config.shops.map(({ appKey }) => ({ value: appKey, label: appKey }))}
        onValueChange={app => {
          const path = [ordersPath, subscriptionsPath].includes(location.pathname) ? location.pathname : shopPath;
          location.assign(path + "?" + new URLSearchParams({ app }));
        }} />
    </div>}
    {children}
    {chrome && <SiteFooterView homeHref={chrome.homeHref} site={chrome.site} fallbackName={siteName} nav={defaultNav} copy={copy} Link={ShopLink} />}
  </div>;
}

function App() {
  const [runtime, setRuntime] = useState(null);
  const [failed, setFailed] = useState(false);
  const [generation, retry] = useState(0);
  useEffect(() => {
    setFailed(false);
    let keep = true;
    let acquired;
    startStorefront().then(value => {
      acquired = value;
      if (keep) setRuntime(value);
      else void value.shell.dispose();
    }, error => { if (keep) setFailed(error?.code || "unavailable"); });
    return () => { keep = false; if (acquired) void acquired.shell.dispose(); };
  }, [generation]);
  const retryStartup = () => failed === "registry_refresh" ? location.reload() : retry(value => value + 1);
  return <Storefront runtime={runtime} failed={failed} retry={retryStartup} />;
}

function StorefrontLoading({ failed, retry, t }) {
  const kind = location.pathname === shopRoute("/subscriptions") ? "subscriptions" :
    location.pathname === ordersPath || routeOrder() ? "order" : "catalog";
  const title = location.pathname === ordersPath ? t("My orders", "我的订单") :
    { subscriptions: t("My subscriptions", "我的订阅"), order: t("Order details", "订单详情"), catalog: t("Shop", "商店") }[kind];
  return <main id="shop-main" tabIndex={-1} className="site-container shop-content">
    <div className="shop-title"><h1>{title}</h1></div>
    {failed ? <Notice error action={retry} label={failed === "registry_refresh" ? t("Refresh page", "刷新页面") : t("Try again", "重试")}>
      {failed === "registry_refresh" ? t("Refresh the page to load the shop.", "请刷新页面加载店铺。") :
        t("The shop is temporarily unavailable.", "店铺暂时不可用。")}
    </Notice> : <ShopSkeleton kind={kind} label={t("Loading the shop", "正在加载店铺")} />}
  </main>;
}

function Storefront({ runtime, failed, retry }) {
  const loadNavigation = useMemo(() => runtime ? async () => ({ href: runtime.localHref }) : null, [runtime]);
  const auth = runtime?.auth;
  const locale = useSyncExternalStore(shopLocale.subscribe, shopLocale.getLocale);
  const t = (en, zh) => locale.startsWith("zh") ? zh : en;
  const [observedSession, observeSession] = useState(null);
  const session = observedSession?.auth === auth ? observedSession?.state : auth?.getState();
  const [chrome, setChrome] = useState(null);
  const [signingIn, setSigningIn] = useState(false);
  const signInTrigger = useRef(null);
  const openSignIn = event => {
    if (runtime.config.siteLogin) {
      const current = new URL(location.href);
      const back = new URLSearchParams({ app: runtime.config.appKey });
      for (const key of ["product", "paddleCheckout"]) {
        const value = current.searchParams.get(key);
        if (value && /^[a-zA-Z0-9_-]{1,128}$/.test(value)) back.set(key, value);
      }
      const returnTo = current.pathname + "?" + back;
      if (typeof auth?.signInAtSite === "function") auth.signInAtSite(returnTo);
      else location.assign("/auth/site/login?" + new URLSearchParams({ returnTo }));
      return;
    }
    signInTrigger.current = event?.currentTarget ?? document.activeElement;
    setSigningIn(true);
  };
  const lastBuyer = useRef(session?.user?.userId);
  useEffect(() => {
    if (!auth) return;
    observeSession({ auth, state: auth.getState() });
    return auth.onAuthStateChange((_event, state) => {
      const nextBuyer = state.user?.userId;
      if (nextBuyer && lastBuyer.current && nextBuyer !== lastBuyer.current) {
        pendingPurchase(runtime.config, lastBuyer.current)?.clear();
        pendingSubscriptionIntent(runtime.config, lastBuyer.current)?.clear();
      }
      if (nextBuyer) lastBuyer.current = nextBuyer;
      observeSession({ auth, state });
    });
  }, [auth, runtime?.config]);
  useEffect(() => { void shopLocale.initialize(); }, []);
  useEffect(() => {
    let current = true;
    document.documentElement.lang = locale;
    document.documentElement.dir = writingDirection(locale);
    void readStorefrontChrome(locale).then(presentation => {
      if (!current) return;
      setChrome(presentation);
      document.title = `${t("Shop", "商店")} · ${presentation.site?.name || siteName}`;
    });
    return () => { current = false; };
  }, [locale]);
  const userId = session?.user?.userId ?? null;
  const copy = chrome?.copy ?? resolvePublicSiteCopy(locale);
  return <NavigationProvider value={loadNavigation}><StorefrontLayout {...{ runtime, t, locale, session, chrome, copy }} onSignIn={openSignIn}>
    {runtime ? <Buyer key={userId ?? "anonymous"} {...{ runtime, locale, userId, t }} onSignIn={openSignIn} /> :
      <StorefrontLoading {...{ failed, retry, t }} />}
    {signingIn && auth && <AuthProvider client={auth} realmKey={runtime.config.realmKey} locale={locale} verifyOnAttach={false}>
      <SiteAuthDialog open onOpenChange={setSigningIn} copy={copy}
        identifierFirst={runtime.config.realmKey === "default-client"}
        restoreFocus={() => signInTrigger.current?.isConnected ? signInTrigger.current : document.getElementById("shop-main")}
        onRedirect={(url, realm) => redirectSiteAuth(url, realm, undefined,
          realm === runtime.config.realmKey ? runtime.config.applicationKey : undefined)}
        footer={<a href={signInPath(runtime.config)}>{copy["site.fullSignIn"]}</a>} />
    </AuthProvider>}
  </StorefrontLayout></NavigationProvider>;
}

function Buyer({ runtime, userId, t, locale, onSignIn }) {
  const [sdk, setSdk] = useState(null);
  const [products, setProducts] = useState(null);
  const [categories, setCategories] = useState([]);
  const [categoryKey, setCategoryKey] = useState("all");
  const [selected, select] = useState(routeProduct);
  const [orderNo, setOrderNo] = useState(routeOrder);
  const activeOrder = useRef(orderNo);
  // The payment may continue in memory even if a more specific mount owns the order URL.
  function showOrder(id) {
    activeOrder.current = id;
    setOrderNo(id);
    const signal = lifetime.current?.signal;
    const before = location.href;
    void runtime.localHref("/orders/" + encodeURIComponent(id))
      .then(href => {
        if (!href || signal?.aborted || activeOrder.current !== id || location.href !== before) return;
        const url = new URL(href, location.origin);
        if (url.origin === location.origin && url.pathname !== location.pathname)
          history.pushState(null, "", url.pathname + query);
      }).catch(() => { /* An unavailable page must not interrupt checkout. */ });
  }
  const [orderInDialog, setOrderInDialog] = useState(false);
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [order, setOrder] = useState(null);
  const [subscription, setSubscription] = useState(null);
  const [issue, setIssue] = useState("");
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [mockDialog, setMockDialog] = useState(null);
  const [intent, setIntent] = useState(() => pendingSubscriptionIntent(runtime.config, userId)?.read() ?? null);
  const [checkoutIntent, setCheckoutIntent] = useState(() => pendingPurchase(runtime.config, userId)?.read() ?? null);
  const [checkoutTarget, setCheckoutTarget] = useState(null);
  const [checkoutFlow, setCheckoutFlow] = useState(null);
  const [checkoutLoading, setCheckoutLoading] = useState(false);
  const [checkoutError, setCheckoutError] = useState("");
  const [checkoutManualMock, setCheckoutManualMock] = useState(null);
  const [checkoutOrderNo, setCheckoutOrderNo] = useState(null);
  const [checkoutInitAttempt, setCheckoutInitAttempt] = useState(0);
  const purchase = pendingSubscriptionIntent(runtime.config, userId);
  const checkoutStorage = useMemo(() => pendingPurchase(runtime.config, userId), [runtime.config, userId]);
  const lifetime = useRef(null);
  const locked = useRef(false);
  const checkoutRegion = useRef(null);
  const purchaseTrigger = useRef(null);
  const back = safeReturn(new URLSearchParams(location.search).get("returnTo"), runtime.config.returnPaths);
  const query = shopQuery(back ? { returnTo: back } : {});
  const viewingOrders = location.pathname === ordersPath;
  const retry = () => { setIssue(""); setLoadAttempt(index => index + 1); };

  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    setSdk(null);
    let acquired;
    openBuyerSdk(runtime, userId).then(value => {
      acquired = value;
      if (!controller.signal.aborted) setSdk(value.sdk);
      else void value.close();
    }).catch(error => {
      if (!controller.signal.aborted) setIssue(error?.code === "registry_refresh" ? "registry_refresh" : "unavailable");
    });
    const navigate = () => {
      activeOrder.current = routeOrder();
      setOrderNo(activeOrder.current); select(routeProduct()); setOrder(null); setOrderInDialog(false);
      setCheckoutTarget(null); setCheckoutFlow(null); setCheckoutManualMock(null); setCheckoutOrderNo(null);
      setCheckoutOpen(false); setIssue("");
    };
    window.addEventListener("popstate", navigate);
    return () => {
      controller.abort();
      window.removeEventListener("popstate", navigate);
      if (acquired) void acquired.close();
    };
  }, [runtime, userId, loadAttempt]);

  useEffect(() => {
    if (!sdk || viewingOrders) return;
    let keep = true;
    sdk.listProducts(undefined, locale, undefined, { summary: typeof sdk.getProduct === "function" }).then(items => { if (keep) setProducts(items); }, error => { if (keep) setIssue(error.code || "transport"); });
    return () => { keep = false; };
  }, [sdk, locale, viewingOrders]);

  const [productDetail, setProductDetail] = useState(null);
  useEffect(() => {
    setProductDetail(null);
    if (!selected || !sdk?.getProduct) return;
    let current = true;
    sdk.getProduct(selected, locale).then(product => {
      if (current) setProductDetail(product);
    }, () => { if (current) setIssue("unavailable"); });
    return () => { current = false; };
  }, [sdk, selected, locale]);

  useEffect(() => {
    setCategories([]);
    setCategoryKey("all");
    if (viewingOrders || !sdk?.listProductCategories) return;
    let keep = true;
    sdk.listProductCategories().then(items => { if (keep) setCategories(items); }, () => {});
    return () => { keep = false; };
  }, [sdk, viewingOrders]);

  useEffect(() => {
    if (!sdk || !orderNo || !userId) return;
    let keep = true;
    sdk.getOrder(orderNo).then(value => {
      if (keep) setOrder(prior => prior?.orderNo === orderNo && prior.status === "paid" ? prior : value);
    }, error => { if (keep) setIssue(error.code || "transport"); });
    return () => { keep = false; };
  }, [sdk, orderNo, userId]);

  useEffect(() => {
    if (!sdk || !orderNo || !userId) return;
    const url = new URL(location.href);
    const paymentId = url.searchParams.get("paddleCheckout");
    if (!/^[a-f0-9-]{36}$/.test(paymentId ?? "")) return;
    url.searchParams.delete("paddleCheckout");
    // Paddle.js treats this parameter as a request to open a checkout immediately.
    url.searchParams.delete("_ptxn");
    history.replaceState(history.state, "", url);
    const signal = lifetime.current.signal;
    setBusy(true);
    const paddleAdapter = createCheckoutBrowserAdapter({ origin: location.origin });
    sdk.openPaddleOrderPayment(orderNo, paymentId, paddleAdapter, () => {
      if (signal.aborted) return;
      void follow(orderNo, signal, 10).catch(error => { if (!signal.aborted) setIssue(error.code || "transport"); });
    }).catch(() => { if (!signal.aborted) setIssue("checkout_unavailable"); })
      .finally(() => { if (!signal.aborted) setBusy(false); });
    return () => paddleAdapter.dispose?.();
  }, [sdk, orderNo, userId, runtime.config.appKey]);

  useEffect(() => {
    if (!sdk || !order?.subscriptionId) { setSubscription(null); return; }
    let keep = true;
    sdk.getSubscription(order.subscriptionId).then(value => { if (keep) setSubscription(value); }, () => {});
    return () => { keep = false; };
  }, [sdk, order?.subscriptionId]);

  const run = async action => {
    if (!sdk || locked.current) return;
    const signal = lifetime.current?.signal;
    locked.current = true;
    setBusy(true);
    setIssue("");
    try { await action(signal); }
    catch (error) {
      if (!signal?.aborted) {
        setIssue(error.code || "transport");
        if (error.code === "sign_in") { setOrder(null); void runtime.auth.getUser(); }
      }
    } finally {
      locked.current = false;
      if (!signal?.aborted) setBusy(false);
    }
  };

  async function follow(orderId, signal, attempts = 1) {
    for (let count = 0; count < attempts && !signal.aborted; count++) {
      const result = await sdk.getOrder(orderId);
      if (signal.aborted || activeOrder.current !== orderId) return;
      setOrder(result);
      if (result.status === "paid" || result.payment?.status === "failed") return;
      if (count + 1 < attempts) await new Promise(resolve => setTimeout(resolve, 750));
    }
  }

  async function pay(orderId, signal, retryOf) {
    const payment = await sdk.startPayment(orderId, retryOf);
    if (signal.aborted || activeOrder.current !== orderId) return;
    setOrder(payment.order);
    if (!payment.canOpen) return;
    const host = browserCheckoutHost({ bootstrap: runtime.bootstrap, loader: runtime.loader, language: locale,
      container: checkoutRegion.current, signal, returnFocus: () => document.querySelector("[data-checkout-trigger]") });
    host.mock = async (details, confirm) => setMockDialog({ ...details, confirm });
    // Release the store dialog's focus trap before the provider opens its own checkout.
    flushSync(() => setCheckoutOpen(true));
    try {
      await payment.open(host, () => {
        setMockDialog(null);
        setCheckoutOpen(false);
        void follow(orderId, signal, 10).catch(error => { if (!signal.aborted) setIssue(error.code || "transport"); });
      });
    } catch (error) {
      setCheckoutOpen(false);
      throw error;
    }
  }

  async function place(value, signal) {
    const pending = purchase.read();
    if (pending && pending.requestId !== value.requestId) {
      setIntent(pending);
      return;
    }
    const originalIntent = pending ?? value;
    purchase.save(originalIntent);
    setIntent(originalIntent);
    let created;
    try { created = await sdk.createOrder(originalIntent); }
    catch (error) {
      if (error.code === "quote_changed" || error.code === "not_found" || error.code === "subscription_group_occupied") { purchase.clear(); setIntent(null); }
      throw error;
    }
    if (signal.aborted) return;
    showOrder(created.orderNo);
    setOrderInDialog(true);
    select(null);
    setOrder(created);
    purchase.clear();
    setIntent(null);
    await pay(created.orderNo, signal);
  }

  function confirmQuote(quote, signal) {
    return place({ quoteId: quote.quoteId, requestId: crypto.randomUUID(), productCode: quote.productCode }, signal);
  }

  const product = productDetail?.productCode === selected ? productDetail : products?.find(item => item.productCode === selected);
  const current = order?.orderNo === orderNo ? order : null;
  const orderPage = orderNo && !orderInDialog;
  const selectedProductCode = product?.productCode;
  const checkoutDialogOpen = Boolean(checkoutTarget || (!orderPage && selectedProductCode));
  const purchaseDialog = !checkoutOpen && !orderPage && !checkoutDialogOpen && Boolean(product || orderInDialog);

  useEffect(() => {
    const target = checkoutTarget ?? (!orderPage && selectedProductCode ? { kind: "product", productCode: selectedProductCode } : null);
    if (!target || !sdk || !userId) {
      setCheckoutFlow(prev => { prev?.dispose(); return null; });
      setCheckoutLoading(false);
      setCheckoutError("");
      setCheckoutManualMock(null);
      return;
    }
    let active = true;
    let activeFlow = null;
    setCheckoutLoading(true);
    setCheckoutError("");
    setCheckoutManualMock(null);

    (async () => {
      let flow;
      if (target.kind === "order") {
        flow = await sdk.checkout({ kind: "order", orderNo: target.orderNo });
      } else if (target.checkoutId) {
        let reuseRequestId = null;
        try {
          const resumed = await sdk.resumeCheckout(target.checkoutId);
          const snap = resumed.snapshot();
          if (isTerminalOrReusableExpired(snap)) {
            resumed.dispose();
            checkoutStorage?.clear();
            setCheckoutIntent(null);
          } else {
            flow = resumed;
          }
        } catch (error) {
          if (error?.code === "not_found" || error?.code === "checkout_expired" || error?.code === "forbidden") {
            checkoutStorage?.clear();
            setCheckoutIntent(null);
            if (error?.code === "forbidden" && target.requestId) {
              reuseRequestId = target.requestId;
            }
          } else {
            throw error;
          }
        }
        if (!flow) {
          let requestId = reuseRequestId || crypto.randomUUID();
          checkoutStorage?.save({ productCode: target.productCode, requestId });
          flow = await sdk.checkout({ kind: "product", productCode: target.productCode, requestId });
          const createdState = flow.state();
          if ((createdState.restricted && Date.parse(createdState.expiresAt) <= Date.now()) ||
            isTerminalOrReusableExpired(createdState.snapshot)) {
            flow.dispose();
            checkoutStorage?.clear();
            requestId = crypto.randomUUID();
            checkoutStorage?.save({ productCode: target.productCode, requestId });
            flow = await sdk.checkout({ kind: "product", productCode: target.productCode, requestId });
          }
          const nextStored = { checkoutId: flow.checkoutId, productCode: target.productCode, requestId };
          checkoutStorage?.save(nextStored);
          setCheckoutIntent(nextStored);
        }
      } else {
        const stored = checkoutStorage?.read();
        let reuseRequestId = null;
        if (stored?.productCode === target.productCode && stored.checkoutId) {
          try {
            const resumed = await sdk.resumeCheckout(stored.checkoutId);
            const snap = resumed.snapshot();
            if (isTerminalOrReusableExpired(snap)) {
              resumed.dispose();
              checkoutStorage?.clear();
              setCheckoutIntent(null);
            } else {
              flow = resumed;
            }
          } catch (error) {
            if (error?.code === "not_found" || error?.code === "checkout_expired" || error?.code === "forbidden") {
              checkoutStorage?.clear();
              setCheckoutIntent(null);
              if (error?.code === "forbidden" && stored.requestId) {
                reuseRequestId = stored.requestId;
              }
            } else {
              throw error;
            }
          }
        } else if (stored?.productCode === target.productCode && stored.requestId) {
          reuseRequestId = stored.requestId;
        }
        if (!flow) {
          let requestId = reuseRequestId || crypto.randomUUID();
          checkoutStorage?.save({ productCode: target.productCode, requestId });
          flow = await sdk.checkout({ kind: "product", productCode: target.productCode, requestId });
          const createdState = flow.state();
          if ((createdState.restricted && Date.parse(createdState.expiresAt) <= Date.now()) ||
            isTerminalOrReusableExpired(createdState.snapshot)) {
            flow.dispose();
            checkoutStorage?.clear();
            requestId = crypto.randomUUID();
            checkoutStorage?.save({ productCode: target.productCode, requestId });
            flow = await sdk.checkout({ kind: "product", productCode: target.productCode, requestId });
          }
          const nextStored = { checkoutId: flow.checkoutId, productCode: target.productCode, requestId };
          checkoutStorage?.save(nextStored);
          setCheckoutIntent(nextStored);
        }
      }
      if (!active) {
        flow.dispose();
        return;
      }
      activeFlow = flow;
      setCheckoutFlow(flow);
      setCheckoutLoading(false);
    })().catch(error => {
      if (!active) return;
      setCheckoutError(error?.code || "unavailable");
      setCheckoutLoading(false);
    });

    return () => {
      active = false;
      activeFlow?.dispose();
    };
  }, [sdk, userId, checkoutTarget, orderPage, selectedProductCode, checkoutInitAttempt, checkoutStorage]);

  const checkoutHost = useMemo(() => {
    if (!runtime) return undefined;
    const base = createCheckoutBrowserAdapter({
      origin: location.origin,
      bootstrap: runtime.bootstrap,
      loader: runtime.loader,
      container: () => checkoutRegion.current,
      language: locale,
      handoffMode: "popup",
      returnFocus: () => purchaseTrigger.current,
      onManualMock: api => setCheckoutManualMock(api),
    });
    return {
      origin: base.origin,
      dispose: () => {
        setCheckoutOpen(false);
        base.dispose?.();
      },
      async execute(action, context) {
        const needsOverlay = action.type === "paddle" || action.type === "browser-mf";
        if (needsOverlay) flushSync(() => setCheckoutOpen(true));
        try {
          return await base.execute(action, {
            ...context,
            onReturn: () => {
              if (needsOverlay) setCheckoutOpen(false);
              context.onReturn();
            },
          });
        } catch (error) {
          if (needsOverlay) setCheckoutOpen(false);
          throw error;
        }
      },
    };
  }, [runtime, locale]);

  useEffect(() => () => checkoutHost?.dispose?.(), [checkoutHost]);

  const openPurchase = (code, trigger) => {
    purchaseTrigger.current = trigger;
    history.replaceState(null, "", shopPath + shopQuery({ product: code, ...(back && { returnTo: back }) }));
    select(code);
    setIssue("");
  };
  const closePurchase = () => {
    if (locked.current) return;
    checkoutFlow?.dispose();
    checkoutHost?.dispose?.();
    setCheckoutFlow(null);
    setCheckoutTarget(null);
    setCheckoutManualMock(null);
    setCheckoutOrderNo(null);
    setCheckoutError("");
    setCheckoutOpen(false);
    const method = orderNo ? "pushState" : "replaceState";
    history[method](null, "", shopPath + query);
    select(null);
    setOrderInDialog(false);
    activeOrder.current = null;
    setOrderNo(null);
    setOrder(null);
    setIssue("");
    const trigger = purchaseTrigger.current;
    setTimeout(() => { if (trigger?.isConnected) trigger.focus(); }, 0);
  };
  const issueText = {
    sign_in: t("Sign in to continue with this order.", "请登录后继续查看或支付订单。"),
    unavailable: t("Purchases are temporarily unavailable. Try again shortly.", "暂时无法购买，请稍后重试。"),
    subscription_group_occupied: t("You already have a subscription or a checkout in this group. Check My subscriptions or return to your original order.",
      "这个订阅组已有订阅或待付款订单。请查看「我的订阅」或回到原单。"),
    conflict: t("The purchase changed. Refresh the order before continuing.", "购买状态已变化，请刷新订单后继续。"),
    quote_changed: t("This quote has changed. Review a new quote to continue.", "报价已变化，请重新核对报价。"),
    checkout_unavailable: t("The checkout could not open. Return to the original order to continue.", "收银台暂不可用，可回到原订单继续。"),
    not_found: t("This order or product is unavailable.", "该订单或商品不可用。"),
    forbidden: t("This order or product is unavailable.", "该订单或商品不可用。"),
    invalid_request: t("Check the billing details and try again.", "请检查账单信息后重试。"),
    transport: t("The shop couldn’t complete this request. Try again.", "本次请求未完成，请重试。"),
  };
  const details = { t, locale };
  if (issue === "registry_refresh") return <main className="site-container shop-content" id="shop-main" tabIndex={-1}>
    <Notice error action={() => location.reload()} label={t("Refresh page", "刷新页面")}>
      {t("Refresh the page to load the shop.", "请刷新页面加载店铺。")}
    </Notice>
  </main>;
  const publicOnly = runtime.config.publicOnly;
  if (publicOnly && (viewingOrders || orderPage || location.pathname === shopRoute("/subscriptions"))) return <main
    className="site-container shop-content" id="shop-main" tabIndex={-1}>
      <h1>{t("Orders and subscriptions", "订单与订阅")}</h1>
      <Notice>{runtime.config.primaryShopUrl
        ? t("Open the original shop to sign in and view your orders.", "请前往原店铺登录并查看订单。")
        : t("Orders and subscriptions are unavailable on this site.", "本站暂不能查看订单和订阅。")}</Notice>
      {runtime.config.primaryShopUrl && <Button asChild variant="outline"><a href={runtime.config.primaryShopUrl}>{t("Open shop", "前往原店铺")}</a></Button>}
  </main>;
  const notice = issue && <Notice error action={issue === "sign_in" ? onSignIn : retry}
    label={issue === "sign_in" ? t("Sign in", "登录") : t("Try again", "重试")}>{issueText[issue] || issueText.transport}</Notice>;
  if (viewingOrders) return <OrdersList {...{ sdk, userId, issue, retry, onSignIn, ...details }} />;
  if (location.pathname === shopRoute("/subscriptions")) return <SubscriptionList {...{ sdk, userId, issue, retry, onSignIn, ...details }} />;

  const orderContent = current ? <OrderCard {...{ current, subscription, sdk, setSubscription, busy, back, ...details }}
    pay={() => {
      purchaseTrigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      setCheckoutTarget({ kind: "order", orderNo: current.orderNo });
    }}
    refresh={() => run(signal => follow(orderNo, signal))} /> :
    !userId ? <Notice action={onSignIn} label={t("Sign in", "登录")}>
      {t("Sign in to view your order.", "请登录后查看订单。")}</Notice> :
      !issue && <ShopSkeleton kind="order" label={t("Loading your order", "正在读取订单")} />;

  return <main className="site-container shop-content" id="shop-main" tabIndex={-1}>
    <div ref={checkoutRegion} className="shop-checkout-region" />
    {orderPage && <Button variant="ghost" className="shop-back" asChild>
      <LocalShopLink to="/" query={query}><ArrowLeft size={16} />{t("Back to shop", "返回商店")}</LocalShopLink>
    </Button>}
    <div className="shop-title flex flex-wrap items-center justify-between gap-3">
      <h1>{orderPage ? t("Order details", "订单详情") : t("Shop", "商店")}</h1>
      {!orderPage && !publicOnly && <Button variant="outline" asChild><LocalShopLink to="/orders">
        <ReceiptText aria-hidden />{t("My orders", "我的订单")}
      </LocalShopLink></Button>}
      {publicOnly && runtime.config.primaryShopUrl && <Button variant="outline" asChild><a href={runtime.config.primaryShopUrl}>{t("Open shop to buy", "前往原店铺购买")}</a></Button>}
    </div>
    {!purchaseDialog && notice}
    {orderPage ? orderContent
      : !products ? !issue && <ShopSkeleton kind="catalog" label={t("Loading products", "正在读取商品")} />
        : !products.length ? <Notice>{t("No products are on sale right now.", "目前没有在售商品。")}</Notice>
        : <>
          {selected && !product && <Notice>{t("This product is not on sale.", "此商品当前不可购买。")}</Notice>}
          {intent && <Notice action={() => run(signal => place(intent, signal))} label={t("Continue purchase", "继续购买")}>
            {t("You have an unfinished purchase.", "你有一笔尚未完成的购买。")}</Notice>}
          {!intent && checkoutIntent && <Notice action={() => {
            purchaseTrigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
            setCheckoutTarget({ kind: "product", ...checkoutIntent });
          }} label={t("Continue purchase", "继续购买")}>
            {t("You have an unfinished purchase.", "你有一笔尚未完成的购买。")}</Notice>}
          {categories.length > 0 && <ShopSelect label={t("Product category", "商品分类")}
            value={categoryKey} onValueChange={setCategoryKey} options={[
              { value: "all", label: t("All products", "全部商品") },
              ...categories.map(category => ({ value: "category:" + category.categoryKey, label: category.name })),
            ]} />}
          <div className="shop-grid">{products.filter(item => categoryKey === "all" || categoryKey === "category:" + item.categoryKey).map(item =>
            <ProductCard key={item.productCode} product={item} {...details}
              busy={busy}
              buy={publicOnly ? undefined : event => openPurchase(item.productCode, event.currentTarget)} />)}</div>
        </>}
    {!publicOnly && checkoutDialogOpen && (
      <CheckoutDialog
        open
        externalOverlayOpen={checkoutOpen}
        title={checkoutTarget?.kind === "order" ? t("Order payment", "订单支付") : (product?.name || t("Checkout", "确认购买"))}
        description={product ? purchaseLabel(product, t) : t("One-time purchase", "一次性购买")}
        onClose={closePurchase}
        t={t}
        preface={!userId ? (
          <section className="shop-panel">
            {product && <ProductPrice {...{ product, channel: product.channels[0], t, locale }} />}
            <Button type="button" onClick={onSignIn}>{t("Sign in to buy", "登录后购买")}</Button>
          </section>
        ) : null}
        panelProps={{
          flow: userId ? checkoutFlow : null,
          host: checkoutHost,
          locale,
          loading: userId ? checkoutLoading : false,
          initError: userId ? checkoutError : "",
          payPreference: "auto",
          manualMock: checkoutManualMock,
          onManualMockClear: () => setCheckoutManualMock(null),
          onSignIn,
          onAuthLost: () => { void runtime?.auth?.getUser().catch(() => {}); },
          onRetryInit: () => setCheckoutInitAttempt(count => count + 1),
          onStartNewPurchase: checkoutTarget?.kind !== "order" && (checkoutTarget?.productCode || product?.productCode) ? () => {
            const targetCode = checkoutTarget?.productCode || product?.productCode;
            checkoutStorage?.clear();
            setCheckoutIntent(null);
            setCheckoutOrderNo(null);
            setCheckoutTarget({ kind: "product", productCode: targetCode });
            setCheckoutInitAttempt(count => count + 1);
          } : undefined,
          onOrderCreated: snap => {
            if (snap?.order?.orderNo) {
              setCheckoutOrderNo(snap.order.orderNo);
            }
          },
          onSettled: snap => {
            checkoutStorage?.clear();
            setCheckoutIntent(null);
            if (snap?.order?.orderNo) {
              setCheckoutOrderNo(snap.order.orderNo);
            }
            if (snap?.order?.orderNo && sdk && lifetime.current) {
              void follow(snap.order.orderNo, lifetime.current.signal, 1).catch(() => {});
            }
          },
          footerSlot: (checkoutOrderNo || checkoutFlow?.snapshot()?.order?.orderNo) ? (
            <Button
              type="button"
              variant="outline"
              className="shop-view-order"
              onClick={() => {
                const createdOrderNo = checkoutOrderNo || checkoutFlow?.snapshot()?.order?.orderNo;
                checkoutFlow?.dispose();
                setCheckoutFlow(null);
                setCheckoutTarget(null);
                setCheckoutOrderNo(null);
                select(null);
                setOrderInDialog(false);
                showOrder(createdOrderNo);
              }}
            >
              {t("View order", "查看订单")}
            </Button>
          ) : null,
        }}
      />
    )}
    {!publicOnly && purchaseDialog && <Dialog.Root open onOpenChange={open => { if (!open) closePurchase(); }}>
      <Dialog.Portal><Dialog.Overlay className="shop-overlay" />
        <Dialog.Content className="shop-dialog shop-purchase-dialog" onCloseAutoFocus={event => event.preventDefault()}>
          <div className="shop-dialog-heading">
            <Dialog.Title>{orderInDialog ? t("Order details", "订单详情") : product.name}</Dialog.Title>
            <Dialog.Close asChild><Button variant="ghost" className="shop-icon-button" disabled={busy}
              aria-label={t("Close", "关闭")}><X size={18} /></Button></Dialog.Close>
          </div>
          <Dialog.Description className="sr-only">{orderInDialog ? t("Payment status", "付款状态") : purchaseLabel(product, t)}</Dialog.Description>
          {notice}
          {orderInDialog ? <>{orderContent}
            <Button variant="outline" className="shop-view-order" onClick={() => setOrderInDialog(false)}>
              {t("View order", "查看订单")}
            </Button></> : <PurchasePanel key={product.productCode} {...{
              ...details, product, userId, busy, intent, issue, onSignIn,
              quote: input => sdk.quote(product.productCode, { ...input, locale }),
              onQuote: input => run(async () => { await input(); }),
              confirm: quote => run(signal => confirmQuote(quote, signal)),
              resume: () => run(signal => place(intent, signal)),
            }} />}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>}
    {mockDialog && <Dialog.Root open onOpenChange={open => { if (!open) { setMockDialog(null); setCheckoutOpen(false); } }}>
      <Dialog.Portal><Dialog.Overlay className="shop-overlay" /><Dialog.Content className="shop-dialog">
        <Dialog.Title>{t("Simulated checkout", "模拟收银台")}</Dialog.Title>
        <Dialog.Description>{money(mockDialog, locale)}</Dialog.Description>
        <div className="shop-actions">
          <Dialog.Close asChild><Button variant="outline">{t("Back to order", "返回订单")}</Button></Dialog.Close>
          <Button disabled={busy} onClick={() => run(() => mockDialog.confirm())}>{t("Simulate payment", "确认模拟支付")}</Button>
        </div>
      </Dialog.Content></Dialog.Portal>
    </Dialog.Root>}
  </main>;
}

function ProductPrice({ product, channel, t, locale }) {
  const channels = channel ? [channel] : product.channels;
  const prices = channels.map(option => option.price ?? option.checkoutPrice ?? option.displayPrice);
  const comparable = prices.every(price => price && price.currency === prices[0]?.currency);
  const amounts = comparable ? prices.map(price => price.amountMinor) : [];
  const price = amounts.length ? { amountMinor: Math.min(...amounts), currency: prices[0].currency } : null;
  const from = amounts.some(amount => amount !== price?.amountMinor);
  return <div className="shop-card-price">
    {price ? <>{from ? <span>{t("From", "起价")}</span> :
      channels.some(option => !option.price && !option.checkoutPrice) && <span>{t("Base price", "基础价")}</span>}
      <strong>{money(price, locale)}</strong>{(channel?.billingInterval ?? product.billingInterval) && <span>{periodSuffix({ ...product, billingInterval: channel?.billingInterval ?? product.billingInterval }, t)}</span>}</>
      : <span>{t("Price at checkout", "结账时确认价格")}</span>}
  </div>;
}

function ProductCard({ product, t, locale, buy, busy }) {
  const subscription = product.purchaseType === "subscription";
  const channel = product.channels.length === 1 ? product.channels[0] : undefined;
  return <article className="shop-card">
    <div className="shop-card-art" aria-hidden="true">{subscription ? <CalendarDays /> : <Coins />}</div>
    <p className="shop-type">{purchaseLabel(product, t)}</p>
    <h2>{product.name}</h2>{product.description && <p>{product.description}</p>}
    <ProductPrice {...{ product, t, locale }} />
    {channel?.checkoutPrice && usesDemoBilling(channel) && <p className="shop-mode">{t("Sandbox price · United States", "沙箱价格 · 美国")}</p>}
    {buy && <Button className="shop-card-action" disabled={busy}
      onClick={buy} aria-label={t(`Buy ${product.name}`, `购买 ${product.name}`)}>
      {t("Buy", "购买")} <ArrowRight size={16} />
    </Button>}
  </article>;
}

function PurchasePanel({ product, t, locale, onSignIn, userId, busy, intent, issue, quote, onQuote, confirm, resume }) {
  const initialSelection = product.channels[0];
  const [bindingId, selectBinding] = useState(initialSelection ? optionKey(initialSelection) : "");
  const [offer, setOffer] = useState(null);
  const lastAutomaticQuote = useRef(null);
  const channel = product.channels.find(item => optionKey(item) === bindingId);
  const demoBilling = usesDemoBilling(channel);
  const canQuote = Boolean(channel?.price || demoBilling);
  const requestQuote = billing => onQuote(async () => setOffer(await quote({ ...quoteSelection(channel), ...(billing && { billing }) })));
  useEffect(() => { if (issue === "quote_changed") setOffer(null); }, [issue]);
  useEffect(() => {
    if (!userId || !canQuote || intent || busy || lastAutomaticQuote.current === bindingId) return;
    lastAutomaticQuote.current = bindingId;
    void requestQuote();
  }, [userId, canQuote, intent, busy, bindingId, requestQuote]);
  if (!channel) return <Notice>{t("This product is not on sale.", "此商品当前不可购买。")}</Notice>;
  const presentation = { ...product.presentation?.data, ...product.presentation?.rich };
  return <section className="shop-panel">
    <p className="shop-type">{purchaseLabel(product, t)}</p>
    {Object.keys(presentation).length > 0 && <dl className="grid gap-2">
      {Object.entries(presentation).map(([key, value]) => <div key={key}>
        <dt className="shop-type">{product.presentation.labels?.[key] ?? key}</dt>
        <dd lang={product.presentation.fieldLocales?.[key]}>
          <ContentPresentation value={value} yes={t("Yes", "是")} no={t("No", "否")} />
        </dd>
      </div>)}
    </dl>}
    {!offer && <ProductPrice {...{ product, channel, t, locale }} />}
    {intent ? <Notice action={resume} label={t("Continue purchase", "继续购买")}>
      {t("You have an unfinished purchase.", "你有一笔尚未完成的购买。")}</Notice> : !userId ?
      <Button type="button" onClick={onSignIn}>{t("Sign in to buy", "登录后购买")}</Button> :
      <form className="shop-form" onSubmit={event => {
        event.preventDefault();
        if (canQuote) { void requestQuote(); return; }
        const form = new FormData(event.currentTarget);
        void requestQuote({ email: form.get("email"), countryCode: String(form.get("country")).toUpperCase(),
          ...(form.get("postal") ? { postalCode: form.get("postal") } : {}) });
      }}>
        {product.channels.length > 1 && <div className="shop-select-field">
          <span>{t("Payment option", "支付方式")}</span>
          <ShopSelect label={t("Payment option", "支付方式")} disabled={busy} value={bindingId} onValueChange={key => {
            lastAutomaticQuote.current = null;
            selectBinding(key);
            setOffer(null);
          }} options={product.channels.map((item, index) => {
            const price = item.price ?? item.displayPrice;
            const name = item.label || `${t("Option", "渠道")} ${index + 1}`;
            const interval = item.billingInterval && billingTerms[item.billingInterval] ? t(...billingTerms[item.billingInterval].name) : null;
            return { value: optionKey(item), label: [name, item.priceOptionId && price?.currency, interval].filter(Boolean).join(" · ") };
          })} />
        </div>}
        {demoBilling && <p className="shop-mode">{t("Sandbox quote · United States", "沙箱报价 · 美国")}</p>}
        {!canQuote && !offer && <BillingFields t={t} />}
        {offer ? <section className="shop-quote" aria-label={t("Confirmed quote", "待确认报价")}>
          {offer.display?.name && offer.display.name !== product.name && <p>{offer.display.name}</p>}
          <dl>
            <TaxBreakdown {...{ offer, locale, t }} />
            <div className="shop-total"><dt>{t("Total", "应付金额")}</dt><dd>{money(offer, locale)} {offer.currency}{periodSuffix({ ...product, billingInterval: offer.billingInterval ?? channel.billingInterval }, t)}</dd></div>
          </dl>
          {offer.mode === "mock" && <p className="shop-mode">{t("Simulated payment", "模拟支付")}</p>}
          <div className="shop-actions">
            <Button type="button" onClick={() => confirm(offer)} disabled={busy}>{t("Confirm purchase", "确认购买")}</Button>
            <Button type="button" variant="outline" onClick={() => { setOffer(null); if (canQuote) void requestQuote(); }} disabled={busy}>{t("Update quote", "重新获取报价")}</Button>
          </div>
        </section> : busy ?
          <p role="status">{t("Getting quote…", "正在获取报价…")}</p> :
          <div><Button type="submit" variant="outline">{t("Review quote", "查看报价")}</Button></div>}
      </form>}
  </section>;
}

function OrdersList({ sdk, userId, issue, retry, onSignIn, t, locale }) {
  const [items, setItems] = useState(null);
  const [cursor, setCursor] = useState(null);
  const [nextCursor, setNextCursor] = useState(null);
  const [pending, setPending] = useState(true);
  const [error, setError] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const supported = typeof sdk?.listOrders === "function";
  useEffect(() => {
    if (!userId || !supported) return;
    let active = true;
    setPending(true);
    setError(null);
    sdk.listOrders({ cursor: cursor ?? undefined }).then(page => {
      if (!active) return;
      setItems(rows => cursor ? [...(rows ?? []), ...page.items] : page.items);
      setNextCursor(page.nextCursor);
    }, reason => { if (active) setError(reason?.code ?? "transport"); })
      .finally(() => { if (active) setPending(false); });
    return () => { active = false; };
  }, [sdk, userId, supported, cursor, attempt]);
  const date = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" });
  const unavailable = issue || (sdk && !supported);
  return <main id="shop-main" tabIndex={-1} className="site-container shop-content">
    <Button variant="ghost" className="shop-back" asChild>
      <LocalShopLink to="/"><ArrowLeft size={16} />{t("Back to shop", "返回商店")}</LocalShopLink>
    </Button>
    <div className="shop-title"><h1>{t("My orders", "我的订单")}</h1></div>
    {!userId || error === "sign_in" ? <Notice action={onSignIn} label={t("Sign in", "登录")}>
      {t("Sign in to view your orders.", "登录后查看你的订单。")}
    </Notice> : unavailable || error ? <Notice error action={unavailable ? retry : () => setAttempt(value => value + 1)}
      label={t("Try again", "重试")}>{t("Could not load your orders.", "暂时无法读取订单。")}</Notice>
      : !items && <ShopSkeleton kind="order" label={t("Loading your orders", "正在读取订单")} />}
    {userId && error !== "sign_in" && items && (items.length ? <>
      <ul className="divide-y divide-border rounded-xl border border-border bg-card">
        {items.map(item => <li key={item.orderNo} className="flex flex-wrap items-center justify-between gap-3 p-4 sm:p-5">
          <div className="min-w-0">
            <LocalShopLink to={"/orders/" + encodeURIComponent(item.orderNo)}
              className="font-semibold break-words hover:underline">{item.name}</LocalShopLink>
            <p className="mt-1 text-sm text-muted-foreground"><time dateTime={item.createdAt}>{date.format(new Date(item.createdAt))}</time></p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold tabular-nums">{money(item, locale)} {item.currency}</span>
            <span className="shop-order-state" data-paid={item.status === "paid"}>
              {item.status === "paid" ? t("Payment confirmed", "支付已确认") : t("Payment pending", "待确认付款")}
            </span>
          </div>
        </li>)}
      </ul>
      {nextCursor && !error && <div className="shop-actions"><Button variant="outline" disabled={pending} onClick={() => setCursor(nextCursor)}>
        {pending ? t("Loading…", "正在加载…") : t("Load more", "加载更多")}
      </Button></div>}
    </> : <Notice>{t("You have no orders yet.", "你还没有订单。")}</Notice>)}
  </main>;
}

function SubscriptionList({ sdk, userId, issue, retry, onSignIn, t, locale }) {
  const [items, setItems] = useState(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!sdk || !userId) return;
    let active = true;
    setFailed(false);
    sdk.listSubscriptions().then(rows => { if (active) setItems(rows); }, () => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [sdk, userId, attempt]);
  return <main id="shop-main" tabIndex={-1} className="site-container shop-content">
    <Button asChild variant="ghost" className="shop-back"><LocalShopLink to="/">
      <ArrowLeft aria-hidden />{t("Back to shop", "返回商店")}
    </LocalShopLink></Button>
    <div className="shop-title"><h1>{t("My subscriptions", "我的订阅")}</h1></div>
    {!userId ? <Button type="button" onClick={onSignIn}>{t("Sign in to view subscriptions", "登录后查看订阅")}</Button> :
      issue || failed ? <Notice error action={issue ? retry : () => setAttempt(attempt + 1)} label={t("Try again", "重试")}>
        {t("Could not load your subscriptions.", "暂时无法读取订阅。")}</Notice> :
      !items ? <ShopSkeleton kind="subscriptions" label={t("Loading subscriptions", "正在读取订阅")} /> :
      !items.length ? <Notice>{t("You have no subscriptions.", "你还没有订阅。")}</Notice> :
      <div className="shop-grid">{items.map(item => <article className="shop-panel" key={item.subscriptionId}>
        <h2>{item.product.name}</h2>
        <p className="shop-type">{purchaseLabel(item.product, t)}</p>
        <SubscriptionDetails {...{ sdk, t, locale }} subscription={item} onChange={update =>
          setItems(rows => rows.map(row => row.subscriptionId === item.subscriptionId ? { ...row, ...update } : row))} />
        <div className="shop-actions"><Button variant="outline" asChild><LocalShopLink to={"/orders/" + item.initialOrderNo}>
          {t("View original order", "查看首购订单")}</LocalShopLink></Button></div>
        {item.mode === "mock" && <p className="shop-mode">{t("Simulated payment", "模拟支付")}</p>}
      </article>)}</div>}
  </main>;
}

function SubscriptionDetails({ subscription, sdk, onChange, t, locale }) {
  const [confirm, setConfirm] = useState(false);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const { status, paidThrough, cancelEffectiveAt, nextChargeAt, subscriptionId } = subscription;
  const date = value => value ? new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(new Date(value)) : "—";
  const label = status === "canceled" ? t("Ended", "已结束") : cancelEffectiveAt ? t("Cancellation scheduled", "已安排期末取消") :
    status === "past_due" ? t("Past due", "欠费") : t("Active", "有效");
  const cancel = async () => {
    setPending(true);
    setFailed(false);
    try {
      onChange(await sdk.cancelSubscription(subscriptionId));
      setConfirm(false);
    } catch { setFailed(true); }
    finally { setPending(false); }
  };
  return <section aria-label={t("Subscription", "订阅")}>
    <dl>
      <div><dt>{t("Subscription status", "订阅状态")}</dt><dd>{label}</dd></div>
      <div><dt>{t("Paid through", "已付有效期")}</dt><dd>{date(paidThrough)}</dd></div>
      {cancelEffectiveAt ? <div><dt>{t("Cancellation effective", "取消生效时间")}</dt><dd>{date(cancelEffectiveAt)}</dd></div> :
        nextChargeAt && <div><dt>{t("Next payment", "下次扣款")}</dt><dd>{date(nextChargeAt)}</dd></div>}
    </dl>
    {status !== "canceled" && !cancelEffectiveAt && <div className="shop-actions">
      {confirm ? <>
        <p>{t("Stop renewal at the end of the billing period. Your paid period remains valid.",
          "本期结束后停止续费，已付账期内仍可使用。")}</p>
        <Button disabled={pending || !sdk} onClick={cancel}>{t("Confirm cancellation", "确认期末取消")}</Button>
        <Button variant="outline" disabled={pending} onClick={() => { setConfirm(false); setFailed(false); }}>
          {t("Keep subscription", "保留订阅")}</Button>
      </> : <Button variant="outline" onClick={() => setConfirm(true)}>{t("Cancel at period end", "期末取消")}</Button>}
      {failed && <Notice error>{t("Cancellation is unconfirmed. Try again or refresh the subscription.",
        "取消结果待确认，请重试或刷新订阅。")}</Notice>}
    </div>}
  </section>;
}

function OrderCard({ current, subscription, sdk, setSubscription, t, locale, busy, back, pay, refresh }) {
  const paid = current.status === "paid";
  const failed = current.payment?.status === "failed";
  const review = current.verification === "review";
  const refundStatus = {
    requested: t("Refund requested", "已申请退款"), unknown: t("Checking refund", "核对退款中"),
    pending_approval: t("Awaiting refund approval", "退款待审批"), approved: t("Refund approved", "退款已批准"),
    rejected: t("Refund rejected", "退款被拒绝"), failed: t("Refund failed", "退款失败"),
  };
  const state = review ? t("Payment under review", "付款待核对") : paid ? t("Payment confirmed", "支付已确认") : failed ? t("Payment failed", "支付失败") :
    current.payment ? t("Awaiting confirmation", "等待付款确认") : t("Awaiting payment", "等待付款");
  const delivery = {
    delivered: t("Sample delivery completed", "样例交付已完成"),
    handoff: t("Awaiting business fulfillment", "等待业务处理"),
    failed: t("Delivery requires attention", "交付失败"),
    pending: t("Delivery pending", "等待交付"),
  }[current.delivery];
  const date = value => value ? new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(new Date(value)) : "—";
  return <section className="shop-panel shop-order">
    <div className="shop-order-state" data-paid={paid}>{paid && <Check size={18} />}{state}</div>
    <h2>{current.product.name}</h2>
    <dl>
      <div><dt>{t("Order number", "订单号")}</dt><dd>{current.orderNo}</dd></div>
      <div><dt>{t("Amount", "金额")}</dt><dd>{money(current, locale)} {current.currency}{periodSuffix(current.product, t)}</dd></div>
      {paid && <div><dt>{t("Paid at", "确认付款时间")}</dt><dd>{date(current.paidAt)}</dd></div>}
      {current.refunds?.map(refund => <div key={refund.refundId}>
        <dt>{refundStatus[refund.status] ?? refund.status}</dt><dd>{money(refund, locale)} {refund.currency}</dd>
      </div>)}
      {delivery && <div><dt>{t("Fulfillment", "交付进度")}</dt><dd>{delivery}</dd></div>}
      {current.period && <div><dt>{t("Billing period", "账期")}</dt><dd>{date(current.period.startsAt)} – {date(current.period.endsAt)}</dd></div>}

    </dl>
    {subscription?.subscriptionId === current.subscriptionId && subscription &&
      <SubscriptionDetails key={subscription.subscriptionId} {...{ subscription, sdk, t, locale }} onChange={setSubscription} />}
    {(current.payment?.mode ?? current.quote?.mode) === "mock" && <p className="shop-mode">{t("Simulated payment", "模拟支付")}</p>}
    <div className="shop-actions">
      {!paid && !review && current.kind !== "subscription_renewal" && <Button data-checkout-trigger disabled={busy} onClick={pay}>
        {failed ? t("Retry payment", "重试支付") : t("Continue payment", "继续支付")}</Button>}
      <Button disabled={busy} variant="outline" onClick={refresh}>{t("Refresh status", "刷新状态")}</Button>
      {back && <Button variant="ghost" asChild><a href={back}>{t("Return to application", "返回业务页面")}</a></Button>}
    </div>
  </section>;
}

createRoot(document.getElementById("root")).render(<ThemeProvider><App /></ThemeProvider>);

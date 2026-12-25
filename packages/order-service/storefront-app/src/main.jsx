import { ContentPresentation } from "../../../content-ui/src/presentation";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { ArrowLeft, ArrowRight, CalendarDays, Check, ChevronDown, Coins, Moon, Sun, X } from "lucide-react";
import { Dialog, Select } from "radix-ui";
import { browserCheckoutHost } from "@mosaic-base/commerce-web-sdk/browser";
import { ThemeProvider, useTheme } from "../../../site-kit/src/design-system/ThemeProvider";
import { SiteButton as Button } from "../../../site-kit/src/components/layout/SiteButton";
import { Logo } from "../../../site-kit/src/components/Logo";
import { openBuyerSdk, openOriginalPaddleCheckout, pendingPurchase, safeReturn, startStorefront } from "./runtime";
import "./style.css";

const siteName = "Mosaic Base";
const billingTerms = {
  month: { name: ["Monthly subscription", "月付订阅"], amount: ["/ month", "/ 月"] },
  quarter: { name: ["Quarterly subscription", "季付订阅"], amount: ["/ quarter", "/ 季度"] },
  year: { name: ["Annual subscription", "年付订阅"], amount: ["/ year", "/ 年"] },
};
const purchaseLabel = (product, t) => product.purchaseType === "subscription" ?
  t(...(billingTerms[product.billingInterval]?.name ?? ["Subscription", "订阅"])) : t("One-time purchase", "一次性购买");
const periodSuffix = (product, t) => billingTerms[product.billingInterval] ? " " + t(...billingTerms[product.billingInterval].amount) : "";
const shopPath = "/" + location.pathname.split("/")[1];
const shopQuery = (values = {}) => {
  const params = new URLSearchParams(values);
  const app = new URLSearchParams(location.search).get("app");
  if (app) params.set("app", app);
  return params.size ? "?" + params : "";
};
const routeOrder = () => /^\/[^/]+\/orders\/([a-f0-9-]{36})\/?$/.exec(location.pathname)?.[1] ?? null;
const routeProduct = () => new URLSearchParams(location.search).get("product");
const money = (value, locale) => {
  const f = new Intl.NumberFormat(locale, { style: "currency", currency: value.currency });
  return f.format(value.amountMinor / (10 ** f.resolvedOptions().maximumFractionDigits));
};
const signIn = (realm, application) => "/auth?" + new URLSearchParams({
  redirect: location.pathname + location.search, ...(realm && realm !== "default-client" && { realm, ...(application && { application }) }),
});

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

function ShopHeader({ runtime, t, site, locale, session }) {
  const { resolvedTheme, setTheme } = useTheme();
  const navName = ({ href, label }) => ({ "/blog": t("Blog", "博客"), "/docs": t("Docs", "文档"),
    "/shop": t("Shop", "商店"), "/products": t("Products", "产品") })[href] || label;
  const subscriptionsPath = shopPath + "/subscriptions";
  const languages = runtime?.locale.getSupportedLocales() ?? [];
  return <header className="site-header">
      <div className="site-container site-header-inner">
        <a className="site-brand" href="/" data-site-brand>
          {site?.logoUrl ? <img src={site.logoUrl} width="28" height="28" alt="" /> : <Logo size={28} />}
          <span>{site?.name || siteName}</span>
        </a>
        <nav className="shop-nav" aria-label={t("Main navigation", "站点导航")}>
          {runtime?.nav.filter(link => link.href !== "/shop").slice(0, 4).map(link =>
            <a key={link.href} href={link.href}>{navName(link)}</a>)}
          {session?.user && <a href={subscriptionsPath + shopQuery()} aria-current={location.pathname === subscriptionsPath ? "page" : undefined}>{t("My subscriptions", "我的订阅")}</a>}
          <a href={shopPath + shopQuery()} aria-current={location.pathname === shopPath ? "page" : undefined}>{t("Shop", "商店")}</a>
        </nav>
        <div className="site-header-actions">
          {runtime?.config.shops?.length > 1 && <ShopSelect label={t("Shop application", "店铺应用")}
            value={runtime.config.appKey} options={runtime.config.shops.map(({ appKey }) => ({ value: appKey, label: appKey }))}
            onValueChange={app => {
              const path = location.pathname === subscriptionsPath ? subscriptionsPath : shopPath;
              location.assign(path + "?" + new URLSearchParams({ app }));
            }} />}
          {languages.length > 1 && <ShopSelect label={t("Language", "语言")} value={locale}
            onValueChange={language => void runtime.locale.setLocale(language).catch(() => {})}
            options={languages.map(language => ({ value: language,
              label: new Intl.DisplayNames([language], { type: "language" }).of(language) }))} />}
          <Button variant="ghost" className="shop-icon-button" aria-label={t("Toggle theme", "切换主题")}
            onClick={() => setTheme(resolvedTheme === "dark" ? "light" : "dark")}>
            {resolvedTheme === "dark" ? <Sun size={18} /> : <Moon size={18} />}
          </Button>
          {runtime && <Button variant="outline" asChild><a href={session?.user ? "/profile" : signIn(runtime.config.realmKey, runtime.config.applicationKey)}>
            {session?.user ? t("Account", "账户") : t("Sign in", "登录")}
          </a></Button>}
        </div>
      </div>
    </header>;
}

function SiteChrome({ children, ...header }) {
  const { t, site } = header;
  return <div className="shop-shell">
    <ShopHeader {...header} />
    {children}
    <footer className="site-footer"><div className="site-container site-footer-inner">
      <a href="/">{site?.name || siteName}</a>
      <a href={shopPath + shopQuery()}>{t("Shop", "商店")}</a>
    </div></footer>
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
    }, () => { if (keep) setFailed(true); });
    return () => { keep = false; if (acquired) void acquired.shell.dispose(); };
  }, [generation]);
  if (runtime) return <Storefront runtime={runtime} />;
  const kind = location.pathname === shopPath + "/subscriptions" ? "subscriptions" : routeOrder() ? "order" : "catalog";
  const title = { subscriptions: "My subscriptions", order: "Order details", catalog: "Shop" }[kind];
  return <SiteChrome t={en => en}><main className="site-container shop-content">
    <div className="shop-title"><h1>{title}</h1></div>
    {failed ? <Notice error action={() => retry(generation + 1)} label="Try again">
      The shop is temporarily unavailable.
    </Notice> : <ShopSkeleton kind={kind} label="Loading the shop" />}
  </main></SiteChrome>;
}

function Storefront({ runtime }) {
  const { locale: localeHost, auth, shell } = runtime;
  const locale = useSyncExternalStore(localeHost.subscribe, localeHost.getLocale);
  const t = (en, zh) => locale.startsWith("zh") ? zh : en;
  const [session, setSession] = useState(auth.getState());
  const [site, setSite] = useState(null);
  const lastBuyer = useRef(session.user?.userId);
  useEffect(() => auth.onAuthStateChange((_event, state) => {
    const nextBuyer = state.user?.userId;
    if (nextBuyer && lastBuyer.current && nextBuyer !== lastBuyer.current) {
      pendingPurchase(runtime.config, lastBuyer.current)?.clear();
    }
    if (nextBuyer) lastBuyer.current = nextBuyer;
    setSession(state);
  }), [auth, runtime.config]);
  useEffect(() => {
    let current = true;
    document.documentElement.lang = locale;
    shell.getSdk("site.config").then(reader => reader.getConfig(locale)).then(data => {
      if (current) { setSite(data); document.title = `${t("Shop", "商店")} · ${data?.name || siteName}`; }
    }).catch(() => {});
    return () => { current = false; };
  }, [locale, shell]);
  const userId = session.user?.userId ?? null;
  return <SiteChrome {...{ runtime, t, locale, session, site }}>
    <Buyer key={userId ?? "anonymous"} {...{ runtime, locale, userId, t }} />
  </SiteChrome>;
}

function Buyer({ runtime, userId, t, locale }) {
  const [sdk, setSdk] = useState(null);
  const [products, setProducts] = useState(null);
  const [categories, setCategories] = useState([]);
  const [categoryKey, setCategoryKey] = useState("all");
  const [selected, select] = useState(routeProduct);
  const [orderNo, setOrderNo] = useState(routeOrder);
  const [orderInDialog, setOrderInDialog] = useState(false);
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [order, setOrder] = useState(null);
  const [subscription, setSubscription] = useState(null);
  const [issue, setIssue] = useState("");
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [mockDialog, setMockDialog] = useState(null);
  const [intent, setIntent] = useState(() => pendingPurchase(runtime.config, userId)?.read() ?? null);
  const purchase = pendingPurchase(runtime.config, userId);
  const lifetime = useRef(null);
  const locked = useRef(false);
  const checkoutRegion = useRef(null);
  const purchaseTrigger = useRef(null);
  const back = safeReturn(new URLSearchParams(location.search).get("returnTo"), runtime.config.returnPaths);
  const query = shopQuery(back ? { returnTo: back } : {});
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
    }).catch(() => { if (!controller.signal.aborted) setIssue("unavailable"); });
    const navigate = () => {
      setOrderNo(routeOrder()); select(routeProduct()); setOrder(null); setOrderInDialog(false); setIssue("");
    };
    window.addEventListener("popstate", navigate);
    return () => {
      controller.abort();
      window.removeEventListener("popstate", navigate);
      if (acquired) void acquired.close();
    };
  }, [runtime, userId, loadAttempt]);

  useEffect(() => {
    if (!sdk) return;
    let keep = true;
    sdk.listProducts(undefined, locale, undefined, { summary: typeof sdk.getProduct === "function" }).then(items => { if (keep) setProducts(items); }, error => { if (keep) setIssue(error.code || "transport"); });
    return () => { keep = false; };
  }, [sdk, locale]);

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
    if (!sdk?.listProductCategories) return;
    let keep = true;
    sdk.listProductCategories().then(items => { if (keep) setCategories(items); }, () => {});
    return () => { keep = false; };
  }, [sdk]);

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
    openOriginalPaddleCheckout(runtime.config.appKey, orderNo, paymentId, signal, () => {
      if (signal.aborted) return;
      void follow(orderNo, signal, 10).catch(error => { if (!signal.aborted) setIssue(error.code || "transport"); });
    }).catch(() => { if (!signal.aborted) setIssue("checkout_unavailable"); })
      .finally(() => { if (!signal.aborted) setBusy(false); });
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
      if (signal.aborted || routeOrder() !== orderId) return;
      setOrder(result);
      if (result.status === "paid" || result.payment?.status === "failed") return;
      if (count + 1 < attempts) await new Promise(resolve => setTimeout(resolve, 750));
    }
  }

  async function pay(orderId, signal, retryOf) {
    const payment = await sdk.startPayment(orderId, retryOf);
    if (signal.aborted || routeOrder() !== orderId) return;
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
    const originalIntent = purchase.read() ?? value;
    purchase.save(originalIntent);
    setIntent(originalIntent);
    let created;
    try { created = await sdk.createOrder(originalIntent); }
    catch (error) {
      if (error.code === "quote_changed" || error.code === "not_found" || error.code === "subscription_group_occupied") { purchase.clear(); setIntent(null); }
      throw error;
    }
    if (signal.aborted) return;
    history.pushState(null, "", shopPath + "/orders/" + encodeURIComponent(created.orderNo) + query);
    setOrderNo(created.orderNo);
    setOrderInDialog(true);
    select(null);
    setOrder(created);
    purchase.clear();
    setIntent(null);
    await pay(created.orderNo, signal);
  }

  const product = productDetail?.productCode === selected ? productDetail : products?.find(item => item.productCode === selected);
  const current = order?.orderNo === orderNo ? order : null;
  const orderPage = orderNo && !orderInDialog;
  const purchaseDialog = !checkoutOpen && !orderPage && Boolean(product || orderInDialog);
  const openPurchase = (code, trigger) => {
    purchaseTrigger.current = trigger;
    history.replaceState(null, "", shopPath + shopQuery({ product: code, ...(back && { returnTo: back }) }));
    select(code);
    setIssue("");
  };
  const closePurchase = () => {
    if (locked.current) return;
    const method = orderNo ? "pushState" : "replaceState";
    history[method](null, "", shopPath + query);
    select(null);
    setOrderInDialog(false);
    setOrderNo(null);
    setOrder(null);
    setIssue("");
    requestAnimationFrame(() => purchaseTrigger.current?.focus());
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
  const notice = issue && <Notice error action={issue === "sign_in" ? () => location.assign(signIn(runtime.config.realmKey, runtime.config.applicationKey)) : retry}
    label={issue === "sign_in" ? t("Sign in", "登录") : t("Try again", "重试")}>{issueText[issue] || issueText.transport}</Notice>;
  if (location.pathname === shopPath + "/subscriptions") return <SubscriptionList {...{ sdk, userId, issue, retry, realm: runtime.config.realmKey, application: runtime.config.applicationKey, ...details }} />;

  const orderContent = current ? <OrderCard {...{ current, subscription, sdk, setSubscription, busy, back, ...details }}
    pay={() => run(signal => pay(orderNo, signal, current.payment?.status === "failed" ? current.payment.paymentId : undefined))}
    refresh={() => run(signal => follow(orderNo, signal))} /> :
    !userId ? <Notice action={() => location.assign(signIn(runtime.config.realmKey, runtime.config.applicationKey))} label={t("Sign in", "登录")}>
      {t("Sign in to view your order.", "请登录后查看订单。")}</Notice> :
      !issue && <ShopSkeleton kind="order" label={t("Loading your order", "正在读取订单")} />;

  return <main className="site-container shop-content" id="shop-main">
    <div ref={checkoutRegion} className="shop-checkout-region" />
    {orderPage && <Button variant="ghost" className="shop-back" asChild>
      <a href={shopPath + query}><ArrowLeft size={16} />{t("Back to shop", "返回商店")}</a>
    </Button>}
    <div className="shop-title">
      <h1>{orderPage ? t("Order details", "订单详情") : t("Shop", "商店")}</h1>
    </div>
    {!purchaseDialog && notice}
    {orderPage ? orderContent
      : !products ? !issue && <ShopSkeleton kind="catalog" label={t("Loading products", "正在读取商品")} />
        : !products.length ? <Notice>{t("No products are on sale right now.", "目前没有在售商品。")}</Notice>
        : <>
          {selected && !product && <Notice>{t("This product is not on sale.", "此商品当前不可购买。")}</Notice>}
          {intent && <Notice action={() => run(signal => place(intent, signal))} label={t("Continue purchase", "继续购买")}>
            {t("You have an unfinished purchase.", "你有一笔尚未完成的购买。")}</Notice>}
          {categories.length > 0 && <ShopSelect label={t("Product category", "商品分类")}
            value={categoryKey} onValueChange={setCategoryKey} options={[
              { value: "all", label: t("All products", "全部商品") },
              ...categories.map(category => ({ value: "category:" + category.categoryKey, label: category.name })),
            ]} />}
          <div className="shop-grid">{products.filter(item => categoryKey === "all" || categoryKey === "category:" + item.categoryKey).map(item =>
            <ProductCard key={item.productCode} product={item} {...details}
              buy={event => openPurchase(item.productCode, event.currentTarget)} />)}</div>
        </>}
    {purchaseDialog && <Dialog.Root open onOpenChange={open => { if (!open) closePurchase(); }}>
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
              ...details, product, userId, busy, intent, issue, realm: runtime.config.realmKey, application: runtime.config.applicationKey,
              quote: input => sdk.quote(product.productCode, { ...input, locale }),
              onQuote: input => run(async () => { await input(); }),
              confirm: quote => run(signal => place({ quoteId: quote.quoteId, requestId: crypto.randomUUID(),
                productCode: product.productCode }, signal)),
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
  const prices = (channel ? [channel] : product.channels).map(option => option.price ?? option.displayPrice);
  const comparable = prices.every(price => price && price.currency === prices[0]?.currency);
  const amounts = comparable ? prices.map(price => price.amountMinor) : [];
  const price = amounts.length ? { amountMinor: Math.min(...amounts), currency: prices[0].currency } : null;
  const from = amounts.some(amount => amount !== price?.amountMinor);
  return <div className="shop-card-price">
    {price ? <>{from && <span>{t("From", "起价")}</span>}
      <strong>{money(price, locale)}</strong>{(channel?.billingInterval ?? product.billingInterval) && <span>{periodSuffix({ ...product, billingInterval: channel?.billingInterval ?? product.billingInterval }, t)}</span>}</>
      : <span>{t("Price at checkout", "结账时确认价格")}</span>}
  </div>;
}

function ProductCard({ product, t, locale, buy }) {
  const subscription = product.purchaseType === "subscription";
  return <article className="shop-card">
    <div className="shop-card-art" aria-hidden="true">{subscription ? <CalendarDays /> : <Coins />}</div>
    <p className="shop-type">{purchaseLabel(product, t)}</p>
    <h2>{product.name}</h2>{product.description && <p>{product.description}</p>}
    <ProductPrice {...{ product, t, locale }} />
    <Button className="shop-card-action" onClick={buy} aria-label={t(`Buy ${product.name}`, `购买 ${product.name}`)}>
      {t("Buy", "购买")} <ArrowRight size={16} />
    </Button>
  </article>;
}

const optionKey = option => option.priceOptionId ? `${option.bindingId}:${option.priceOptionId}` : option.bindingId;

function PurchasePanel({ product, t, locale, realm, application, userId, busy, intent, issue, quote, onQuote, confirm, resume }) {
  const [bindingId, selectBinding] = useState(product.channels[0] ? optionKey(product.channels[0]) : "");
  const [offer, setOffer] = useState(null);
  const lastAutomaticQuote = useRef(null);
  const channel = product.channels.find(item => optionKey(item) === bindingId);
  useEffect(() => { if (issue === "quote_changed") setOffer(null); }, [issue]);
  useEffect(() => {
    if (!userId || !channel?.price || intent || busy || lastAutomaticQuote.current === bindingId) return;
    lastAutomaticQuote.current = bindingId;
    void onQuote(async () => setOffer(await quote({ bindingId: channel.bindingId, priceOptionId: channel.priceOptionId })));
  }, [userId, channel, intent, busy, bindingId, onQuote, quote]);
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
      <Button asChild><a href={signIn(realm, application)}>{t("Sign in to buy", "登录后购买")}</a></Button> :
      <form className="shop-form" onSubmit={event => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        const input = { bindingId: channel.bindingId, priceOptionId: channel.priceOptionId };
        if (!channel.price) input.billing = { email: form.get("email"), countryCode: String(form.get("country")).toUpperCase(),
          ...(form.get("postal") ? { postalCode: form.get("postal") } : {}) };
        void onQuote(async () => setOffer(await quote(input)));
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
        {!channel.price && !offer && <div className="shop-billing">
          <label>{t("Billing email", "账单邮箱")}<input type="email" name="email" autoComplete="email" required /></label>
          <div className="shop-fields">
            <label>{t("Country code", "国家或地区代码")}<input name="country" placeholder="US" pattern="[A-Za-z]{2}" maxLength={2} autoComplete="billing country" required /></label>
            <label>{t("Postal code", "邮政编码")}<input name="postal" autoComplete="billing postal-code" /></label>
          </div>
        </div>}
        {offer ? <section className="shop-quote" aria-label={t("Confirmed quote", "待确认报价")}>
          {offer.display?.name && offer.display.name !== product.name && <p>{offer.display.name}</p>}
          <dl>
            <div><dt>{t("Subtotal", "小计")}</dt><dd>{money({ ...offer, amountMinor: offer.subtotalMinor }, locale)}</dd></div>
            <div><dt>{t("Tax", "税费")}</dt><dd>{money({ ...offer, amountMinor: offer.taxMinor }, locale)}</dd></div>
            <div className="shop-total"><dt>{t("Total", "应付金额")}</dt><dd>{money(offer, locale)} {offer.currency}{periodSuffix({ ...product, billingInterval: offer.billingInterval ?? channel.billingInterval }, t)}</dd></div>
          </dl>
          {offer.mode === "mock" && <p className="shop-mode">{t("Simulated payment", "模拟支付")}</p>}
          <div className="shop-actions">
            <Button type="button" onClick={() => confirm(offer)} disabled={busy}>{t("Confirm and pay", "确认并支付")}</Button>
            <Button type="button" variant="outline" onClick={() => setOffer(null)} disabled={busy}>{t("Update quote", "重新获取报价")}</Button>
          </div>
        </section> : <div><Button type="submit" disabled={busy}>{t("Review quote", "查看报价")}</Button></div>}
      </form>}
  </section>;
}

function SubscriptionList({ sdk, userId, issue, retry, realm, application, t, locale }) {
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
  return <main className="site-container shop-content">
    <div className="shop-title"><h1>{t("My subscriptions", "我的订阅")}</h1></div>
    {!userId ? <Button asChild><a href={signIn(realm, application)}>{t("Sign in to view subscriptions", "登录后查看订阅")}</a></Button> :
      issue || failed ? <Notice error action={issue ? retry : () => setAttempt(attempt + 1)} label={t("Try again", "重试")}>
        {t("Could not load your subscriptions.", "暂时无法读取订阅。")}</Notice> :
      !items ? <ShopSkeleton kind="subscriptions" label={t("Loading subscriptions", "正在读取订阅")} /> :
      !items.length ? <Notice>{t("You have no subscriptions.", "你还没有订阅。")}</Notice> :
      <div className="shop-grid">{items.map(item => <article className="shop-panel" key={item.subscriptionId}>
        <h2>{item.product.name}</h2>
        <p className="shop-type">{purchaseLabel(item.product, t)}</p>
        <SubscriptionDetails {...{ sdk, t, locale }} subscription={item} onChange={update =>
          setItems(rows => rows.map(row => row.subscriptionId === item.subscriptionId ? { ...row, ...update } : row))} />
        <div className="shop-actions"><Button variant="outline" asChild><a href={shopPath + "/orders/" + item.initialOrderNo + shopQuery()}>
          {t("View original order", "查看首购订单")}</a></Button></div>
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

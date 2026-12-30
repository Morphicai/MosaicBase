import { useEffect, useRef, useState } from "react";
import { ArrowRight, CheckCircle2, LockKeyhole, RefreshCw } from "lucide-react";
import { SiteButton as Button } from "../../../site-kit/src/components/layout/SiteButton";
import { BillingFields, money, optionKey, quoteSelection, TaxBreakdown, usesDemoBilling } from "./purchase";

export function checkoutErrorMessages(t) {
  return {
    sign_in: t("Sign in to continue with this purchase.", "请先登录以继续当前购买。"),
    forbidden: t("This purchase belongs to another account or is not allowed from this site.", "该购买不属于当前账号，或当前站点无权访问。"),
    not_found: t("This checkout or product is unavailable.", "该收银台或商品不可用。"),
    revision_conflict: t("The purchase was updated elsewhere. Refresh to view the latest state.", "购买状态已在其他位置更新，请刷新核对最新状态。"),
    quote_changed: t("This quote has changed. Review a fresh quote to continue.", "报价已变化，请重新核对报价后继续。"),
    checkout_expired: t("This quote or checkout link has expired.", "报价或支付链接已过期。"),
    unavailable: t("This payment option is currently unavailable.", "当前支付方式暂不可用。"),
    channel_unavailable: t("This payment option is currently unavailable.", "当前支付方式暂不可用。"),
    service_unavailable: t("Checkout service is temporarily unavailable. Refresh to try again.", "支付服务暂时不可用，请稍后刷新重试。"),
    registry_refresh: t("Refresh the page to load your checkout.", "请刷新页面加载当前收银台。"),
    checkout_unavailable: t("Checkout could not open right now. Refresh status to check your original order.", "收银台暂时无法打开，请刷新状态核对原订单。"),
    conflict: t("The purchase changed. Refresh status before continuing.", "购买状态已变化，请先刷新状态。"),
    invalid_request: t("Check the billing details and try again.", "请检查账单信息后重试。"),
    session_changed: t("Your account session changed. Sign in again to continue.", "当前登录态已变化，请重新登录后继续。"),
    transport: t("Could not update checkout. Refresh to verify its status.", "请求暂时未完成，请刷新核对状态。"),
    invalid_session: t("This checkout link is not valid.", "当前收银台链接无效。"),
  };
}

export function safeReturnLink(value, currentPath) {
  if (!value) return null;
  try {
    const url = new URL(value, location.origin);
    const local = url.origin === location.origin && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    if (url.username || url.password || (url.protocol !== "https:" && !local)) return null;
    if (currentPath && url.origin === location.origin && url.pathname.replace(/\/$/, "") === currentPath.replace(/\/$/, "")) {
      return null;
    }
    return url.href;
  } catch {
    return null;
  }
}

export function CheckoutPanel({
  flow,
  host,
  locale,
  t,
  loading = false,
  initError = "",
  payPreference = "auto",
  manualMock = null,
  onManualMockClear,
  onSignIn,
  signInHref,
  switchAccountHref,
  onRetryInit,
  onStartNewPurchase,
  onOrderCreated,
  onSettled,
  onTerminal,
  onAuthLost,
  onBeforePay,
  onPayComplete,
  headerSlot,
  footerSlot,
  className = "shop-panel checkout-panel",
}) {
  const [flowState, setFlowState] = useState(() => (flow ? flow.state() : null));
  const [selectedKey, setSelectedKey] = useState("");
  const [editingBilling, setEditingBilling] = useState(false);
  const [expired, setExpired] = useState(false);
  const [localError, setLocalError] = useState("");
  const autoQuotedRef = useRef("");
  const settledRef = useRef("");
  const terminalRef = useRef("");
  const authLostRef = useRef(false);

  useEffect(() => {
    if (!flow) {
      setFlowState(null);
      return;
    }
    setFlowState(flow.state());
    setLocalError("");
    setEditingBilling(false);
    autoQuotedRef.current = "";
    authLostRef.current = false;
    return flow.subscribe(next => setFlowState(next));
  }, [flow]);

  const snapshot = flowState?.snapshot ?? null;
  const restricted = Boolean(flowState?.restricted);
  const busy = loading || Boolean(flowState?.busy);
  const channels = snapshot?.channels ?? [];
  const availableChannels = channels.filter(item => item.available !== false);
  const order = snapshot?.order ?? null;
  const quote = snapshot?.quote ?? null;
  const allowed = flowState?.allowedOperations ?? [];
  const paid = snapshot?.phase === "paid" || order?.status === "paid";
  const review = snapshot?.phase === "review" || order?.verification === "review";
  const failed = snapshot?.phase === "failed" || order?.payment?.status === "failed";
  const errorCode = initError || localError || flowState?.error?.code || "";
  const messages = checkoutErrorMessages(t);

  useEffect(() => {
    if (!snapshot || order) return;
    if (quote) {
      const key = optionKey(quote);
      if (channels.some(item => optionKey(item) === key)) {
        setSelectedKey(key);
        return;
      }
    }
    if (!selectedKey || !channels.some(item => optionKey(item) === selectedKey)) {
      const first = availableChannels[0] ?? channels[0];
      setSelectedKey(first ? optionKey(first) : "");
    }
  }, [snapshot?.checkoutId, quote?.quoteId, channels.length, Boolean(order)]);

  const channel = channels.find(item => optionKey(item) === selectedKey) ?? availableChannels[0] ?? null;
  const autoQuotable = Boolean(channel && channel.available !== false && (channel.price || usesDemoBilling(channel)));
  const quoteMatchesSelection = Boolean(quote && (!channel || optionKey(quote) === selectedKey));
  const activeQuote = quoteMatchesSelection ? quote : null;
  const cycle = (order ? quote : activeQuote)?.billingInterval;
  const renewalTerms = {
    month: t("Renews monthly until canceled.", "每月自动续费，可预约在本期结束时取消。"),
    quarter: t("Renews every three months until canceled.", "每三个月自动续费，可预约在本期结束时取消。"),
    year: t("Renews yearly until canceled.", "每年自动续费，可预约在本期结束时取消。"),
  };

  useEffect(() => {
    if (errorCode === "sign_in") {
      if (!authLostRef.current) {
        authLostRef.current = true;
        onAuthLost?.();
      }
    } else {
      authLostRef.current = false;
    }
  }, [errorCode]);

  useEffect(() => {
    const checkoutEnd = Date.parse(flowState?.expiresAt || "");
    const quoteEnd = quote ? Date.parse(quote.expiresAt || "") : checkoutEnd;
    const end = Math.min(checkoutEnd, quoteEnd);
    if (!Number.isFinite(end)) {
      setExpired(Boolean(snapshot?.expired));
      return;
    }
    const isPast = end <= Date.now();
    setExpired(Boolean(snapshot?.expired) || isPast);
    if (isPast) return;
    const timer = setTimeout(() => setExpired(true), Math.max(0, end - Date.now()));
    return () => clearTimeout(timer);
  }, [flowState?.expiresAt, quote?.expiresAt, snapshot?.expired]);

  useEffect(() => {
    if (!flow || !snapshot || restricted || order || quote || busy || expired) return;
    if (!channel || !autoQuotable || !allowed.includes("quote")) return;
    const key = `${snapshot.checkoutId}:${optionKey(channel)}`;
    if (autoQuotedRef.current === key) return;
    autoQuotedRef.current = key;
    setLocalError("");
    void flow.quote({ ...quoteSelection(channel), locale }).catch(() => {});
  }, [flow, snapshot?.checkoutId, restricted, Boolean(order), Boolean(quote), busy, expired, selectedKey, autoQuotable, locale]);

  useEffect(() => {
    if (!snapshot || !paid) return;
    if (settledRef.current === snapshot.checkoutId) return;
    settledRef.current = snapshot.checkoutId;
    onManualMockClear?.();
    onSettled?.(snapshot);
  }, [snapshot?.checkoutId, paid]);

  useEffect(() => {
    if (!snapshot || !(paid || review || failed)) return;
    const token = `${snapshot.checkoutId}:${snapshot.phase}:${snapshot.order?.payment?.paymentId || ""}`;
    if (terminalRef.current === token) return;
    terminalRef.current = token;
    onManualMockClear?.();
    onTerminal?.(snapshot);
  }, [snapshot?.checkoutId, snapshot?.phase, snapshot?.order?.payment?.paymentId, paid, review, failed]);

  async function executeQuote(option, billing) {
    if (!flow || !option) return;
    setLocalError("");
    onManualMockClear?.();
    try {
      await flow.quote({ ...quoteSelection(option), locale, ...(billing ? { billing } : {}) });
      setEditingBilling(false);
    } catch {
      // Flow state holds the decoded CommerceError.
    }
  }

  async function executePay(retryOf) {
    if (!flow) return;
    setLocalError("");
    onManualMockClear?.();
    onBeforePay?.();
    try {
      await flow.pay({
        host,
        preference: payPreference,
        ...(retryOf ? { retryOf } : {}),
      });
    } catch {
      // Flow state holds the decoded CommerceError.
    } finally {
      onPayComplete?.();
    }
  }

  async function executeConfirm() {
    if (!flow || !activeQuote) return;
    setLocalError("");
    try {
      const confirmed = await flow.confirm(activeQuote.quoteId);
      onOrderCreated?.(confirmed);
      if (confirmed.order?.status === "pending" && confirmed.allowedOperations.includes("pay")) {
        await executePay();
      } else if (confirmed.order?.status === "pending" && confirmed.allowedOperations.includes("handoff")) {
        await executeHandoff();
      }
    } catch {
      // Flow state holds the decoded CommerceError.
    }
  }

  async function executeHandoff() {
    if (!flow) return;
    setLocalError("");
    try {
      await flow.handoff({ host });
    } catch {
      // Flow state holds the decoded CommerceError.
    }
  }

  function handleSameTabFallback() {
    if (!flow) return;
    setLocalError("");
    try {
      flow.continueHandoffInCurrentTab({ origin: location.origin });
    } catch (error) {
      setLocalError(error?.code || "checkout_expired");
    }
  }

  async function executeRefresh() {
    if (!flow) return;
    setLocalError("");
    onManualMockClear?.();
    try {
      if (flowState?.restricted) {
        await flow.read();
      } else if (allowed.includes("refresh")) {
        await flow.refresh();
      } else {
        await flow.read();
      }
    } catch {
      // Flow state holds the decoded CommerceError.
    }
  }

  const statusHeading = paid
    ? t("Payment confirmed", "支付已确认")
    : review
      ? t("Payment under review", "付款待核对")
      : failed
        ? t("Payment failed", "支付失败")
        : order
          ? t("Continue payment", "继续支付")
          : t("Checkout", "确认购买");

  const displayPrice = order || activeQuote;
  const stopPayment = paid || review || expired;

  return (
    <section className={className} aria-busy={busy}>
      {headerSlot !== undefined ? headerSlot : (
        <h1>
          {paid ? <CheckCircle2 aria-hidden="true" /> : <LockKeyhole aria-hidden="true" />}
          {statusHeading}
        </h1>
      )}
      {headerSlot === null && (paid || review || failed) && (
        <div className="shop-order-state" data-paid={paid}>
          {paid && <CheckCircle2 size={16} aria-hidden="true" />}
          {statusHeading}
        </div>
      )}

      {snapshot && (
        <>
          <h2>{snapshot.name || snapshot.productCode}</h2>
          {order && (
            <div className="checkout-reference">
              {t("Order", "订单号")} <bdi>{order.orderNo}</bdi>
            </div>
          )}

          {!order && channels.length > 1 && (
            <label className="checkout-option">
              {t("Payment option", "支付方式")}
              <select
                aria-label={t("Payment option", "支付方式")}
                value={selectedKey}
                disabled={busy}
                onChange={event => {
                  const nextKey = event.target.value;
                  autoQuotedRef.current = "";
                  setSelectedKey(nextKey);
                  setEditingBilling(false);
                  const nextOption = channels.find(item => optionKey(item) === nextKey);
                  if (nextOption && nextOption.available !== false && (nextOption.price || usesDemoBilling(nextOption))) {
                    void executeQuote(nextOption);
                  }
                }}
              >
                {channels.map((item, index) => {
                  const currency = item.price?.currency ?? item.checkoutPrice?.currency ?? item.displayPrice?.currency;
                  const name = item.label || t(`Option ${index + 1}`, `渠道 ${index + 1}`);
                  const suffix = item.available === false ? t("Unavailable", "不可用") : currency;
                  return (
                    <option key={optionKey(item)} value={optionKey(item)} disabled={item.available === false}>
                      {[name, suffix].filter(Boolean).join(" · ")}
                    </option>
                  );
                })}
              </select>
            </label>
          )}

          {displayPrice && (
            <dl className="shop-quote" aria-label={t("Price breakdown", "价格明细")}>
              {(order ? quote : activeQuote) && <TaxBreakdown offer={order ? quote : activeQuote} locale={locale} t={t} />}
              <div className="shop-total">
                <dt>{paid ? t("Paid", "实付金额") : t("Total", "应付金额")}</dt>
                <dd>
                  {money(displayPrice, locale)} <span>{displayPrice.currency}</span>
                </dd>
              </div>
            </dl>
          )}

          {cycle && <p className="shop-mode">{renewalTerms[cycle]}</p>}
          {!paid && !order && channel && usesDemoBilling(channel) && (
            <p className="shop-mode">{t("Sandbox quote · United States", "沙箱报价 · 美国")}</p>
          )}
          {!paid && (quote?.mode === "mock" || order?.payment?.mode === "mock") && (
            <p className="shop-mode">{t("Simulated payment", "模拟支付")}</p>
          )}
          {!order && !quote && !busy && availableChannels.length === 0 && (
            <p role="status">{t("No payment options are available for this checkout.", "当前没有可用的支付方式。")}</p>
          )}
        </>
      )}

      {restricted && flowState && (
        <div className="shop-actions">
          {allowed.includes("handoff") && !expired && (
            <Button disabled={busy} onClick={() => void executeHandoff()}>
              {t("Continue on secure checkout", "前往安全收银台继续")} <ArrowRight aria-hidden="true" />
            </Button>
          )}
        </div>
      )}

      {flowState?.handoffBlockedUrl && !paid && (
        <div className="shop-notice" role="status">
          <span>{t("Your browser blocked the new checkout window. Continue in this tab using the same link.", "浏览器拦截了新收银台窗口，可在当前页使用同一链接继续。")}</span>
          <Button type="button" onClick={handleSameTabFallback}>
            {t("Continue in this tab", "在当前页继续")}
          </Button>
        </div>
      )}

      {errorCode && (
        <p role="alert">
          {messages[errorCode] || t("Checkout could not be updated. Refresh to check its status.", "暂时无法更新，请刷新核对状态。")}
        </p>
      )}

      {busy && (
        <p className="shop-mode" role="status">
          {t("Checking payment details…", "正在核对支付信息…")}
        </p>
      )}

      {!paid && !failed && !review && flowState?.pendingVerification && !busy && (
        <p className="shop-mode" role="status">
          {t("Waiting for payment confirmation. Click Refresh status if you finished paying.", "正在等待支付确认；若已完成付款，请点击「刷新状态」。")}
        </p>
      )}

      {!paid && expired && (
        <p role="status">{t("This quote or checkout has expired.", "报价或支付链接已过期。")}</p>
      )}

      {!paid && expired && !review && onStartNewPurchase && (!order || snapshot?.phase === "payable" || failed) && (
        <div className="shop-actions">
          <Button type="button" disabled={busy} onClick={onStartNewPurchase}>
            {t("Start new purchase", "重新购买")}
          </Button>
        </div>
      )}

      {errorCode === "sign_in" && (
        onSignIn
          ? <Button type="button" onClick={onSignIn}>{t("Sign in", "登录")}</Button>
          : signInHref && <Button asChild><a href={signInHref}>{t("Sign in", "登录")}</a></Button>
      )}

      {switchAccountHref && (errorCode === "invalid_session" || errorCode === "forbidden" || errorCode === "not_found") && (
        <Button asChild><a href={switchAccountHref}>{t("Switch account", "切换账号")}</a></Button>
      )}

      {!flow && errorCode && onRetryInit && !["sign_in", "forbidden", "invalid_session"].includes(errorCode) && (
        <Button type="button" disabled={busy} onClick={onRetryInit}>{errorCode === "registry_refresh" ? t("Refresh page", "刷新页面") : t("Try again", "重试")}</Button>
      )}

      {snapshot && !order && activeQuote && !editingBilling && !expired && errorCode !== "quote_changed" && errorCode !== "revision_conflict" && allowed.includes("confirm") && (
        <div className="shop-actions">
          <Button type="button" disabled={busy} onClick={() => void executeConfirm()}>
            {t("Confirm purchase", "确认购买")} <ArrowRight aria-hidden="true" />
          </Button>
          {allowed.includes("quote") && channel && (
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => {
                if (autoQuotable) void executeQuote(channel);
                else setEditingBilling(true);
              }}
            >
              {t("Update quote", "重新获取报价")}
            </Button>
          )}
        </div>
      )}

      {snapshot && !order && channel && channel.available !== false && allowed.includes("quote") && (!activeQuote || editingBilling || expired || errorCode === "quote_changed") && !busy && (
        <form
          className="shop-form"
          onSubmit={event => {
            event.preventDefault();
            const data = new FormData(event.currentTarget);
            const billing = autoQuotable
              ? undefined
              : {
                  email: String(data.get("email") || ""),
                  countryCode: String(data.get("country") || "").toUpperCase(),
                  ...(data.get("postal") ? { postalCode: String(data.get("postal")) } : {}),
                };
            void executeQuote(channel, billing);
          }}
        >
          {!autoQuotable && <BillingFields t={t} />}
          <Button type="submit">{activeQuote ? t("Update quote", "重新获取报价") : t("Review quote", "查看报价")}</Button>
        </form>
      )}

      {snapshot && !order && (errorCode === "revision_conflict" || (!channel && errorCode === "quote_changed")) && (
        <div className="shop-actions">
          <Button type="button" disabled={busy} onClick={() => void executeRefresh()}>
            {t("Refresh status", "刷新状态")}
          </Button>
        </div>
      )}

      {snapshot && !order && !expired && !allowed.includes("quote") && !allowed.includes("confirm") && allowed.includes("handoff") && (
        <div className="shop-actions">
          <Button type="button" disabled={busy} onClick={() => void executeHandoff()}>
            {t("Continue on secure checkout", "前往安全收银台继续")} <ArrowRight aria-hidden="true" />
          </Button>
          {allowed.includes("refresh") && (
            <Button type="button" variant="outline" disabled={busy} onClick={() => void executeRefresh()}>
              <RefreshCw size={15} aria-hidden="true" /> {t("Refresh status", "刷新状态")}
            </Button>
          )}
        </div>
      )}

      {snapshot && order && !paid && (
        <div className="shop-actions">
          {manualMock && !stopPayment ? (
            <>
              <Button
                type="button"
                disabled={busy}
                onClick={() => void manualMock.complete().then(next => {
                  onManualMockClear?.();
                }).catch(() => {})}
              >
                {t("Simulate payment", "确认模拟支付")}
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => void manualMock.cancel().then(() => {
                  onManualMockClear?.();
                }).catch(() => {})}
              >
                {t("Cancel payment", "取消支付")}
              </Button>
            </>
          ) : !stopPayment && (allowed.includes("pay") || allowed.includes("retry")) ? (
            <Button
              type="button"
              data-checkout-trigger=""
              disabled={busy}
              onClick={() => void executePay(failed ? order.payment?.paymentId : undefined)}
            >
              {failed ? t("Retry payment", "重试支付") : t("Continue payment", "继续支付")}
            </Button>
          ) : !stopPayment && allowed.includes("handoff") ? (
            <Button type="button" disabled={busy} onClick={() => void executeHandoff()}>
              {t("Continue on secure checkout", "前往安全收银台继续")} <ArrowRight aria-hidden="true" />
            </Button>
          ) : null}

          {!manualMock && !stopPayment && allowed.includes("cancel") && order.payment?.paymentId && (
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => void flow?.cancel(order.payment.paymentId).catch(() => {})}
            >
              {t("Cancel payment", "取消支付")}
            </Button>
          )}

          <Button type="button" disabled={busy} variant="outline" onClick={() => void executeRefresh()}>
            <RefreshCw size={15} aria-hidden="true" /> {t("Refresh status", "刷新状态")}
          </Button>
        </div>
      )}

      {footerSlot}
    </section>
  );
}

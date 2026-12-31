import React, { useEffect, useRef, useState } from "react";
import { Button } from "@mosaic-admin/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@mosaic-admin/ui/dialog-view";
import { Input } from "@mosaic-admin/ui/input";
import {
  AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogTitle,
} from "@mosaic-admin/ui/alert-dialog";
import { Badge } from "@mosaic-admin/ui/badge";
import { TableCell, TableRow } from "@mosaic-admin/ui/table";
import { DatePicker } from "./date-picker";
import { loadOrderWorkspace } from "./order-workspace-data";
import { Choice, Failure, Field, heading, LoadingRows, panel, Records } from "./workspace-ui";

const envs = { mock: ["模拟", "Mock"], sandbox: ["沙箱", "Sandbox"], live: ["正式", "Live"] };
const states = {
  pending: ["待处理", "Pending"], paid: ["已支付", "Paid"], failed: ["失败", "Failed"],
  succeeded: ["成功", "Succeeded"], confirmed: ["已核实", "Verified"], review: ["待核对", "Needs review"],
  requested: ["已申请", "Requested"], unknown: ["待核对", "Unconfirmed"], pending_approval: ["待审批", "Pending approval"],
  approved: ["已批准", "Approved"], rejected: ["已拒绝", "Rejected"], active: ["进行中", "Active"],
  past_due: ["扣款逾期", "Past due"], canceled: ["已取消", "Canceled"], delivered: ["已交付", "Delivered"],
  fulfilled: ["已履约", "Fulfilled"], running: ["处理中", "Running"],
  one_time: ["一次性", "One time"], subscription_initial: ["订阅首购", "Subscription purchase"],
  subscription_renewal: ["订阅续费", "Renewal"],
};
const reserved = new Set(["requested", "unknown", "pending_approval", "approved"]);
const encode = encodeURIComponent;
function Facts({ entries }) {
  return <dl className="grid gap-x-5 gap-y-3 text-sm sm:grid-cols-2 lg:grid-cols-3">
    {entries.map(([label, value]) => <div key={label} className="min-w-0 break-all">
      <dt className="text-muted-foreground">{label}</dt><dd>{value ?? "—"}</dd>
    </div>)}
  </dl>;
}

export function OrderFulfillment({ order, t, children }) {
  const scope = order.product?.fulfillmentServiceKey;
  const status = order.fulfillment?.status;
  return <section className={panel}>
    <h2 className={heading}>{t("履约", "Fulfillment")}</h2>
    <Facts entries={[[t("处理方", "Delivery handler"), scope || t("内置样例", "Built-in sample")],
      [t("状态", "Status"), scope && order.deliveryPosition ? t("已进入业务交接", "Available to business service") : states[status] ? t(...states[status]) : status],
      [t("交接位置", "Handoff position"), order.deliveryPosition], [t("凭据", "Receipt"), scope ? null : order.fulfillment?.receipt]]} />
    {children}
  </section>;
}

const filterKeys = ["orderNo", "from", "through", "currency", "connectionId", "mode", "status"];

const recoveryFindings = {
  confirmed: ["已核实成功", "Confirmed"],
  failed: ["已核实失败或拒绝", "Verified failure or rejection"],
  pending: ["已关联，仍待完成", "Linked, still pending"],
  no_match: ["本次查无匹配，继续待核", "No match found. Review stays open"],
  incomplete: ["本次查询范围不完整", "Lookup coverage incomplete"],
  conflict: ["证据冲突", "Evidence conflicts"],
  unavailable: ["暂时无法查证", "Lookup unavailable"],
};

function PendingRecovery({ api, can, i18n, money, selectOrder }) {
  const { t, displayTime } = i18n;
  const [filter, setFilter] = useState("kind=payment");
  const [number, setNumber] = useState(1);
  const [result, setResult] = useState(null);
  const [error, setError] = useState("");
  const [checking, setChecking] = useState(false);
  const [notice, setNotice] = useState("");
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    let active = true;
    setResult(null);
    setError("");
    api("recovery?" + filter + "&page=" + number).then(data => {
      if (active) setResult(data);
    }, failure => { if (active) setError(failure.message); });
    return () => { active = false; };
  }, [api, filter, number, refresh]);

  async function check(row) {
    if (checking) return;
    setChecking(true);
    setError("");
    setNotice("");
    try {
      const resource = row.kind === "refund" ? "refunds" : "payments";
      const { finding } = await api(`orders/${encode(row.orderNo)}/${resource}/${encode(row.id)}/check`, "POST");
      setNotice(t(...recoveryFindings[finding]));
      setRefresh(value => value + 1);
    } catch (failure) {
      setError(failure.message);
    } finally {
      setChecking(false);
    }
  }

  return <section className={panel}>
    <h2 className={heading}>{t("待核交易", "Payments and refunds to check")}</h2>
    <form className="flex flex-wrap items-end gap-3" onSubmit={event => {
      event.preventDefault();
      const filters = new URLSearchParams([...new FormData(event.currentTarget)].filter(([, value]) => value && value !== "all"));
      setNumber(1);
      setFilter(filters.toString());
      setRefresh(value => value + 1);
    }}>
      <Field label={t("类型", "Kind")}><Choice name="kind" defaultValue="payment" options={[
        { value: "payment", label: t("付款", "Payment") }, { value: "refund", label: t("退款", "Refund") },
      ]} /></Field>
      <Field label={t("环境", "Environment")}><Choice name="mode" defaultValue="all" options={[
        { value: "all", label: t("全部", "All") },
        ...Object.entries(envs).map(([value, label]) => ({ value, label: t(...label) })),
      ]} /></Field>
      <Field label={t("连接 ID", "Connection ID")}><Input name="connectionId" maxLength={80} /></Field>
      <Field label={t("最少等待分钟", "Minimum wait in minutes")}>
        <Input name="minAgeMinutes" type="number" min={0} max={5256000} />
      </Field>
      <Button type="submit" disabled={checking}>{t("查询", "Search")}</Button>
    </form>
    <Failure error={error} retry={() => setRefresh(value => value + 1)} t={t} />
    {notice && <p role="status">{notice}</p>}
    {!result && !error && <LoadingRows label={t("正在读取待核交易", "Loading records")} />}
    {result && (result.items.length > 0 ? <Records title={t("待核清单", "Records awaiting review")}
      labels={[t("订单与记录", "Order and record"), t("等待起点", "Waiting since"), t("金额与连接", "Amount and connection"),
        t("最近补查", "Last check"), t("操作", "Action")]}>
      {result.items.map(row => <TableRow key={row.id}>
        <TableCell>
          <Button variant="link" onClick={() => selectOrder(row.orderNo)}>{row.orderNo}</Button>
          <div className="break-all">{row.id} · {t(...states[row.verification === "review" ? "review" : row.status])}</div>
        </TableCell>
        <TableCell>{row.startedAt ? displayTime(row.startedAt) : t("历史记录未保存起点", "Start time unavailable")}
          {row.startSource && <div>{row.startSource === "creation" ? t("创建认领", "Creation claim") : t("原申请记录", "Request record")}</div>}
        </TableCell>
        <TableCell>{money(row)} · {row.connectionId} · {t(...envs[row.mode])}</TableCell>
        <TableCell>{row.lastCheckedAt ? displayTime(row.lastCheckedAt) : "—"}
          {recoveryFindings[row.lastFinding] && <div>{t(...recoveryFindings[row.lastFinding])}</div>}
        </TableCell>
        <TableCell>{row.checkable && can(row.kind === "refund" ? "refund:write" : "order:write") &&
          <Button variant="outline" disabled={checking} onClick={() => check(row)}>{t("仅补查原记录", "Check original record")}</Button>}
        </TableCell>
      </TableRow>)}
    </Records> : <p>{t("没有符合条件的待核交易", "No matching records")}</p>)}
    {result && (number > 1 || result.hasNext) && <nav className="mt-3 flex gap-2" aria-label={t("待核清单分页", "Recovery pagination")}>
      <Button variant="outline" disabled={checking || number === 1} onClick={() => setNumber(value => value - 1)}>{t("上一页", "Previous")}</Button>
      <Button variant="outline" disabled={checking || !result.hasNext} onClick={() => setNumber(value => value + 1)}>{t("下一页", "Next")}</Button>
    </nav>}
  </section>;
}

export function Orders({ api, can, i18n, orderNo, selectOrder, money, initialList, initialDetail, route, overlayRoot }) {
  const { t, displayTime } = i18n;
  const [localFilters, setLocalFilters] = useState({});
  const [localPage, setLocalPage] = useState({ cursor: null, trail: [] });
  const filters = route ? Object.fromEntries(filterKeys.map(key => [key, route.params.get(key) ?? ""])) : localFilters;
  const cursor = route ? route.params.get("cursor") : localPage.cursor;
  const trail = route ? route.state?.orderCursorTrail ?? [] : localPage.trail;
  const filterQuery = new URLSearchParams(Object.entries(filters).filter(([, value]) => value));
  const filterKey = filterQuery.toString();
  if (cursor) filterQuery.set("cursor", cursor);
  const query = filterQuery.toString();
  const [page, setPage] = useState(() => ({ query: "", data: initialList ?? null }));
  const result = page.query === query ? page.data : null;
  const [error, setError] = useState("");
  const [refresh, reload] = useState(0);
  const [missingOrder, setMissingOrder] = useState(false);
  const opener = useRef(null);
  const [changedOrder, setChangedOrder] = useState(null);
  const [showRecovery, setShowRecovery] = useState(false);
  const revalidateOrder = useRef(null);

  function changePage(nextCursor, nextTrail) {
    if (route) route.updateSearch({ cursor: nextCursor }, { state: { orderCursorTrail: nextTrail } });
    else setLocalPage({ cursor: nextCursor, trail: nextTrail });
  }

  useEffect(() => {
    if (orderNo || !changedOrder) return;
    revalidateOrder.current = changedOrder;
    setChangedOrder(null);
    reload(value => value + 1);
  }, [orderNo, changedOrder]);

  useEffect(() => {
    let active = true;
    setError("");
    setMissingOrder(false);
    api("orders?" + query).then(data => {
      if (!active) return;
      setPage({ query, data });
      if (revalidateOrder.current) {
        const previous = revalidateOrder.current;
        setMissingOrder(previous.wasVisible && previous.query === query && !data.items.some(item => item.orderNo === previous.orderNo));
        revalidateOrder.current = null;
      }
    }, error => { if (active) setError(error.message); });
    return () => { active = false; };
  }, [api, query, refresh]);

  const detail = orderNo && <OrderDetail key={orderNo} {...{ api, can, i18n, orderNo, selectOrder, money, overlayRoot }}
    drawer={Boolean(route)} opener={opener.current}
    onChanged={() => setChangedOrder({ query, orderNo, wasVisible: result?.items.some(item => item.orderNo === orderNo) })}
    initialDetail={initialDetail?.order.orderNo === orderNo ? initialDetail : undefined} />;
  return <>
    <div className={orderNo && !route ? "hidden" : "app grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4"}>
      <div><Button variant="outline" aria-expanded={showRecovery} onClick={() => setShowRecovery(value => !value)}>
        {showRecovery ? t("收起待核交易", "Hide recovery list") : t("查看待核交易", "View recovery list")}
      </Button></div>
      {showRecovery && <PendingRecovery {...{ api, can, i18n, money, selectOrder }} />}
      <form key={filterKey} className="flex flex-wrap items-end gap-3" onSubmit={event => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        const next = Object.fromEntries(filterKeys.map(key => {
          const value = String(data.get(key) ?? "").trim();
          return [key, ["mode", "status"].includes(key) && value === "all" ? "" : value];
        }));
        if (!cursor && filterKeys.every(key => next[key] === (filters[key] ?? ""))) {
          reload(value => value + 1);
          return;
        }
        if (route) route.updateSearch({ ...next, cursor: null });
        else {
          setLocalFilters(next);
          setLocalPage({ cursor: null, trail: [] });
        }
      }}>
        <Field label={t("订单号", "Order number")}>
          <Input name="orderNo" defaultValue={filters.orderNo} placeholder={t("按订单号查单", "Find by order number")} />
        </Field>
        <Field label={t("开始日期（UTC）", "From (UTC)")}><DatePicker name="from" defaultValue={filters.from} t={t} /></Field>
        <Field label={t("结束日期（UTC）", "Through (UTC)")}><DatePicker name="through" defaultValue={filters.through} t={t} /></Field>
        <Field label={t("币种", "Currency")}><Input name="currency" defaultValue={filters.currency} pattern="[A-Z]{3}" maxLength={3} /></Field>
        <Field label={t("连接 ID", "Connection ID")}><Input name="connectionId" defaultValue={filters.connectionId} /></Field>
        <Field label={t("环境", "Environment")}>
          <Choice name="mode" defaultValue={filters.mode || "all"} options={[
            { value: "all", label: t("全部", "All") },
            ...Object.entries(envs).map(([value, label]) => ({ value, label: t(...label) })),
          ]} />
        </Field>
        <Field label={t("订单状态", "Order status")}>
          <Choice name="status" defaultValue={filters.status || "all"} options={[
            { value: "all", label: t("全部", "All") },
            { value: "pending", label: t("待付款", "Awaiting payment") },
            { value: "paid", label: t("已支付", "Paid") },
          ]} />
        </Field>
        <Button type="submit">{t("查询", "Search")}</Button>
      </form>
      <Failure error={error} retry={() => reload(n => n + 1)} t={t} />
      {missingOrder && <p role="status" className="text-sm text-muted-foreground">{t("订单已更新，已不在当前列表中。", "The updated order is no longer in this list.")}</p>}
      {!result && !error && <LoadingRows label={t("正在读取订单", "Loading orders")} />}
      {result?.totals?.length > 0 && <div className="actions text-sm" aria-label={t("筛选结果按币种汇总", "Totals by currency")}>
        {result.totals.map(item => <span key={item.currency}>
          {item.currency} · {item.amountMinor} {t("最小单位", "minor units")} · {item.count} {t("笔", "orders")}
        </span>)}
      </div>}
      {result && (result.items.length ? <section className={panel}>
        <Records title={t("订单列表", "Order list")} labels={[t("订单号", "Order number"), t("商品", "Product"), t("状态", "Status"),
          t("金额", "Amount"), t("连接与环境", "Connection and environment"), t("创建时间", "Created")]}>
          {result.items.map(item => <TableRow key={item.orderNo}>
            <TableCell><Button variant="link" onClick={event => { opener.current = event.currentTarget; selectOrder(item.orderNo); }}>{item.orderNo}</Button></TableCell>
            <TableCell>{item.product.name}</TableCell><TableCell><Badge variant="outline">{item.status === "pending" ? t("待付款", "Awaiting payment") : t(...states[item.status])}</Badge></TableCell>
            <TableCell>{money(item)}</TableCell><TableCell>{item.connectionId} · {t(...envs[item.mode])}</TableCell>
            <TableCell>{displayTime(item.createdAt)}</TableCell>
          </TableRow>)}
        </Records>
        <nav className="mt-3 flex gap-2" aria-label={t("订单分页", "Order pagination")}>
          <Button variant="outline" disabled={!cursor} onClick={() => changePage(trail.at(-1), trail.slice(0, -1))}>{cursor && !trail.length ? t("首页", "First page") : t("上一页", "Previous")}</Button>
          <Button variant="outline" disabled={!result.nextCursor} onClick={() => changePage(result.nextCursor, [...trail, cursor])}>{t("下一页", "Next")}</Button>
        </nav>
      </section> : <p>{t("没有符合条件的订单", "No matching orders")}</p>)}
    </div>
    {detail}
  </>;
}

function Confirm({ title, description, amount, money, confirmLabel, confirm, close, busy, error, t }) {
  const previousFocus = useRef(document.activeElement);
  const example = amount && { ...amount, amountMinor: Math.min(200, amount.amountMinor) };
  return <AlertDialog open onOpenChange={open => { if (!open && !busy) close(); }}>
    <AlertDialogContent onCloseAutoFocus={event => {
      event.preventDefault();
      previousFocus.current?.focus();
    }}>
      <AlertDialogTitle>{title}</AlertDialogTitle>
      <AlertDialogDescription className="break-all">{description}</AlertDialogDescription>
      <Failure error={error} t={t} />
      <form className="grid gap-4" onSubmit={event => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        confirm({ reason: String(form.get("reason") ?? "").trim(), amountMinor: Number(form.get("amountMinor")) });
      }}>
        {amount && <Field label={`${t("退款金额", "Refund amount")} (${amount.currency} · ${t("最小货币单位", "minor units")})`}
          help={t(`例如，输入 ${example.amountMinor} 表示退款 ${money(example)}。`,
            `For example, enter ${example.amountMinor} to refund ${money(example)}.`)}>
          <Input type="number" name="amountMinor" min={1} max={amount.amountMinor} step={1} required />
        </Field>}
        <Field label={amount ? t("退款原因", "Refund reason") : t("取消原因", "Cancellation reason")}>
          <Input name="reason" required maxLength={160} pattern={".*\\S.*"} />
        </Field>
        <AlertDialogFooter>
          <AlertDialogCancel type="button" disabled={busy}>{t("返回", "Back")}</AlertDialogCancel>
          <Button disabled={busy} type="submit">{confirmLabel}</Button>
        </AlertDialogFooter>
      </form>
    </AlertDialogContent>
  </AlertDialog>;
}

function OrderDetail({ api, can, i18n, orderNo, selectOrder, money, initialDetail, drawer, opener, overlayRoot, onChanged }) {
  const { t, displayTime } = i18n;
  const path = "orders/" + encode(orderNo);
  const [result, setResult] = useState(initialDetail ?? null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [modal, setModal] = useState(null);
  const refundRequest = useRef(null);
  const active = useRef(false);
  const state = value => value && states[value] ? t(...states[value]) : value;
  const read = async () => (await loadOrderWorkspace(api, orderNo)).initialDetail;
  useEffect(() => {
    let latest = true;
    active.current = true;
    read().then(data => { if (latest) { setResult(data); setError(""); } }, error => { if (latest) setError(error.message); });
    return () => { latest = false; active.current = false; };
  }, [api, path]);
  const act = async (action, closeModal = false, changesOrder = true) => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const feedback = await action();
      if (changesOrder) onChanged?.();
      if (!active.current) return;
      if (feedback) setNotice(feedback);
      if (closeModal) setModal(null);
      const data = await read();
      if (active.current) setResult(data);
    } catch (error) { if (active.current) setError(error.message); }
    finally { if (active.current) setBusy(false); }
  };
  const { order, events, subscription } = result ?? {};
  const subscriptionPath = subscription && "subscriptions/" + encode(subscription.subscriptionId);
  const remaining = order?.payment?.amountMinor - order?.refunds.reduce((sum, refund) => sum + (reserved.has(refund.status) ? refund.amountMinor : 0), 0);
  const scope = order?.product?.fulfillmentServiceKey;
  const pendingRefunds = order?.refunds.filter(refund => ["requested", "unknown", "pending_approval"].includes(refund.status)) ?? [];
  const quote = order?.quote;
  const Title = drawer ? DialogTitle : "h1";
  const content = <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
    <div className="page-header">
      <Button variant="outline" disabled={busy} onClick={() => selectOrder(null)}>{t("返回订单", "Back to orders")}</Button>
      <Title className="min-w-0 break-all text-lg font-semibold">{orderNo}</Title>
      <Button variant="outline" onClick={() => act(async () => {}, false, false)} disabled={busy}>{t("刷新", "Refresh")}</Button>
    </div>
    {!modal && <Failure error={error} retry={() => act(async () => {}, false, false)} t={t} />}
    {notice && <p role="status">{notice}</p>}
    {!order && !error && <LoadingRows label={t("正在读取原单", "Loading order")} />}
    {order && <>
      <section className={panel}>
        <h2 className={heading}>{t("原单与报价", "Original order and quote")}</h2>
        <Facts entries={[[t("商品", "Product"), order.product.name], [t("用途", "Kind"), state(order.kind)],
          [t("金额", "Amount"), money(order)], [t("订单状态", "Order status"), state(order.status)],
          [t("付款核验", "Payment verification"), state(order.verification)], [t("实收时间", "Captured at"), displayTime(order.paidAt)],
          [t("原连接", "Original connection"), order.connectionId], [t("环境", "Environment"), t(...envs[order.mode])],
          [t("报价", "Quote"), quote?.quoteId], [t("绑定版本", "Binding version"), quote?.bindingVersion],
          [t("报价来源", "Price source"), quote?.pricing?.source ?? quote?.source],
          [t("账期", "Billing period"), order.period && `${displayTime(order.period.startsAt)} – ${displayTime(order.period.endsAt)}`]]} />
      </section>
      <section className={panel}>
        <h2 className={heading}>{t("付款记录", "Payment attempts")}</h2>
        {order.payments.length ? <Records title={t("付款记录", "Payment attempts")} labels={[t("付款号", "Payment ID"), t("状态", "Status"),
          t("金额", "Amount"), t("供应商交易", "Provider transaction"), t("供应商尝试", "Provider attempt")]}>
          {order.payments.map(payment => <TableRow key={payment.paymentId}>
            <TableCell>{payment.paymentId}</TableCell><TableCell>{state(payment.status)}</TableCell>
            <TableCell>{money(payment)}</TableCell><TableCell>{payment.externalRef || "—"}</TableCell>
            <TableCell>{payment.externalAttemptId || "—"}</TableCell>
          </TableRow>)}
        </Records> : <p>{t("未发起付款", "No payments yet")}</p>}
        {order.receiptEvidence && <p className="mt-2 text-sm">{t("供应商实收证据", "Provider receipt evidence")} · {order.receiptEvidence.providerStatus} · {money(order.receiptEvidence)}</p>}
        {can("order:write") && order.payment && order.kind !== "subscription_renewal" &&
          <Button disabled={busy} variant="outline" onClick={() => act(() => api(path + "/sync", "POST", {}).then(() => t("已完成付款核对", "Payment check finished")))}>{t("核对付款", "Check payment")}</Button>}
      </section>
      <OrderFulfillment order={order} t={t}>
        {!scope && can("order:write") && ["failed", "pending"].includes(order.fulfillment?.status) &&
          <Button variant="outline" disabled={busy} onClick={() => act(() => api(path + "/fulfillment/retry", "POST").then(() => ""))}>{t("重试履约", "Retry fulfillment")}</Button>}
      </OrderFulfillment>
      <section className={panel}>
        <h2 className={heading}>{t("退款", "Refunds")}</h2>
        {order.payment?.status === "succeeded" && <p className="mb-3 text-sm">{t("可退余额", "Refundable balance")} {money({ ...order.payment, amountMinor: remaining })}</p>}
        {order.refunds.length > 0 && <Records title={t("退款记录", "Refund records")} labels={[t("退款号", "Refund ID"), t("金额", "Amount"),
          t("状态", "Status"), t("供应商引用", "Provider reference"), t("操作", "Actions")]}>
          {order.refunds.map(refund => <TableRow key={refund.refundId}>
            <TableCell>{refund.refundId}</TableCell><TableCell>{money(refund)}</TableCell><TableCell>{state(refund.status)}</TableCell>
            <TableCell>{refund.externalRefundId || "—"}</TableCell>
            <TableCell>{can("refund:write") && ["requested", "unknown"].includes(refund.status) &&
              <Button variant="outline" disabled={busy} onClick={() => act(() => api(path + "/refunds/" + encode(refund.refundId) + "/recover", "POST").then(() => ""))}>
                {t("恢复原申请", "Recover original refund")}
              </Button>}</TableCell>
          </TableRow>)}
        </Records>}
        <div className="mt-2 flex gap-2">
          {can("refund:write") && order.payment?.status === "succeeded" && remaining > 0 &&
            (order.mode === "mock" || order.payment.providerCode === "paddle") &&
            <Button disabled={busy} onClick={() => setModal("refund")}>{order.mode === "live" ?
              t("申请正式退款", "Request Live refund") : order.mode === "mock" ?
                t("发起模拟退款", "Request Mock refund") : t("发起沙箱退款", "Request sandbox refund")}</Button>}
          {can("order:write") && pendingRefunds.length > 0 && <Button variant="outline" disabled={busy}
            onClick={() => act(() => api(path + "/refunds/sync", "POST", {}).then(() => ""))}>{t("核对退款", "Check refunds")}</Button>}
        </div>
      </section>
      {subscription && <section className={panel} aria-label={t("订阅详情", "Subscription details")}>
        <h2 className={heading}>{t("订阅", "Subscription")} · {subscription.subscriptionId}</h2>
        <Facts entries={[[t("状态", "Status"), subscription.cancelEffectiveAt && subscription.status !== "canceled" ?
          t("期末取消已安排", "Cancellation scheduled") : state(subscription.status)],
        ...(subscription.cancellationPending ? [[t("取消申请", "Cancellation request"),
          t("期末取消待核对", "Cancellation awaiting verification")]] : []),
        [t("下次扣款时间", "Next charge"), displayTime(subscription.nextChargeAt)], [t("已付有效期", "Paid through"), displayTime(subscription.paidThrough)],
        [t("取消生效时间", "Cancellation effective"), displayTime(subscription.cancelEffectiveAt)]]} />
        <Records title={t("订阅账期", "Billing periods")} labels={[t("账期", "Period"), t("供应商交易", "Provider transaction"), t("确认付款时间", "Paid at"), t("订单号", "Order number")]}>
          {subscription.periods.map(period => <TableRow key={period.periodId}>
            <TableCell>{displayTime(period.startsAt)} – {displayTime(period.endsAt)}</TableCell>
            <TableCell>{period.externalTransactionId}</TableCell><TableCell>{displayTime(period.paidAt)}</TableCell>
            <TableCell><Button variant="link" onClick={() => selectOrder(period.orderNo)}>{period.orderNo}</Button></TableCell>
          </TableRow>)}
        </Records>
        <div className="mt-2 flex gap-2">
          {can("order:write") && <Button variant="outline" disabled={busy}
            onClick={() => act(() => api(subscriptionPath + "/sync", "POST", {}).then(() => ""))}>{t("同步供应商状态", "Sync provider status")}</Button>}
          {can("subscription:cancel") && subscription.status !== "canceled" && !subscription.cancelEffectiveAt &&
            <Button disabled={busy} onClick={() => setModal("cancel")}>{subscription.cancellationPending ?
              t("重试期末取消", "Retry cancellation") : t("申请期末取消", "Schedule cancellation")}</Button>}
        </div>
      </section>}
      <section className={panel}>
        <h2 className={heading}>{t("审计时间线", "Audit timeline")}</h2>
        <Records title={t("审计时间线", "Audit timeline")} labels={[t("时间", "Time"), t("事件", "Event"), t("操作者", "Actor"), t("结果与关联编号", "Outcome and reference")]}>
          {events.map(event => <TableRow key={event.id}><TableCell>{displayTime(event.createdAt)}</TableCell>
            <TableCell>{event.type}</TableCell><TableCell>{event.actorId || "—"}</TableCell>
            <TableCell>{recoveryFindings[event.reason] ? t(...recoveryFindings[event.reason]) : event.reason}
              {(event.refundId || event.paymentId) && <div className="break-all">{event.refundId || event.paymentId}</div>}
              {!event.reason && !event.refundId && !event.paymentId && "—"}
            </TableCell></TableRow>)}
        </Records>
      </section>
    </>}
    {modal && <Confirm {...{ error, busy, t, money }} close={() => { setModal(null); setError(""); }}
      title={modal === "refund" ? (order.mode === "mock" ? t("发起模拟退款", "Request Mock refund") :
        order.mode === "live" ? t("申请正式退款", "Request Live refund") :
          t("发起沙箱退款", "Request sandbox refund")) : t("申请期末取消", "Schedule cancellation")}
      confirmLabel={modal === "refund" ? (order.mode === "mock" ? t("确认模拟退款", "Confirm Mock refund") :
        order.mode === "live" ? t("确认退回实收款项", "Confirm refund of collected funds") :
          t("确认沙箱退款", "Confirm sandbox refund")) : t("确认期末取消", "Confirm cancellation")}
      amount={modal === "refund" ? { amountMinor: remaining, currency: order.payment.currency } : null}
      description={modal === "refund" ? orderNo :
        `${subscription.subscriptionId} · ${subscription.connectionId} · ${t("已付有效期", "Paid through")} ${displayTime(subscription.paidThrough)}`}
      confirm={({ amountMinor, reason }) => act(async () => {
        if (modal === "cancel") {
          await api(subscriptionPath + "/cancel", "POST", { reason });
          return "";
        }
        if (refundRequest.current?.reason !== reason || refundRequest.current?.amountMinor !== amountMinor) {
          refundRequest.current = { reason, amountMinor, requestId: crypto.randomUUID() };
        }
        await api(path + "/refunds", "POST", refundRequest.current);
        refundRequest.current = null;
        return "";
      }, true)} />}
  </div>;
  if (!drawer) return <div className="app">{content}</div>;
  return <Dialog open onOpenChange={open => { if (!open && !busy) selectOrder(null); }}>
    <DialogContent container={overlayRoot} closeLabel={t("关闭订单详情", "Close order details")} closeDisabled={busy}
      className="pointer-events-auto inset-y-0 right-0 left-auto h-dvh w-full max-w-4xl translate-x-0 translate-y-0 content-start overflow-y-auto overscroll-contain rounded-none p-4 pt-12 sm:p-6 sm:pt-12"
      aria-describedby={undefined}
      onCloseAutoFocus={event => {
        if (!opener?.isConnected) return;
        event.preventDefault();
        opener.focus({ preventScroll: true });
      }}>
      {content}
    </DialogContent>
  </Dialog>;
}

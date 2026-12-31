import React, { useEffect, useId, useState } from "react";
import { Button } from "@mosaic-admin/ui/button";
import { Input } from "@mosaic-admin/ui/input";
import { Badge } from "@mosaic-admin/ui/badge";
import { Checkbox } from "@mosaic-admin/ui/checkbox";
import { Label } from "@mosaic-admin/ui/label";
import { TableCell, TableRow } from "@mosaic-admin/ui/table";
import { billingIntervalLabels, Choice, Failure, Field, heading, LoadingRows, panel, Records } from "./workspace-ui";

const modes = { mock: ["模拟", "Mock"], sandbox: ["沙箱", "Sandbox"], live: ["正式", "Live"] };
const sources = { mosaic: ["Mosaic 定价", "Mosaic pricing"], provider: ["供应商定价", "Provider pricing"] };
const statusLabels = { active: ["在售", "Active"], archived: ["已归档", "Archived"] };
const encode = encodeURIComponent;

function useAction() {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const run = async action => {
    setBusy(true);
    setError("");
    try { await action(); }
    catch (error) { setError(error.message); }
    finally { setBusy(false); }
  };
  return { run, busy, error };
}

function ConnectionForm({ data, busy, create, close, t }) {
  const [providerCode, setProviderCode] = useState("");
  const candidate = data.federated?.find(item => item.capabilityId === providerCode);
  const provider = data.capabilities.find(item => item.providerCode === providerCode);
  const providerOptions = [
    ...data.capabilities.filter(item => !data.federated?.some(candidate => candidate.serviceKey === item.providerCode))
      .map(({ providerCode }) => ({ value: providerCode, label: providerCode })),
    ...(data.federated ?? []).map(item => ({ value: item.capabilityId, label: `${item.capabilityId} · ${item.version}` })),
  ];
  const environments = candidate ? Object.keys(modes) : provider?.modes ?? [];
  const [mode, setMode] = useState("");
  return <form className={panel + " grid max-w-2xl gap-3"} onSubmit={event => {
    event.preventDefault();
    const { scope, ...fields } = Object.fromEntries(new FormData(event.currentTarget));
    create({ ...fields, providerCode, mode, salesEnabled: false, ...(candidate ? {
      providerCode: candidate.serviceKey, capability: { serviceKey: candidate.serviceKey, scope,
        capabilityId: candidate.capabilityId, contractMajor: candidate.contractMajor },
    } : {}) });
  }}>
    <Field label={t("供应商", "Provider")}>
      <Choice options={providerOptions} value={providerCode} placeholder={t("选择供应商", "Choose provider")}
        onValueChange={value => {
          const builtIn = data.capabilities.find(item => item.providerCode === value);
          setProviderCode(value);
          setMode(builtIn?.modes[0] ?? "");
        }} />
    </Field>
    <Field label={t("环境", "Environment")}>
      <Choice disabled={!providerCode} value={mode} onValueChange={setMode} placeholder={t("选择环境", "Choose environment")}
        options={environments.map(value => ({ value, label: t(...modes[value]) }))} />
    </Field>
    <Field label={t("连接 ID", "Connection ID")}><Input name="connectionId" required /></Field>
    <Field label={t("连接名称", "Connection name")}><Input name="accountLabel" required /></Field>
    {candidate && <>
      <Field label={t("已批准的 Gateway scope", "Approved Gateway scope")}><Input name="scope" required /></Field>
      <Field label={t("供应商商户 ID", "Provider merchant ID")}><Input name="accountId" required /></Field>
    </>}
    {!candidate && provider?.catalog && <Field label={t("结账 HTTPS Origin", "Checkout HTTPS origin")}>
      <Input type="url" name="checkoutOrigin" required />
    </Field>}
    <div className="actions">
      <Button type="submit" disabled={busy || !providerCode || !mode}>{t("保存连接", "Save connection")}</Button>
      <Button type="button" variant="outline" onClick={close}>{t("取消", "Cancel")}</Button>
    </div>
  </form>;
}

const checkLabels = {
  environment: ["环境允许启售", "Sales environment"], available: ["供应商可用", "Provider availability"],
  approved_release: ["批准发行", "Approved release"], merchant: ["商户匹配", "Merchant match"],
  checkout: ["结账配置", "Checkout configuration"], events: ["事件通路", "Event delivery"],
  transaction_lookup: ["原交易查询", "Original transaction lookup"], catalog: ["供应商目录", "Provider catalog"],
  provider_configuration: ["供应商配置", "Provider configuration"],
  configuration_changed: ["核验期间配置变化", "Configuration changed during verification"],
  refund: ["退款权限", "Refund permissions"],
};
const operationLabels = {
  catalog: ["目录", "Catalog"], quote: ["报价", "Quote"], checkout: ["新付款", "New payment"],
  query: ["原交易查证", "Original transaction lookup"], notifications: ["通知", "Notifications"],
  refunds: ["退款", "Refunds"], subscriptions: ["订阅", "Subscriptions"],
};
const readinessLabels = {
  ready: ["可用", "Ready"], paused: ["停购", "Paused"], verified: ["已核验", "Verified"],
  unchecked: ["待核验", "Not verified"], unavailable: ["暂不可用", "Unavailable"],
  unsupported: ["未支持", "Unsupported"],
};
const eventLabels = {
  received: ["已接收", "Received"], unlinked: ["待关联", "Awaiting linkage"], lookup_failed: ["回查失败", "Lookup failed"],
  processing: ["核对中", "Checking"], verified: ["已核验", "Verified"], rejected: ["已拒绝", "Rejected"],
  historical: ["历史记录", "Historical"],
};
const eventReasons = {
  ownership_mismatch: ["交易归属不一致", "Transaction ownership mismatch"],
  record_not_linked: ["原记录尚未关联", "Original record has not been linked"],
  evidence_conflict: ["交易证据冲突", "Transaction evidence conflict"],
  lookup_unavailable: ["供应商查询暂不可用", "Provider lookup unavailable"],
};

export function Connections({ api, canWrite, t, workspace }) {
  const [data, setData] = useState(null);
  const [editing, setEditing] = useState(false);
  const [detail, setDetail] = useState(null);
  const [events, setEvents] = useState([]);
  const [originsText, setOriginsText] = useState("");
  const { run, busy, error } = useAction();
  const load = async () => setData(await api("provider-connections"));
  const readDetail = async id => {
    const root = `provider-connections/${encode(id)}`;
    const [connection, diagnostic] = await Promise.all([api(root), api(root + "/events")]);
    setDetail(connection);
    const list = connection.effectiveExecutionOrigins ?? (connection.checkoutOrigin ? [{ origin: connection.checkoutOrigin }] : []);
    setOriginsText(list.map(item => item.recoveryPath ? `${item.origin} ${item.recoveryPath}` : item.origin).join("\n"));
    setEvents(diagnostic.items);
  };
  useEffect(() => { run(load); }, [api]);
  return <div className="grid gap-4">
    <div className="page-header">
      <h1 className="text-lg font-semibold">{t("支付连接", "Payment connections")}</h1>
      <div className="actions">
        {workspace ? <Button variant="link" asChild><a href="/services">
          {t("在 Services 管理发行", "Manage releases in Services")}
        </a></Button> : <Button variant="link" onClick={() => window.parent.postMessage({ type: "mosaic:commerce-services" }, new URL(document.baseURI).origin)}>
          {t("在 Services 管理发行", "Manage releases in Services")}
        </Button>}
        {canWrite && data && !editing && <Button onClick={() => setEditing(true)}>{t("新建连接", "New connection")}</Button>}
      </div>
    </div>
    <p className="text-sm text-muted-foreground">{t("支付连接关联当前应用使用的供应商、商户账号和环境。这里可以核验通路、启售或停售。商品在渠道配置中选择要使用的连接。",
      "A payment connection ties this application to a provider, merchant account, and environment. Check readiness and control new sales here. Assign connections to products in Channels.")}</p>
    <Failure {...{ error, t }} retry={data ? undefined : () => run(load)} />
    {editing && data && <ConnectionForm {...{ data, busy, t }} close={() => setEditing(false)}
      create={body => run(async () => {
        const connection = await api("provider-connections", "POST", body);
        setEditing(false);
        await Promise.all([load(), readDetail(connection.connectionId)]);
      })} />}
    {data ? (data.items.length ? <section className={panel}>
      <Records title={t("连接列表", "Connections")} labels={[t("连接名称", "Connection name"), t("供应商", "Provider"), t("环境", "Environment"),
        t("连接 ID", "Connection ID"), t("状态", "Status"), t("操作", "Actions")]}>
        {data.items.map(item => <TableRow key={item.connectionId}>
          <TableCell>{item.accountLabel}</TableCell>
          <TableCell>{item.providerCode}</TableCell>
          <TableCell><Badge variant="secondary">{t(...modes[item.mode])}</Badge></TableCell>
          <TableCell>{item.connectionId}</TableCell>
          <TableCell><Badge variant="outline">{item.salesEnabled ? t("已启售", "Sales enabled") : t("停购", "Paused")}</Badge></TableCell>
          <TableCell><div className="actions">
            <Button variant="link" onClick={() => run(() => readDetail(item.connectionId))} disabled={busy}>{t("查看连接", "Connection details")}</Button>
            {canWrite && <Button variant="outline" disabled={busy} onClick={() => run(async () => {
              try { await api(`provider-connections/${encode(item.connectionId)}`, "PATCH", { salesEnabled: !item.salesEnabled }); }
              finally { await Promise.all([load(), readDetail(item.connectionId)]); }
            })}>{item.salesEnabled ? t("暂停新购", "Pause sales") : t("核验并启售", "Check and enable sales")}</Button>}
          </div></TableCell>
        </TableRow>)}
      </Records>
    </section> : <p>{t("还没有支付连接", "No payment connections yet")}</p>) : !error && <LoadingRows label={t("正在读取连接", "Loading connections")} />}
    {detail && <section className={panel + " grid gap-3"}>
      <div className="page-header">
        <h2 className="font-semibold">{detail.connectionId} · {detail.accountLabel}</h2>
        <div className="actions">
          {canWrite && <Button disabled={busy} onClick={() => run(async () => {
            await api(`provider-connections/${encode(detail.connectionId)}/check`, "POST");
            await readDetail(detail.connectionId);
          })}>{t("运行核验", "Run readiness checks")}</Button>}
          <Button variant="outline" onClick={() => setDetail(null)}>{t("关闭详情", "Close details")}</Button>
        </div>
      </div>
      <p>{t("供应商", "Provider")} · {detail.providerCode}</p>
      <p>{t("商户账号", "Merchant account")} · {detail.accountId ?? "—"}</p>
      <p>{t("环境", "Environment")} · {t(...modes[detail.mode])}</p>
      <p>{t("已选发行", "Selected release")} {detail.release.selected || "—"} · {t("实载发行", "Loaded release")} {detail.release.loaded || "—"}</p>
      <ul className="grid gap-1 sm:grid-cols-2" aria-label={t("交易操作能力", "Transaction operations")}>
        {Object.entries(operationLabels).map(([key, label]) => <li key={key}>
          {t(...label)} · {t(...readinessLabels[detail.operationReadiness?.[key] ?? "unchecked"])}
        </li>)}
      </ul>
      <p>{t("新购状态", "New sales")} · {
        !detail.salesEnabled ? t("停购", "Paused") :
          detail.readyForSales ? t("已启售", "Ready") : t("需重新核验", "Verification required")
      }</p>
      <p>{t("最近核验", "Last readiness check")} · {detail.salesCheck?.checkedAt ?? t("待核验", "Not checked")}</p>
      {detail.salesCheck && <ul className="list-disc pl-5">{detail.salesCheck.checks.map(check =>
        <li key={check.key}>{t(...checkLabels[check.key])} · {check.passed ? t("通过", "Passed") : t("未通过", "Failed")}</li>)}</ul>}
      <div className="grid gap-2">
        <h3 className="font-semibold">{t("获准执行域与恢复路径", "Approved execution origins & recovery paths")}</h3>
        <p className="text-sm text-muted-foreground">{t("每行一个精确 HTTPS Origin，可选空格后填写恢复路径模板（如 https://cms.example.com /orders/{orderNo}）。禁止通配符。",
          "One exact HTTPS origin per line, optionally followed by a recovery path template (e.g. https://cms.example.com /orders/{orderNo}). Wildcards are rejected.")}</p>
        <textarea className="min-h-20 rounded-md border bg-background p-2 text-sm font-mono"
          value={originsText} onChange={event => setOriginsText(event.target.value)} readOnly={!canWrite} />
        {canWrite && <div><Button type="button" variant="outline" disabled={busy} onClick={() => run(async () => {
          const executionOrigins = originsText.split(/\r?\n/).map(line => line.trim()).filter(Boolean).map(line => {
            const [origin, recoveryPath] = line.split(/\s+/);
            return { origin, ...(recoveryPath ? { recoveryPath } : {}) };
          });
          await api(`provider-connections/${encode(detail.connectionId)}/execution-origins`, "PUT", {
            executionOrigins, expectedSalesRevision: detail.salesRevision,
          });
          await Promise.all([load(), readDetail(detail.connectionId)]);
        })}>{t("保存执行域", "Save execution origins")}</Button></div>}
      </div>
      <h3 className="font-semibold">{t("事件诊断", "Event diagnostics")}</h3>
      {events.length ? <Records title={t("事件诊断", "Event diagnostics")} labels={[t("事件", "Event"), t("交易引用", "Provider reference"),
        t("接收时间", "Received at"), t("核验状态", "Verification"), t("原因", "Reason"), t("操作", "Actions")]}>
        {events.map(row => <TableRow key={row.eventId}>
          <TableCell>{row.eventId}</TableCell><TableCell>{row.externalRef ?? "—"}</TableCell><TableCell>{row.receivedAt ?? "—"}</TableCell>
          <TableCell>{t(...eventLabels[row.outcome])}</TableCell><TableCell>{eventReasons[row.reason] ? t(...eventReasons[row.reason]) : "—"}</TableCell>
          <TableCell>{canWrite && !row.processedAt && row.outcome !== "processing" &&
            <Button variant="outline" disabled={busy} onClick={() => run(async () => {
              const path = `provider-connections/${encode(detail.connectionId)}/events/${encode(row.eventId)}/retry`;
              setEvents((await api(path, "POST")).items);
            })}>{t("补查原事件", "Recheck event")}</Button>}
          </TableCell>
        </TableRow>)}
      </Records> : <p>{t("还没有收到事件", "No events have been received")}</p>}
    </section>}
  </div>;
}

function Picker({ label, path, api, idKey, value, onChange, description, disabled, t }) {
  const [page, setPage] = useState({ items: [], nextCursor: null });
  const { busy, error, run } = useAction();
  const read = cursor => run(async () => {
    const result = await api(path + (cursor ? `${path.includes("?") ? "&" : "?"}cursor=${encode(cursor)}` : ""));
    setPage(cursor ? { ...result, items: [...page.items, ...result.items] } : result);
  });
  const options = page.items.map(item => ({ value: item[idKey], label: description(item) }));
  if (value && !options.some(option => option.value === value)) options.unshift({ value, label: value });
  return <div className="grid gap-2">
    <Field label={label}>
      <Choice options={options} value={value || ""} placeholder={t("请选择", "Choose an option")}
        disabled={disabled || busy || options.length === 0} onValueChange={onChange} />
    </Field>
    <Failure {...{ error, t }} />
    <div className="actions">
      <Button type="button" variant="outline" disabled={busy} onClick={() => read()}>{t("读取" + label, "Load " + label.toLowerCase())}</Button>
      {page.nextCursor && <Button type="button" variant="outline" disabled={busy} onClick={() => read(page.nextCursor)}>{t("下一页", "Next page")}</Button>}
    </div>
  </div>;
}

function SavedBindingReview({ api, binding, path, connection, money, t }) {
  const [review, setReview] = useState(null);
  const { busy, error, run } = useAction();
  const labels = {
    verified: t("已核对", "Verified"),
    mismatch: t("方案与供应商商品或价格不符", "Product or price does not match"),
    unavailable: t("暂时无法核对", "Could not verify"),
    currency_unavailable: t("应用不允许此币种", "Currency is unavailable for this app"),
  };
  return <section className="grid gap-2">
    <div className="actions">
      <Button type="button" variant="outline" disabled={busy} onClick={() => run(async () => {
        setReview(null);
        setReview(await api(`${path}/${encode(connection.connectionId)}/check`));
      })}>{busy ? t("正在复核", "Reviewing") : t("复核已保存渠道", "Review saved channel")}</Button>
      <p className="text-sm text-muted-foreground">{t("版本", "Version")} {binding.version} · {t("最近核对", "Last checked")} {review?.checkedAt ?? binding.reviewedAt}</p>
    </div>
    <Failure {...{ error, t }} />
    {review && <>
      <p role="status">{review.available ? t("可售", "Available") :
        review.releaseReady ? t("当前无可售方案", "No plans are currently available") : t("支付连接需重新核验", "Payment connection needs to be checked")}</p>
      <ul aria-label={t("方案复核结果", "Sales plan review results")} className="grid gap-2">
        {review.options.map(({ priceOptionId, pricing, billingInterval, status, remote }) => {
          const terms = pricing.source === "mosaic" ? pricing : remote?.price;
          const interval = terms?.billingInterval ?? billingInterval;
          return <li key={priceOptionId} className={panel + " grid gap-1"}>
            <div>{t(...sources[pricing.source])} · {labels[status]}</div>
            {terms && <div>{money(terms)}{billingIntervalLabels[interval] && ` · ${t(...billingIntervalLabels[interval])}`}</div>}
            {pricing.source === "provider" && <div className="text-sm text-muted-foreground">
              {[remote?.product.name || pricing.externalProductId, remote?.price.name, pricing.externalPriceId].filter(Boolean).join(" · ")}
            </div>}
          </li>;
        })}
      </ul>
    </>}
  </section>;
}

function MultiPriceEditor({ path, connection, api, binding, reload, t, canWrite, subscription, capability, money }) {
  const [options, setOptions] = useState(() => (binding?.priceOptions ?? []).map(({ priceOptionId, pricing, billingInterval }) =>
    ({ priceOptionId, ...pricing, ...(pricing.source === "mosaic" && billingInterval && { billingInterval }) })));
  const [enabled, setEnabled] = useState(binding?.enabled ?? true);
  const { busy, error, run } = useAction();
  const sourcesAvailable = capability?.priceSources ?? ["mosaic"];
  const catalog = `provider-connections/${encode(connection.connectionId)}/catalog`;
  const intervalOptions = Object.entries(billingIntervalLabels).map(([value, words]) => ({ value, label: t(...words) }));
  const change = (index, patch) => setOptions(previous => previous.map((option, i) => i === index ? { ...option, ...patch } : option));
  return <form className={panel + " grid gap-3"} onSubmit={event => {
    event.preventDefault();
    run(async () => {
      await api(path, "PUT", { connectionId: connection.connectionId, enabled, priceOptions: options });
      await reload();
    });
  }}>
    <Failure {...{ error, t }} />
    {options.map((option, index) => <section key={option.priceOptionId} className={panel + " grid gap-2"}>
      <Field label={t("价格来源", "Price source")}>
        <Choice value={option.source} disabled={!canWrite} options={sourcesAvailable.map(value => ({ value, label: t(...sources[value]) }))}
          onValueChange={source => setOptions(previous => previous.map((old, i) => i === index ?
            { priceOptionId: old.priceOptionId, source, ...(source === "mosaic" && subscription && { billingInterval: "month" }) } : old))} />
      </Field>
      {option.source === "mosaic" ? <div className="grid gap-2 sm:grid-cols-3">
        <Field label={t("币种", "Currency")}><Input required value={option.currency ?? ""} maxLength={3} pattern="[A-Z]{3}"
          disabled={!canWrite} onChange={event => change(index, { currency: event.target.value.toUpperCase() })} /></Field>
        <Field label={t("金额（最小单位）", "Amount (minor units)")}><Input required type="number" min={1}
          value={option.amountMinor ?? ""} disabled={!canWrite} onChange={event => change(index, { amountMinor: Number(event.target.value) })} /></Field>
        {subscription && <Field label={t("计费周期", "Billing interval")}>
          <Choice value={option.billingInterval || ""} options={intervalOptions} disabled={!canWrite}
            onValueChange={billingInterval => change(index, { billingInterval })} />
        </Field>}
      </div> : <>
        <Picker label={t("供应商商品", "Provider product")} path={catalog} {...{ api, t }} idKey="externalProductId"
          value={option.externalProductId} disabled={!canWrite} description={item => item.name}
          onChange={externalProductId => change(index, { externalProductId, externalPriceId: undefined })} />
        {option.externalProductId && <Picker key={option.externalProductId} label={t("供应商价格", "Provider price")}
          path={`${catalog}?productId=${encode(option.externalProductId)}`} {...{ api, t }} idKey="externalPriceId"
          value={option.externalPriceId} disabled={!canWrite}
          description={item => [item.name, money(item), item.billingInterval && billingIntervalLabels[item.billingInterval] &&
            t(...billingIntervalLabels[item.billingInterval])].filter(Boolean).join(" · ")}
          onChange={externalPriceId => change(index, { externalPriceId })} />}
      </>}
      {canWrite && <Button variant="outline" type="button" onClick={() => setOptions(previous => previous.filter((_, i) => i !== index))}>{t("移除方案", "Remove plan")}</Button>}
    </section>)}
    <label className="flex items-center gap-2"><Checkbox checked={enabled} disabled={!canWrite} onCheckedChange={value => setEnabled(value === true)} />{t("允许新购", "Enable new sales")}</label>
    {canWrite && <div className="actions">
      <Button type="button" variant="outline" onClick={() => setOptions(previous => [...previous,
        { priceOptionId: crypto.randomUUID(), source: sourcesAvailable[0], ...(sourcesAvailable[0] === "mosaic" &&
          { currency: "USD", ...(subscription && { billingInterval: "month" }) }) }])}>{t("添加销售方案", "Add sales plan")}</Button>
      <Button disabled={busy || !options.length || options.some(option => option.source === "provider" && !option.externalPriceId)}>{t("保存销售方案", "Save sales plans")}</Button>
    </div>}
    {binding && <SavedBindingReview {...{ api, binding, path, connection, money, t }} />}
  </form>;
}

function BindingEditor({ binding, connection, capability, path, api, canWrite, money, reload, t, subscription }) {
  const pricing = binding?.pricing ?? { source: capability?.priceSources[0], currency: "USD" };
  const [source, setSource] = useState(pricing.source);
  const [multi, setMulti] = useState(subscription || !!binding?.priceOptions?.length);
  const enabledId = useId();
  const [productId, setProductId] = useState(pricing.externalProductId);
  const [priceId, setPriceId] = useState(pricing.externalPriceId);
  const [detail, setDetail] = useState(null);
  const { busy, error, run } = useAction();
  const catalog = `provider-connections/${encode(connection.connectionId)}/catalog`;
  const labelStatus = value => statusLabels[value] ? t(...statusLabels[value]) : value;
  const describePrice = item => {
    const interval = item.purchaseType === "one_time" ? t("一次性", "One time") :
      t(...(billingIntervalLabels[item.billingInterval] ?? ["不支持的订阅周期", "Unsupported billing interval"]));
    return `${item.name} · ${money(item)} · ${interval} · ${labelStatus(item.status)} · ${item.externalPriceId}`;
  };
  if (!capability && !binding) return <p>{t("此连接的供应商当前不可用", "The provider is currently unavailable")}</p>;
  if (multi) return <MultiPriceEditor {...{ path, connection, api, binding, reload, t, canWrite, subscription, capability, money }} />;
  return <form className={panel + " grid gap-3"} onSubmit={event => {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    const price = source === "provider" ? { externalProductId: productId, externalPriceId: priceId } :
      { amountMinor: Number(values.get("amountMinor")), currency: values.get("currency") };
    run(async () => {
      await api(path, "PUT", { connectionId: connection.connectionId, enabled: values.has("enabled"), source, ...price });
      await reload();
    });
  }}>
    <Failure {...{ error, t }} />
    <Field label={t("价格来源", "Price source")}>
      <Choice disabled={!canWrite} value={source} onValueChange={value => {
        setSource(value); setDetail(null);
      }} options={(capability?.priceSources ?? [source]).map(value => ({ value, label: t(...sources[value]) }))} />
    </Field>
    {source === "provider" ? <>
      <Picker label={t("供应商商品", "Provider product")} path={catalog} {...{ api, t }} idKey="externalProductId" value={productId}
        disabled={!canWrite} description={item => `${item.name} · ${labelStatus(item.status)} · ${item.externalProductId}`}
        onChange={value => { setProductId(value); setPriceId(""); setDetail(null); }} />
      {productId && <Picker key={productId} label={t("供应商价格", "Provider price")} path={`${catalog}?productId=${encode(productId)}`}
        {...{ api, t }} idKey="externalPriceId" value={priceId} disabled={!canWrite} description={describePrice}
        onChange={value => { setPriceId(value); setDetail(null); }} />}
      <Button type="button" variant="outline" disabled={!productId || !priceId || busy} onClick={() => run(async () => {
        setDetail(null);
        setDetail(await api(`${catalog}/${encode(productId)}/prices/${encode(priceId)}`));
      })}>{t("核对商品和价格", "Check product and price")}</Button>
      {detail && <p>{detail.product.name} · {labelStatus(detail.product.status)} · {describePrice(detail.price)}</p>}
    </> : <div className="grid gap-3 sm:grid-cols-2">
      <Field label={t("价格（货币最小单位）", "Price (minor currency units)")}>
        <Input name="amountMinor" type="number" min={1} max={Number.MAX_SAFE_INTEGER} step={1} defaultValue={pricing.amountMinor} required disabled={!canWrite} />
      </Field>
      <Field label={t("币种", "Currency")}>
        <Input name="currency" pattern="[A-Z]{3}" maxLength={3} defaultValue={pricing.currency ?? "USD"} required disabled={!canWrite} />
      </Field>
    </div>}
    <div className="flex items-center gap-2">
      <Checkbox id={enabledId} name="enabled" defaultChecked={binding?.enabled ?? true} disabled={!canWrite} />
      <Label htmlFor={enabledId}>{t("允许该渠道新购", "Enable this sales channel")}</Label>
    </div>
    <div className="actions">
      {canWrite && <Button type="submit" disabled={busy || source === "provider" && !priceId}>{t("保存渠道", "Save channel")}</Button>}
      {canWrite && <Button type="button" variant="outline" onClick={() => setMulti(true)}>{t("配置多个价格", "Configure multiple prices")}</Button>}
    </div>
    {binding && <SavedBindingReview {...{ api, binding, path, connection, money, t }} />}
  </form>;
}

export function ProductChannels({ item, api, canWrite, money, close, t }) {
  const path = `products/${encode(item.productCode)}/channels`;
  const [data, setData] = useState(null);
  const [bindings, setBindings] = useState([]);
  const [selected, setSelected] = useState("");
  const { run, busy, error } = useAction();
  const load = async () => {
    const [connections, result] = await Promise.all([api("provider-connections"), api(path)]);
    setData(connections);
    setBindings(result.items);
    setSelected(previous => previous || result.items[0]?.connectionId || connections.items[0]?.connectionId || "");
  };
  useEffect(() => { run(load); }, [api, path]);
  const connection = data?.items.find(item => item.connectionId === selected);
  const binding = bindings.find(item => item.connectionId === selected);
  return <section className="grid gap-3" aria-label={t("商品渠道", "Product channels")}>
    <div className="page-header">
      <h2 className={heading}>{item.name} · {t("渠道", "Channels")}</h2>
      <Button variant="outline" onClick={close}>{t("返回商品", "Back to products")}</Button>
    </div>
    <Failure {...{ error, t }} retry={() => run(load)} />
    {busy && !data && <LoadingRows label={t("正在读取渠道", "Loading channels")} />}
    {data?.items.length === 0 && <p>{t("请先配置供应商连接", "Configure a payment connection first")}</p>}
    {connection && <>
      <Field label={t("支付连接", "Payment connection")}>
        <Choice value={selected} onValueChange={setSelected} options={data.items.map(item => ({
          value: item.connectionId, label: `${item.accountLabel} · ${item.providerCode} · ${t(...modes[item.mode])}`,
        }))} />
      </Field>
      <BindingEditor key={`${selected}/${binding?.version ?? 0}`} {...{ binding, connection, path, api, canWrite, money, t, reload: load }}
        subscription={item.purchaseType === "subscription"} capability={data.capabilities.find(item => item.providerCode === connection.providerCode)} />
    </>}
  </section>;
}

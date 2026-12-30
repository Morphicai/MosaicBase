import React, { useState } from "react";
import { Button } from "@mosaic-admin/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogTitle } from "@mosaic-admin/ui/dialog-view";
import { Input } from "@mosaic-admin/ui/input";
import { Choice, Failure, Field } from "./workspace-ui";

const messages = {
  validation: ["请检查应用标识、公开路径和返回路径。", "Check the App key, public path, and return path."],
  invalidIdentity: ["买家 App 或 Realm 已不可用，请刷新配置。", "The buyer App or Realm is unavailable. Reload the settings."],
  configurationChanged: ["应用配置已变化，请关闭后重新打开。", "App settings have changed. Close and reopen setup."],
  routeConflict: ["公开路径已占用或停用，请在服务管理中检查入口。", "The path is occupied or disabled. Check the entry in Service management."],
  orderServiceUnavailable: ["订单服务入口未就绪，请检查服务管理。", "The order service is unavailable. Check Service management."],
  serviceBindingUnavailable: ["应用绑定的业务服务不可用，请检查服务管理。", "A business service bound to the App is unavailable. Check Service management."],
  bindingFailed: ["入口已预留但尚未启用，应用绑定未确认。可重试或撤销预留。", "The entry is reserved but not enabled yet. App binding is unconfirmed; retry or release the reservation."],
  activationFailed: ["应用已绑定，但入口启用失败。入口仍处于停用状态，请重试。", "The App is bound, but enabling the entry failed. It remains disabled; retry."],
  activationConflict: ["入口归属或目标已变更，未执行启用或删除。请在服务管理中核查。", "The entry ownership or target changed. Activation and deletion were skipped; inspect it in Service management."],
  releaseConflict: ["预留入口状态已变化或仍被应用绑定，无法撤销。", "The reservation changed or is still bound to an App and cannot be released."],
  forbidden: ["当前账号无权批准该入口。", "Your account cannot approve this entry."],
  unavailable: ["暂时无法配置入口，请稍后重试。", "Setup is temporarily unavailable. Retry later."],
};

export function StorefrontSetup({ item, checkout, tradingOnly, options, request, token, t, close, onSaved }) {
  const initial = options.applications.find(app => app.applicationKey === item?.applicationKey) ??
    options.applications.find(app => app.realms.some(realm => realm.realmKey === (item?.realmKey ?? "default-client")));
  const [appKey, setAppKey] = useState(item?.appKey ?? (initial?.applicationKey.length <= 50 ? initial.applicationKey : ""));
  const [app, setApp] = useState(item?.applicationKey || initial?.applicationKey || "");
  const [realm, setRealm] = useState(item?.realmKey || initial?.realms.find(value => value.realmKey === "default-client")?.realmKey ||
    initial?.realms[0]?.realmKey || "");
  const configuredPath = checkout ? item?.checkoutPath : item?.shopPath;
  const [path, setPath] = useState(configuredPath || (checkout ? "/checkout" : "/shop"));
  const [returnPath, setReturnPath] = useState(item?.checkoutReturnPath ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [url, setUrl] = useState("");
  const [reportedPending, setPending] = useState(null);
  const [releasedKey, setReleasedKey] = useState(null);
  const role = checkout ? "checkout" : "shop";
  const ownerPrefix = (checkout ? "commerce-pay-" : "commerce-shop-") + appKey.slice(0, 23) + "-";
  const matchingPending = (options.pendingReservations ?? []).filter(entry => entry.role === role &&
    entry.key !== releasedKey && (entry.boundAppKey ? entry.boundAppKey === appKey : entry.key.startsWith(ownerPrefix)));
  const pending = !tradingOnly && (reportedPending?.key.startsWith(ownerPrefix)
    ? reportedPending : (matchingPending.length === 1 ? matchingPending[0] : null));
  const choices = options.applications.filter(value => !item || value.realms.some(candidate => candidate.realmKey === item.realmKey));
  const realms = choices.find(value => value.applicationKey === app)?.realms ?? [];

  async function approve(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const result = await request("storefront-setup", token, "POST", {
        appKey, applicationKey: app, realmKey: realm, expectedRevision: item?.revision ?? 0, approved: true,
        ...(tradingOnly ? { tradingOnly: true }
          : checkout ? { checkoutPath: path, checkoutReturnPath: returnPath.trim() || null } : { shopPath: path }),
      });
      setPending(null);
      setUrl(result.url);
      onSaved();
    } catch (reason) {
      if (reason.details?.pendingReservation) setPending(reason.details.pendingReservation);
      setError(t(...(messages[reason.message] ?? messages.unavailable)));
    } finally { setBusy(false); }
  }

  async function releaseReservation() {
    if (!pending || pending.boundAppKey || pending.bindingStarted) return;
    setBusy(true);
    setError("");
    try {
      await request("storefront-setup", token, "DELETE", {
        appKey,
        key: pending.key,
        expectedRevision: pending.configurationRevision,
        expectedServiceId: pending.id,
      });
      setReleasedKey(pending.key);
      setPending(null);
      onSaved();
    } catch (reason) {
      setError(t(...(messages[reason.message] ?? messages.unavailable)));
    } finally { setBusy(false); }
  }

  return <Dialog open onOpenChange={open => { if (!open && !busy) close(); }}>
    <DialogContent>
      <DialogTitle>{tradingOnly ? t("开通主站交易能力", "Enable primary-origin trading")
        : checkout ? t("开通统一收银台", "Set up checkout") : t("开通买家店铺", "Set up buyer storefront")}</DialogTitle>
      {url ? <div className="grid gap-3">
        <p>{tradingOnly ? t("应用交易资格已开通，未创建官方页面，可在主站页面通过公开 SDK 接入。", "Trading eligibility is enabled without provisioning official pages. Integrate via the public SDK on the primary origin.")
          : checkout ? t("收银台已批准。门户目录刷新后，买家可从业务应用发起支付。", "Checkout is approved. Buyers can start payment from the app once the Portal refreshes its routes.")
          : t("店铺已批准。门户目录刷新后即可访问。", "The storefront is approved. It becomes available after the Portal refreshes its route directory.")}</p>
        {tradingOnly || checkout ? <p className="break-all text-sm">{url}</p> :
          <a className="break-all underline" href={url} target="_blank" rel="noreferrer">{url}</a>}
        <DialogFooter><Button type="button" onClick={close}>{t("完成", "Done")}</Button></DialogFooter>
      </div> : <form className="grid gap-4" onSubmit={approve}>
        <Failure {...{ error, t }} />
        <Field label={t("Commerce 应用", "Commerce App")}>
          <Input value={appKey} onChange={event => setAppKey(event.target.value)} required readOnly={!!item}
            pattern="[a-z][a-z0-9\u002D]{0,49}" maxLength={50} />
        </Field>
        <Field label="Mosaic App">
          <Choice value={app} onValueChange={value => {
            setApp(value);
            if (!item) {
              setRealm(choices.find(choice => choice.applicationKey === value)?.realms[0]?.realmKey || "");
              if (!appKey || appKey === app) setAppKey(value);
            }
          }} disabled={!!item?.applicationKey || busy} options={choices.map(value => ({
            value: value.applicationKey, label: `${value.name} (${value.applicationKey})`,
          }))} />
        </Field>
        <Field label={t("买家 Realm", "Buyer Realm")}>
          <Choice value={realm} onValueChange={setRealm} disabled={!!item || busy} options={realms.map(value => ({
            value: value.realmKey, label: `${value.name} (${value.realmKey})`,
          }))} />
        </Field>
        {!tradingOnly && <>
          <Field label={t("公开路径", "Public path")} help={t("使用单段小写路径。", "Use one lowercase path segment.")}>
            <Input value={path} onChange={event => setPath(event.target.value)} required readOnly={!!configuredPath}
              pattern="/[a-z][a-z0-9\u002D]{0,49}" maxLength={51} />
          </Field>
          <p className="break-all text-sm">{options.publicOrigin}{path} → order-service:{checkout ? "/checkout" : "/storefront"}</p>
        </>}
        {!tradingOnly && checkout && <Field label={t("主站回单路径", "Main site order path")}
          help={t("将 {orderNo} 放在独立路径段。留空时返回原店铺或显示支付结果。", "Use {orderNo} as a path segment. Leave blank to return to the storefront or show the payment result.")}>
          <Input value={returnPath} onChange={event => setReturnPath(event.target.value)}
            placeholder="/billing/orders/{orderNo}" maxLength={255} />
        </Field>}
        {!item && <p className="text-sm text-muted-foreground">
          {t("新应用默认暂停交易，可售币种为 USD。", "New sales start paused, with USD configured as the sales currency.")}
        </p>}
        {!tradingOnly && pending && <p className="break-all text-sm text-muted-foreground">
          {pending.boundAppKey
            ? t(`检测到待启用入口 ${pending.path}（已绑定 ${pending.boundAppKey}），重新批准即可完成启用。`,
                `Pending entry ${pending.path} is bound to ${pending.boundAppKey}; approve again to enable it.`)
            : pending.bindingStarted
              ? t(`预留入口 ${pending.path} 已开始绑定，可重试开通。`, `Binding started for ${pending.path}. Retry setup.`)
              : t(`检测到未绑定的预留入口 ${pending.path}（尚未启用），可重试或撤销预留。`,
                  `Unbound reservation ${pending.path} is disabled; retry or release it.`)}
          {path !== pending.path && !configuredPath && <Button type="button" variant="link" disabled={busy}
            onClick={() => setPath(pending.path)}>{t("使用预留路径", "Use reserved path")}</Button>}
        </p>}
        <DialogFooter>
          {!tradingOnly && pending && !pending.boundAppKey && !pending.bindingStarted &&
            <Button type="button" variant="outline" disabled={busy} onClick={releaseReservation}>
              {t("撤销预留", "Release reservation")}
            </Button>}
          <Button type="button" variant="outline" disabled={busy} onClick={close}>{t("取消", "Cancel")}</Button>
          <Button disabled={busy || !app || !realms.some(value => value.realmKey === realm)}>{t("批准并开通", "Approve and enable")}</Button>
        </DialogFooter>
      </form>}
    </DialogContent>
  </Dialog>;
}

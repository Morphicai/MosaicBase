import React, { useState } from "react";
import { Button } from "@mosaic-admin/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogTitle } from "@mosaic-admin/ui/dialog-view";
import { Input } from "@mosaic-admin/ui/input";
import { Choice, Failure, Field } from "./workspace-ui";

const messages = {
  validation: ["请输入有效的应用标识与店铺路径。", "Enter a valid App key and storefront path."],
  invalidIdentity: ["买家 App 或 Realm 已不可用，请刷新配置。", "The buyer App or Realm is unavailable. Reload the settings."],
  configurationChanged: ["应用配置已变化，请关闭后重新打开。", "App settings have changed. Close and reopen setup."],
  routeConflict: ["店铺路径已占用或停用，请在服务管理中检查入口。", "The storefront path is occupied or disabled. Check the entry in Service management."],
  orderServiceUnavailable: ["订单服务入口未就绪，请检查服务管理。", "The order service is unavailable. Check Service management."],
  serviceBindingUnavailable: ["应用绑定的业务服务不可用，请检查服务管理。", "A business service bound to the App is unavailable. Check Service management."],
  bindingFailed: ["入口已登记，应用绑定未确认。请检查应用配置后重试。", "The entry is registered. App binding is unconfirmed. Check the App settings and retry."],
  forbidden: ["当前账号无权批准店铺。", "Your account cannot approve this storefront."],
  unavailable: ["暂时无法配置店铺，请稍后重试。", "Storefront setup is temporarily unavailable. Retry later."],
};

export function StorefrontSetup({ item, options, request, token, t, close, onSaved }) {
  const initial = options.applications.find(app => app.applicationKey === item?.applicationKey) ??
    options.applications.find(app => app.realms.some(realm => realm.realmKey === (item?.realmKey ?? "default-client")));
  const [appKey, setAppKey] = useState(item?.appKey ?? (initial?.applicationKey.length <= 50 ? initial.applicationKey : ""));
  const [app, setApp] = useState(item?.applicationKey || initial?.applicationKey || "");
  const [realm, setRealm] = useState(item?.realmKey || initial?.realms.find(value => value.realmKey === "default-client")?.realmKey ||
    initial?.realms[0]?.realmKey || "");
  const [shopPath, setShopPath] = useState(item?.shopPath || "/shop");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [url, setUrl] = useState("");
  const choices = options.applications.filter(value => !item || value.realms.some(candidate => candidate.realmKey === item.realmKey));
  const realms = choices.find(value => value.applicationKey === app)?.realms ?? [];

  async function approve(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const result = await request("storefront-setup", token, "POST", {
        appKey, applicationKey: app, realmKey: realm, shopPath, expectedRevision: item?.revision ?? 0, approved: true,
      });
      setUrl(result.url);
      onSaved();
    } catch (reason) {
      setError(t(...(messages[reason.message] ?? messages.unavailable)));
    } finally { setBusy(false); }
  }

  return <Dialog open onOpenChange={open => { if (!open && !busy) close(); }}>
    <DialogContent>
      <DialogTitle>{t("开通买家店铺", "Set up buyer storefront")}</DialogTitle>
      {url ? <div className="grid gap-3">
        <p>{t("店铺已批准。门户目录刷新后即可访问。", "The storefront is approved. It becomes available after the Portal refreshes its route directory.")}</p>
        <a className="break-all underline" href={url} target="_blank" rel="noreferrer">{url}</a>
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
        <Field label={t("公开路径", "Public path")} help={t("例如 /shop，使用单段小写路径。", "Use one lowercase segment, such as /shop.")}>
          <Input value={shopPath} onChange={event => setShopPath(event.target.value)} required readOnly={!!item?.shopPath}
            pattern="/[a-z][a-z0-9\u002D]{0,49}" maxLength={51} />
        </Field>
        <p className="break-all text-sm">{options.publicOrigin}{shopPath} → order-service:/storefront</p>
        {!item && <p className="text-sm text-muted-foreground">
          {t("新应用默认暂停交易，可售币种为 USD。", "New sales start paused, with USD configured as the sales currency.")}
        </p>}
        <DialogFooter>
          <Button type="button" variant="outline" disabled={busy} onClick={close}>{t("取消", "Cancel")}</Button>
          <Button disabled={busy || !app || !realms.some(value => value.realmKey === realm)}>{t("批准并开通", "Approve and enable")}</Button>
        </DialogFooter>
      </form>}
    </DialogContent>
  </Dialog>;
}

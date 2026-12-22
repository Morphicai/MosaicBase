import React from "react";
import { matches } from "@mosaic-base/permission";
import { Orders } from "./orders";

export function OrderWorkspace({ api, snapshot, selectOrder }) {
  const { locale, perms, orderNo, initialList, initialDetail } = snapshot;
  const t = (zh, en) => locale.startsWith("zh") ? zh : en;
  const i18n = {
    t,
    displayTime: value => value ? new Intl.DateTimeFormat(locale, {
      dateStyle: "medium", timeStyle: "short", timeZone: "UTC",
    }).format(new Date(value)) : "—",
  };
  const can = permission => perms.some(held => matches(held, `order-service:${permission}`));
  const money = ({ amountMinor, currency }) => {
    const format = new Intl.NumberFormat(locale, { style: "currency", currency });
    return format.format(amountMinor / (10 ** format.resolvedOptions().maximumFractionDigits));
  };

  return <div className="commerce-order-workspace">
    <Orders {...{ api, can, i18n, orderNo, selectOrder, money, initialList, initialDetail }} />
  </div>;
}

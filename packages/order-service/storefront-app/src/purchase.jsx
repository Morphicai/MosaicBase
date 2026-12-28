export const money = (value, locale) => {
  const f = new Intl.NumberFormat(locale, { style: "currency", currency: value.currency });
  return f.format(value.amountMinor / (10 ** f.resolvedOptions().maximumFractionDigits));
};

export const optionKey = option => option.priceOptionId ? `${option.bindingId}:${option.priceOptionId}` : option.bindingId;
export const usesDemoBilling = channel => channel?.demoBilling ?? Boolean(channel?.mode === "sandbox" && !channel.price && !channel.label);
export const quoteSelection = channel => ({ bindingId: channel.bindingId, priceOptionId: channel.priceOptionId,
  ...(usesDemoBilling(channel) && { demoBilling: true }) });

export function BillingFields({ t }) {
  return <div className="shop-form">
    <label>{t("Billing email", "账单邮箱")}<input type="email" name="email" autoComplete="email" required /></label>
    <div className="shop-fields">
      <label>{t("Country code", "国家或地区代码")}<input name="country" pattern="[A-Za-z]{2}" maxLength={2} autoComplete="billing country" required /></label>
      <label>{t("Postal code", "邮政编码")}<input name="postal" autoComplete="billing postal-code" /></label>
    </div>
  </div>;
}

export function TaxBreakdown({ offer, locale, t }) {
  return <>
    <div><dt>{t("Subtotal", "小计")}</dt><dd>{money({ ...offer, amountMinor: offer.subtotalMinor }, locale)}</dd></div>
    <div><dt>{t("Tax", "税费")}</dt><dd>{money({ ...offer, amountMinor: offer.taxMinor }, locale)}</dd></div>
  </>;
}

import { matches } from "@mosaic-base/permission";

export const DEFAULT_MESSAGING_SECTION = "providers";

export const MESSAGING_SECTIONS = [
  { key: "providers", zh: "供应商", en: "Providers", permissions: ["read"] },
  { key: "send", zh: "发送", en: "Send", permissions: ["connection", "test"] },
  { key: "records", zh: "发送记录", en: "Delivery records", permissions: ["records"] },
] as const;

export type MessagingSection = (typeof MESSAGING_SECTIONS)[number]["key"];

export function allowsMessagingSection(perms: readonly string[], section: (typeof MESSAGING_SECTIONS)[number]) {
  const allows = (action: string) => perms.some(held => matches(held, `platform:messaging:${action}`));
  return allows("read") && section.permissions.some(allows);
}

export function messagingHref(section: MessagingSection, query?: Record<string, string>) {
  const search = query ? new URLSearchParams(query).toString() : "";
  return `/messaging/${section}${search ? `?${search}` : ""}`;
}

import { FileText, Globe, Images, Languages, Tags, Variable } from "lucide-react";
import { matches } from "@mosaic-base/permission";
import type { AdminSelf } from "./contracts";
import { HOME_COPY_READ } from "./home-copy-pilot";

export const CONTENT_NAVIGATION = [
  { href: "/articles", label: "articles", icon: FileText, permission: "platform:content:read" },
  { href: "/categories", label: "categories", icon: Tags, permission: "platform:content:read" },
  { href: "/media", label: "media", icon: Images, permission: "platform:file:read" },
  { href: "/site", label: "site", icon: Globe, permission: "platform:document:read" },
  { href: "/i18n", label: "translations", icon: Languages, permission: "platform:i18n:read" },
  { href: "/content-models/metadata", label: "metadata", icon: Variable, permission: "platform:content:read" },
] as const;

export function visibleContentNavigation(user: AdminSelf, homeSettingsEnabled = false) {
  return CONTENT_NAVIGATION.filter(item => user.type === 0 || user.perms.some(held =>
    matches(held, item.permission) || (item.href === "/site" && homeSettingsEnabled && matches(held, HOME_COPY_READ))));
}

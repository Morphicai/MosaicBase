import { core } from "./core";
import { matches } from "@mosaic-base/permission";
import type { AdminSelf } from "./contracts";
import { CONTENT_MODEL_ACTIVATE, CONTENT_MODEL_DEFINE, CONTENT_MODEL_GRANT } from "./content-models-contract";
import { CONTENT_MODELS_CORE_ROUTE, type ContentMenuGroup, type ContentScopeView, type SystemContentFields, type SystemContentModel, type SystemContentModelKey } from "./content-models-contract";
import { extendedHomeCopyEnabled } from "./home-copy-pilot";

export { CONTENT_MODELS_PATH } from "./content-models-contract";

export function contentModelsEnabled(): boolean {
  return extendedHomeCopyEnabled() || (process.env.NODE_ENV === "development" && process.env.MOSAIC_ADMIN_PAYLOAD_PILOT === "1");
}

/**
 * 当前用户可以进入的内容模型菜单。不传 locale：分组与条目的标签整包返回，由界面按语言挑选。
 * Core 只返回用户读得到、写得动的模型，Admin 不再按权限码二次过滤。
 */
export async function contentMenus(token: string): Promise<ContentMenuGroup[]> {
  const groups = await core<ContentMenuGroup[]>(`${CONTENT_MODELS_CORE_ROUTE}/menus`, token);
  return Array.isArray(groups) ? groups : [];
}

/** 当前用户能管理的作用域及其可执行动作，决定模型清单页能看到哪些站内/应用模型。 */
export async function contentScopes(token: string): Promise<ContentScopeView[]> {
  const scopes = await core<ContentScopeView[]>(`${CONTENT_MODELS_CORE_ROUTE}/scopes`, token);
  return Array.isArray(scopes) ? scopes : [];
}

export function canManageContentScope(scope?: ContentScopeView): boolean {
  return Boolean(scope && (scope.canDefine || scope.canActivate || scope.canGrant));
}

export { CONTENT_MODELS_CORE_ROUTE };

export function systemContentModels(token: string) {
  return core<SystemContentModel[]>(`${CONTENT_MODELS_CORE_ROUTE}/system/models`, token);
}

export function systemContentFields(token: string, model: SystemContentModelKey) {
  return core<SystemContentFields>(`${CONTENT_MODELS_CORE_ROUTE}/system/models/${model}/fields`, token);
}

export async function systemContentIcons(token: string): Promise<Record<string, string>> {
  const rows = await core<{ href: string; icon: string }[]>(`${CONTENT_MODELS_CORE_ROUTE}/system/models/navigation`, token);
  return Object.fromEntries(rows.map(row => [row.href, row.icon]));
}

export function systemModelActions(user: AdminSelf) {
  const has = (code: string) => user.type === 0 || user.perms.some(held => matches(held, code));
  const canDefine = has(CONTENT_MODEL_DEFINE);
  const canActivate = has(CONTENT_MODEL_ACTIVATE);
  return { canDefine, canActivate, canInspect: canDefine || canActivate || has(CONTENT_MODEL_GRANT) };
}

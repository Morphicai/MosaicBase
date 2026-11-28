import { matches } from "@mosaic-base/permission";
import { CONTENT_GRANT_ACTIONS, ContentGrantAction, ContentScope, ManagedGrantRow, ManagedModelRow } from "./managed-content.types";
import { ManagedContentError, forbidden, missing } from "./managed-content.errors";

/**
 * 内容管理的授权判定：纯函数，不做任何读取。
 *
 * 站内作用域有两条通道：平台内容权限码，或模型启用显式授权后按模型授予的内容授权。
 * 应用作用域没有平台码通道，只认内容授权，并且归属约束始终生效——
 * 在该应用没有任何授权的主体连模型是否存在都看不到（404），看得到但动作不足才是 403。
 */

export interface ContentPrincipal {
    /** 0 为超级管理员。 */
    type: number;
    id: string;
    roleIds: string[];
    perms: string[];
}

/** `scope` 只看可见性；`inspect` 是读取模型结构与生效字段。 */
export type ContentAction = "scope" | "inspect" | "define" | "activate" | "grant" | "read" | "write";

export interface ContentAccessContext {
    principal: ContentPrincipal;
    scope: ContentScope;
    /** 空串表示作用域级请求（列模型、新建模型、授权管理）。 */
    modelKey: string;
    /** 模型不存在时为空；作用域级请求不传。 */
    model: Pick<ManagedModelRow, "accessMode"> | null;
    /** 该作用域的全部授权行（含作用域级和各模型级）。 */
    grants: ManagedGrantRow[];
}

const CONTENT_MANAGEMENT: ContentAction[] = ["define", "activate", "grant"];

/** 站内模型的管理权限码：定义、启用（含公开范围）、分配权限各自独立。 */
const MANAGEMENT_CODES: Record<"define" | "activate" | "grant", string> = {
    define: "platform:content-model:define",
    activate: "platform:content-model:activate",
    grant: "platform:content-model:grant",
};
const CONTENT_READ = "platform:content:read";
const CONTENT_WRITE = "platform:content:write";

const ACTION_LABELS: Record<ContentAction, string> = {
    scope: "查看内容模型",
    inspect: "查看内容模型",
    define: "定义内容模型",
    activate: "启用内容模型或调整公开范围",
    grant: "分配内容权限",
    read: "读取内容记录",
    write: "编辑内容记录",
};

const isManagement = (action: ContentAction): action is "define" | "activate" | "grant" => CONTENT_MANAGEMENT.includes(action);

const belongsToScope = (grant: ManagedGrantRow, scope: ContentScope): boolean => grant.ownerKind === scope.kind && grant.ownerKey === scope.key;

/** 主体在该作用域、指定模型层级的授权动作并集；`manage` 展开为全部动作。 */
function actionsFor(context: ContentAccessContext, modelKey: string): Set<ContentGrantAction> {
    const actions = new Set<ContentGrantAction>();
    for (const grant of context.grants) {
        if (!belongsToScope(grant, context.scope) || grant.modelKey !== modelKey || !isSubject(context.principal, grant)) continue;
        for (const action of grant.actions) actions.add(action);
        if (grant.actions.includes("manage")) for (const action of CONTENT_GRANT_ACTIONS) actions.add(action);
    }
    return actions;
}

/** 模型级请求的有效动作 = 作用域级授权 ∪ 该模型的授权。 */
const modelActions = (context: ContentAccessContext): Set<ContentGrantAction> => new Set([...actionsFor(context, ""), ...actionsFor(context, context.modelKey)]);

/** 用户与角色的 ID 各自编号，匹配时必须保留主体类型。 */
export function isSubject(principal: ContentPrincipal, grant: Pick<ManagedGrantRow, "subjectType" | "subjectId">): boolean {
    if (grant.subjectType === "user") return principal.id !== "" && principal.id === grant.subjectId;
    return grant.subjectType === "role" && principal.roleIds.includes(grant.subjectId);
}

/**
 * 返回空表示允许；否则返回应当抛出的错误。
 * 可见性先于动作判定：没有可见性的主体得到 404，不用 403 暴露资源是否存在。
 */
export function denyContentAction(context: ContentAccessContext, action: ContentAction): ManagedContentError | null {
    const { principal, scope, model, grants } = context;
    if (principal.type === 0) return null;
    const platform = (codes: readonly string[]): boolean => codes.some(required => principal.perms.some(held => matches(held, required)));
    const denied = (): ManagedContentError => forbidden(`没有${ACTION_LABELS[action]}的权限`);
    const hasScopedGrant = (): boolean => grants.some(grant => belongsToScope(grant, scope) && isSubject(principal, grant) && grant.actions.length > 0);

    if (scope.kind === "site") {
        if (isManagement(action)) return platform([MANAGEMENT_CODES[action]]) ? null : denied();
        if (action === "scope") {
            // 按模型授权的编辑者也需要发现站内作用域；具体模型可见性另行判定。
            return hasScopedGrant() || platform([CONTENT_READ, CONTENT_WRITE, ...Object.values(MANAGEMENT_CODES)]) ? null : denied();
        }
        if (model && model.accessMode === "explicit") {
            // 站内作用域不提供作用域级授权：记录权限只来自该模型的授权，平台内容权限码不覆盖它。
            const actions = actionsFor(context, context.modelKey);
            if (action === "read") return actions.has("read") ? null : denied();
            if (action === "write") return actions.has("write") ? null : denied();
            // 能定义、启用或分配该模型权限的主体必须看得到结构，但不因此读得到记录。
            return actions.size > 0 || platform(Object.values(MANAGEMENT_CODES)) ? null : denied();
        }
        // 继承模式的站内模型：记录权限就是内容管理权限，模型级授权不参与。
        if (action === "write") return platform([CONTENT_WRITE]) ? null : denied();
        if (action === "read") return platform([CONTENT_READ]) ? null : denied();
        return platform([CONTENT_READ, CONTENT_WRITE, ...Object.values(MANAGEMENT_CODES)]) ? null : denied();
    }

    // 应用作用域：只认内容授权，归属约束始终生效。
    if (!hasScopedGrant()) {
        return missing("CONTENT_SCOPE_NOT_FOUND", "内容作用域不存在");
    }
    if (isManagement(action)) {
        const scopeActions = actionsFor(context, "");
        if (action === "define") return scopeActions.has("define") || scopeActions.has("manage") ? null : denied();
        return scopeActions.has("manage") ? null : denied();
    }
    if (context.modelKey !== "") {
        const actions = modelActions(context);
        if (actions.size === 0) return missing("CONTENT_MODEL_NOT_FOUND", "内容模型不存在");
        if (action === "read") return actions.has("read") || actions.has("write") || actions.has("manage") ? null : denied();
        if (action === "write") return actions.has("write") || actions.has("manage") ? null : denied();
    }
    return null;
}

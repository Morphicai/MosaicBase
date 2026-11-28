import type { ContentReferenceValue } from "@mosaic-base/site-contract";

/**
 * Mosaic 内容契约的纯数据类型。
 *
 * Admin、SDK 与业务应用只依赖这一层：不暴露引擎类型、存储结构或数据库驱动。
 * 引擎、管理控制器、公开投影和 SDK 共用这里的形状。
 */

export const CONTENT_FIELD_TYPES = ["text", "textarea", "link", "boolean", "number", "select", "date", "image", "video", "audio", "file"] as const;
export type ContentFieldType = (typeof CONTENT_FIELD_TYPES)[number];
export const mediaKind = (type: ContentFieldType) => type === "image" || type === "video" || type === "audio" || type === "file" ? type : null;

export type ContentModelKind = "singleton" | "multiple";
export type ContentScopeKind = "site" | "app";
export type ContentModelStatus = "candidate" | "active" | "disabled";
export type ContentAccessMode = "inherit" | "explicit";
export type ContentGrantAction = "define" | "manage" | "read" | "write";
export type ContentGrantSubjectType = "role" | "user";

export const CONTENT_GRANT_ACTIONS: ContentGrantAction[] = ["define", "manage", "read", "write"];

/** 单条模型用保留记录键定位；应用创建记录时不得占用它。 */
export const SINGLETON_RECORD_KEY = "_singleton";

export interface ContentScope {
    kind: ContentScopeKind;
    /** 站内固定为 `site`；应用为 Core 已登记的稳定应用键。 */
    key: string;
}

export interface ContentSelectOption {
    key: string;
    label: Record<string, string>;
}

export interface ContentFieldDefinition {
    key: string;
    type: ContentFieldType;
    label: Record<string, string>;
    localized: boolean;
    required: boolean;
    /** 公开候选：是否允许进入公开投影。模型未启用或未公开时，字段公开标记不生效。 */
    public: boolean;
    /** 仅共享的公开枚举字段可筛选。 */
    filterable: boolean;
    options?: ContentSelectOption[];
    maxLength?: number;
}

export interface ContentModelMenu {
    group: string;
    groupLabel: Record<string, string>;
    order: number;
    showInSidebar?: boolean;
    icon?: string;
}

export interface ContentModelDefinition {
    kind: ContentModelKind;
    modelKey: string;
    label: Record<string, string>;
    menu: ContentModelMenu;
    listColumns: string[];
    fields: ContentFieldDefinition[];
}

export type ContentValue = string | number | boolean;
export type ContentAuthoringValue = ContentValue | ContentReferenceValue;
export type ContentMediaValue = { url: string; mimeType: string; name: string };
export type ContentDisplayValue = ContentValue | ContentMediaValue;
/** 记录值：共享字段一份值；多语言字段按语言各一份。 */
export interface ContentValues {
    shared: Record<string, ContentAuthoringValue | null>;
    localized: Record<string, Record<string, string | ContentReferenceValue>>;
}

export interface ManagedModelRow {
    id: number;
    ownerKind: ContentScopeKind;
    ownerKey: string;
    modelKey: string;
    status: ContentModelStatus;
    isPublic: boolean;
    accessMode: ContentAccessMode;
    /** 生效定义的修订；每次启用、停用都会推进，记录写入以它为基线。 */
    definitionRevision: number;
    /** 候选定义的修订；两个入口修改候选都推进它。 */
    candidateRevision: number;
    declaredVersion: number | null;
    declaredDigest: string | null;
    candidate: ContentModelDefinition | null;
    active: ContentModelDefinition | null;
    createdAt: string;
    updatedAt: string;
}

export interface ManagedRecordRow {
    id: number;
    modelId: string;
    recordKey: string;
    revision: number;
    visible: boolean;
    archived: boolean;
    content: ContentValues;
    createdAt: string;
    updatedAt: string;
}

export interface ManagedGrantRow {
    id: number;
    ownerKind: ContentScopeKind;
    ownerKey: string;
    /** 空串表示作用域级授权，否则限定到该模型。 */
    modelKey: string;
    subjectType: ContentGrantSubjectType;
    subjectId: string;
    actions: ContentGrantAction[];
    createdAt: string;
    updatedAt: string;
}

export type ContentFieldErrorCode =
    | "DATE"
    | "MEDIA"
    | "UNKNOWN_FIELD"
    | "REQUIRED"
    | "TYPE"
    | "TOO_LONG"
    | "LINK"
    | "OPTION"
    | "NUMBER"
    | "NOT_LOCALIZED"
    | "NOT_SHARED"
    | "LOCALE";

export interface ContentRecordView {
    recordKey: string;
    revision: number;
    visible: boolean;
    archived: boolean;
    values: ContentValues;
    createdAt: string;
    updatedAt: string;
}

export interface ContentListModelView {
    modelKey: string;
    kind: ContentModelKind;
    label: Record<string, string>;
    definitionRevision: number;
    fields: ContentFieldDefinition[];
}

export interface ContentRecordPage {
    model: ContentListModelView;
    items: ContentRecordView[];
    nextCursor: string | null;
}

export interface ContentPublicData {
    [field: string]: ContentDisplayValue;
}

/** 公开投影中每个有值的多语言字段实际取值的语言；共享字段不出现。 */
export type ContentFieldLocales = Record<string, string>;

export interface ContentPublicRecord {
    recordKey: string;
    data: ContentPublicData;
    fieldLocales: ContentFieldLocales;
}

export interface ContentPublicPage {
    status: "ready";
    items: ContentPublicRecord[];
    nextCursor: string | null;
}

export type ContentPublicResult =
    | { status: "ready"; data: ContentPublicData; fieldLocales: ContentFieldLocales }
    | { status: "missing" };

export type ContentRecordState = "visible" | "hidden" | "archived" | "all";

export interface ContentLocales {
    defaultLanguage: string;
    enabledLanguages: string[];
}

// ---- 管理契约视图 ----

export interface ContentModelView {
    scope: ContentScope;
    modelKey: string;
    kind: ContentModelKind;
    status: ContentModelStatus;
    isPublic: boolean;
    accessMode: ContentAccessMode;
    /** 生效定义的修订；记录写入以它为基线。 */
    definitionRevision: number;
    /** 候选定义的修订；修改候选必须带上它。 */
    candidateRevision: number;
    declaredVersion: number | null;
    /** 候选与生效定义不一致（含尚未启用）。 */
    candidateDiffers: boolean;
    candidate: ContentModelDefinition | null;
    active: ContentModelDefinition | null;
    createdAt: string;
    updatedAt: string;
}

export interface ContentRecordEnvelope {
    /** 生效定义的列表视图：字段与定义修订，供只拿得到记录接口的调用方组织表单。 */
    model: ContentListModelView;
    record: ContentRecordView | null;
    resolved?: { data: ContentPublicData; fieldLocales: ContentFieldLocales };
}

export interface ContentSaveResult extends ContentRecordEnvelope {
    outcome: "created" | "updated" | "unchanged";
}

export interface ContentDeclarationResult {
    model: ContentModelView;
    outcome: "created" | "accepted" | "unchanged";
}

export interface ContentGrantInput {
    /** 空串表示作用域级授权。 */
    modelKey: string;
    subjectType: ContentGrantSubjectType;
    subjectId: string;
    actions: ContentGrantAction[];
}

export interface ContentMenuItem {
    scope: ContentScope;
    modelKey: string;
    kind: ContentModelKind;
    label: Record<string, string>;
    order: number;
    canWrite: boolean;
    showInSidebar: boolean;
    icon?: string;
}

export interface ContentMenuGroup {
    group: string;
    label: Record<string, string>;
    order: number;
    items: ContentMenuItem[];
}

export interface ContentScopeView {
    scope: ContentScope;
    /** 应用取服务目录里的名称；站内作用域没有名称，由界面自行命名。 */
    name: string | null;
    /** 能否新建模型、修改候选。 */
    canDefine: boolean;
    /** 能否启用、停用模型并调整公开范围。 */
    canActivate: boolean;
    /** 能否为该作用域的模型分配记录权限。 */
    canGrant: boolean;
}

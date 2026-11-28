import type { ContentReferenceValue } from "@mosaic-base/site-contract";
import { isContentReference } from "./content-references";

/**
 * 统一内容管理试点（unify-content-management-with-payload 任务 0.4）在 Admin 侧的契约。
 * 这里只放类型、路径约定和纯函数，服务端页面与客户端组件共用。
 * 归属、授权、修订与字段校验全部由 Core 判定：Admin 不替 Core 决定谁能写什么，只转发并呈现结果。
 */
export const CONTENT_MODELS_PATH = "/content-models";
export const CONTENT_MODEL_LIST_PATH = `${CONTENT_MODELS_PATH}/models`;
export const CONTENT_MODELS_API = "/api/content-models";
export const CONTENT_MODELS_CORE_ROUTE = "manage/content";
export const CONTENT_MODEL_DEFINE = "platform:content-model:define";
export const CONTENT_MODEL_ACTIVATE = "platform:content-model:activate";
export const CONTENT_MODEL_GRANT = "platform:content-model:grant";
/** 单条模型的保留记录键。 */
export const SINGLETON_RECORD_KEY = "_singleton";
export const CONTENT_RECORD_STATES = ["visible", "hidden", "archived", "all"] as const;
export const CONTENT_GRANT_ACTIONS = ["define", "manage", "read", "write"] as const;

export const CONTENT_FIELD_TYPES = ["text", "textarea", "link", "boolean", "number", "select", "date", "image", "video", "audio", "file"] as const;
export type ContentFieldType = (typeof CONTENT_FIELD_TYPES)[number];
export const contentMediaKind = (type: ContentFieldType) => type === "image" || type === "video" || type === "audio" || type === "file" ? type : null;
export type ContentModelKind = "singleton" | "multiple";
export type ContentModelStatus = "candidate" | "active" | "disabled";
export type ContentAccessMode = "inherit" | "explicit";
export type ContentGrantAction = (typeof CONTENT_GRANT_ACTIONS)[number];
export type ContentGrantSubjectType = "role" | "user";
export type ContentRecordState = (typeof CONTENT_RECORD_STATES)[number];
export type ContentLabels = Record<string, string>;
export type ContentScope = { kind: "site" | "app"; key: string };
export type ContentSelectOption = { key: string; label: ContentLabels };
export type ContentFieldDefinition = {
  key: string;
  type: ContentFieldType;
  label: ContentLabels;
  localized: boolean;
  required: boolean;
  public: boolean;
  filterable: boolean;
  options?: ContentSelectOption[];
  maxLength?: number;
};
export type ContentModelDefinition = {
  kind: ContentModelKind;
  modelKey: string;
  label: ContentLabels;
  menu: { group: string; groupLabel: ContentLabels; order: number; showInSidebar?: boolean; icon?: string };
  listColumns: string[];
  fields: ContentFieldDefinition[];
};
export type ContentValue = string | number | boolean;
export type EditableExtensionValue = ContentValue | ContentReferenceValue;
export type ExtensionInput = { extensions?: Record<string, EditableExtensionValue | null>; expectedDefinitionRevision?: number };
export const SYSTEM_CONTENT_MODELS = {
  articles: "_articles",
  translations: "_translation-entries",
  categories: "_categories",
  site: "_site-presentation",
} as const;
export type SystemContentModelKey = (typeof SYSTEM_CONTENT_MODELS)[keyof typeof SYSTEM_CONTENT_MODELS];
export type SystemContentFields = { definitionRevision: number; fields: ContentFieldDefinition[] };
export type SystemContentModel = SystemContentFields & {
  key: SystemContentModelKey; label: ContentLabels; href: string; canExtend: boolean; lockedFields: string[];
  candidateRevision: number; candidate: ContentFieldDefinition[] | null; allowPublic: boolean;
  icon: string; defaultIcon: string; candidateIcon: string | null;
};

export function parseExtensionInput(input: Record<string, unknown>): ExtensionInput {
  const { extensions, expectedDefinitionRevision } = input;
  if (extensions === undefined) return {};
  if (!extensions || typeof extensions !== "object" || Array.isArray(extensions) ||
    Object.values(extensions).some(value => value !== null && !["string", "number", "boolean"].includes(typeof value) && !isContentReference(value)) ||
    !Number.isSafeInteger(expectedDefinitionRevision) || Number(expectedDefinitionRevision) < 1) throw new Error("Invalid content extensions");
  return { extensions: extensions as NonNullable<ExtensionInput["extensions"]>, expectedDefinitionRevision: Number(expectedDefinitionRevision) };
}

export function changeExtensionValue(schema: SystemContentFields, patch: ExtensionInput, key: string, value: EditableExtensionValue | null): ExtensionInput {
  return { expectedDefinitionRevision: patch.expectedDefinitionRevision ?? schema.definitionRevision,
    extensions: { ...patch.extensions, [key]: value } };
}
export type ContentMediaValue = { url: string; mimeType: string; name: string };
export type ContentDisplayValue = ContentValue | ContentMediaValue;
export type ContentValues = {
  shared: Record<string, ContentValue | ContentReferenceValue | null>;
  localized: Record<string, Record<string, string | ContentReferenceValue>>;
};
export type ContentModelView = {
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
};
export type ContentListModelView = { modelKey: string; kind: ContentModelKind; label: ContentLabels; definitionRevision: number; fields: ContentFieldDefinition[] };
export type ContentRecordView = { recordKey: string; revision: number; visible: boolean; archived: boolean; values: ContentValues; createdAt: string; updatedAt: string };
export type ContentRecordPage = { model: ContentListModelView; items: ContentRecordView[]; nextCursor: string | null };
export type ContentRecordEnvelope = { model: ContentListModelView; record: ContentRecordView | null; resolved?: { data: Record<string, ContentDisplayValue>; fieldLocales: Record<string, string> } };
export type ContentSaveResult = ContentRecordEnvelope & { outcome: "created" | "updated" | "unchanged" };
export type ContentGrantRow = {
  id: number;
  ownerKind: "site" | "app";
  ownerKey: string;
  /** 空串表示作用域级授权。 */
  modelKey: string;
  subjectType: ContentGrantSubjectType;
  subjectId: string;
  actions: ContentGrantAction[];
  createdAt: string;
  updatedAt: string;
};
export type ContentMenuItem = { scope: ContentScope; modelKey: string; kind: ContentModelKind; label: ContentLabels; order: number; canWrite: boolean; showInSidebar: boolean; icon?: string };
/** 记录页里编辑器的状态：新建，或编辑某条已有记录；为空表示只显示列表。 */
export type ContentRecordEditorState = { mode: "create" } | { mode: "edit"; record: ContentRecordView } | null;
export type ContentMenuGroup = { group: string; label: ContentLabels; order: number; items: ContentMenuItem[] };
export type ContentScopeView = {
  scope: ContentScope;
  /** 应用取服务目录里的名称；站内作用域没有名称，由界面自行命名。 */
  name: string | null;
  canDefine: boolean;
  canActivate: boolean;
  canGrant: boolean;
};

/** 作用域在路径里的写法：站内是 `site`，应用是 `app/<应用键>`。 */
export function contentScopePath(scope: ContentScope): string {
  return scope.kind === "app" ? `app/${encodeURIComponent(scope.key)}` : "site";
}

export function contentModelPath(scope: ContentScope, modelKey: string): string {
  return `${CONTENT_MODEL_LIST_PATH}/${contentScopePath(scope)}/${encodeURIComponent(modelKey)}`;
}

export function contentRecordsPath(scope: ContentScope, modelKey: string): string {
  return `${CONTENT_MODELS_PATH}/records/${contentScopePath(scope)}/${encodeURIComponent(modelKey)}`;
}

/** 记录页与模型页的路径段只接受 `site/<模型键>` 或 `app/<应用键>/<模型键>`；其余一律当作页面不存在。 */
export function parseContentTarget(segments: string[]): { scope: ContentScope; modelKey: string } | null {
  const [first, second, third, extra] = segments;
  if (extra !== undefined) return null;
  if (first === "site" && second && !third) return { scope: { kind: "site", key: "site" }, modelKey: second };
  if (first === "app" && second && third) return { scope: { kind: "app", key: second }, modelKey: third };
  return null;
}

/** 作用域的显示名：应用用目录里的名称，站内用界面文案。 */
export function contentScopeName(scope: ContentScope, scopes: ContentScopeView[], siteLabel: string): string {
  if (scope.kind === "site") return siteLabel;
  return scopes.find(item => item.scope.kind === "app" && item.scope.key === scope.key)?.name ?? scope.key;
}

/**
 * 按界面语言取标签。标签是各语言的原文，这里只挑选、不翻译：
 * 缺少界面语言时依次退到中英文和第一个可用语言，不伪造译文。
 */
export function contentLabel(labels: ContentLabels | null | undefined, locale: string): string {
  if (!labels) return "";
  return labels[locale] ?? labels["zh-CN"] ?? labels["en-US"] ?? Object.values(labels)[0] ?? "";
}

export function contentGroupLabel(group: ContentMenuGroup, locale: string, generalLabel: string): string {
  return contentLabel(group.label, locale) || (group.group === "general" ? generalLabel : group.group);
}

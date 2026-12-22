import { allowsEnumFilter, toContentField, addedRequiredField, fieldChange, matchesScalar, publicFields as selectPublicFields } from "@mosaic-base/content-engine";
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { ContentReferenceField, ContentReferenceValue, isContentReferenceValue } from "@mosaic-base/site-contract";
import { normalizeContentReferenceValue } from "../metadata/content-reference-values";
import { InvalidMetadata } from "../metadata/metadata-values";
import {
    CONTENT_FIELD_TYPES,
    ContentFieldDefinition,
    ContentFieldErrorCode,
    ContentFieldType,
    ContentLocales,
    ContentModelDefinition,
    ContentModelMenu,
    ContentValues,
    ContentAuthoringValue,
    ContentValue,
    SINGLETON_RECORD_KEY,
    mediaKind,
} from "./managed-content.types";
import { conflict, invalid, ManagedContentError } from "./managed-content.errors";

/**
 * 模型定义与记录值的校验。编辑器与服务端使用同一份定义：
 * 服务端拒绝未声明字段、类型不符的值，并返回逐字段错误。
 * 声明里只允许结构——出现内容值、自定义查询或未知属性一律拒绝。
 */

export const MODEL_KEY_RE = /^[a-z][a-z0-9-]{1,58}[a-z0-9]$/;
export const GROUP_KEY_RE = /^[a-z][a-z0-9-]{0,39}$/;
export const validModelIcon = (value: unknown): value is string => typeof value === "string" && /^[a-z][a-z0-9-]{0,39}$/.test(value);
export const FIELD_KEY_RE = /^[a-z][A-Za-z0-9]{0,39}$/;
export const OPTION_KEY_RE = /^[a-z][a-z0-9-]{0,39}$/;
/** 应用提交的稳定记录键；`_singleton` 以外的下划线开头键不允许。 */
export const RECORD_KEY_RE = /^[a-z0-9](?:[a-z0-9.-]{0,98}[a-z0-9])?$/;
const LOCALE_RE = /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/;
const MAX_FIELDS = 40;
const MAX_OPTIONS = 60;
const TYPE_MAX_LENGTH: Record<ContentFieldType, number> = { text: 200, textarea: 5000, link: 2000, boolean: 0, number: 0, select: 0, date: 0, image: 0, video: 0, audio: 0, file: 0 };
const LOCALIZABLE: ContentFieldType[] = ["text", "textarea", "image", "video", "audio", "file"];

const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const isBoolean = (value: unknown): value is boolean => typeof value === "boolean";
const isIndex = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value);

/** 记录列表路由自己使用的查询参数名；字段键不能与之重名，否则无法按该字段筛选。 */
export const RESERVED_QUERY_KEYS: readonly string[] = ["locale", "cursor", "limit", "state"];

const definitionError = (path: string, reason: string): ManagedContentError => invalid("CONTENT_DEFINITION_INVALID", `内容定义无效：${path} ${reason}`, { path, reason });

function labels(input: unknown, path: string, locales: ContentLocales, maxLength: number, requireDefault = true): Record<string, string> {
    if (!isObject(input)) throw definitionError(path, "必须是按语言组织的文本");
    const enabled = new Set(locales.enabledLanguages);
    const out: Record<string, string> = {};
    for (const [locale, text] of Object.entries(input)) {
        if (!enabled.has(locale)) throw definitionError(`${path}.${locale}`, "不是已启用的语言");
        if (typeof text !== "string" || !text.trim()) throw definitionError(`${path}.${locale}`, "文本不能为空");
        if (text.trim().length > maxLength) throw definitionError(`${path}.${locale}`, `超过 ${maxLength} 个字符`);
        out[locale] = text.trim();
    }
    if (requireDefault && !out[locales.defaultLanguage]) throw definitionError(`${path}.${locales.defaultLanguage}`, "缺少默认语言的文本");
    return out;
}

function field(input: unknown, index: number, locales: ContentLocales, extensions: boolean): ContentFieldDefinition {
    const path = `fields[${index}]`;
    if (!isObject(input)) throw definitionError(path, "必须是对象");
    for (const key of Object.keys(input)) {
        if (!["key", "type", "label", "localized", "required", "public", "filterable", "options", "maxLength"].includes(key)) throw definitionError(`${path}.${key}`, "未声明的属性");
    }
    if (typeof input.key !== "string" || !FIELD_KEY_RE.test(input.key) || RESERVED_QUERY_KEYS.includes(input.key)) throw definitionError(`${path}.key`, "需为小写字母开头的驼峰键，且不能与列表查询参数重名");
    const type = input.type;
    if (typeof type !== "string" || !(CONTENT_FIELD_TYPES as readonly string[]).includes(type)) throw definitionError(`${path}.type`, "不支持的字段类型");
    const declared = type as ContentFieldType;
    if (extensions && mediaKind(declared)) throw definitionError(`${path}.type`, "媒体字段适用于自定义模型");
    const bool = (name: string): boolean => {
        const value = input[name];
        if (value === undefined) return false;
        if (typeof value !== "boolean") throw definitionError(`${path}.${name}`, "必须是布尔值");
        return value;
    };
    const localized = bool("localized");
    const required = bool("required");
    const publicField = bool("public");
    const filterable = bool("filterable");
    if (localized && !LOCALIZABLE.includes(declared)) throw definitionError(`${path}.localized`, "此类型不能按语言填写");
    const out: ContentFieldDefinition = {
        key: input.key,
        type: declared,
        label: labels(input.label, `${path}.label`, locales, 80),
        localized,
        required,
        public: publicField,
        filterable,
    };
    if (declared === "select") {
        if (!Array.isArray(input.options) || input.options.length < 1) throw definitionError(`${path}.options`, "枚举至少需要一个选项");
        if (input.options.length > MAX_OPTIONS) throw definitionError(`${path}.options`, `枚举选项超过 ${MAX_OPTIONS} 个`);
        const seen = new Set<string>();
        out.options = input.options.map((option, optionIndex) => {
            if (!isObject(option)) throw definitionError(`${path}.options[${optionIndex}]`, "必须是对象");
            for (const key of Object.keys(option)) if (!["key", "label"].includes(key)) throw definitionError(`${path}.options[${optionIndex}].${key}`, "未声明的属性");
            if (typeof option.key !== "string" || !OPTION_KEY_RE.test(option.key)) throw definitionError(`${path}.options[${optionIndex}].key`, "需为小写 slug");
            if (seen.has(option.key)) throw definitionError(`${path}.options[${optionIndex}].key`, "重复的选项");
            seen.add(option.key);
            return { key: option.key, label: labels(option.label, `${path}.options[${optionIndex}].label`, locales, 80) };
        });
    } else if (input.options !== undefined) {
        throw definitionError(`${path}.options`, "只有枚举字段可以有选项");
    }
    const limit = TYPE_MAX_LENGTH[declared];
    if (limit > 0) {
        let maxLength = limit;
        if (input.maxLength !== undefined) {
            if (!isIndex(input.maxLength) || input.maxLength < 1 || input.maxLength > limit) throw definitionError(`${path}.maxLength`, `需为 1–${limit} 的整数`);
            maxLength = input.maxLength;
        }
        out.maxLength = maxLength;
    } else if (input.maxLength !== undefined) {
        throw definitionError(`${path}.maxLength`, "该类型没有长度限制");
    }
    if (filterable && !allowsEnumFilter(toContentField(out))) {
        throw definitionError(`${path}.filterable`, "只有共享的公开枚举字段可以筛选");
    }
    return out;
}

export function validateModelFields(input: unknown, locales: ContentLocales, allowEmpty = false): ContentFieldDefinition[] {
    if (!Array.isArray(input) || (!allowEmpty && !input.length)) throw definitionError("fields", "至少需要一个字段");
    if (input.length > MAX_FIELDS) throw definitionError("fields", `字段超过 ${MAX_FIELDS} 个`);
    const fields = input.map((item, index) => field(item, index, locales, allowEmpty));
    const keys = new Set<string>();
    for (const item of fields) {
        if (keys.has(item.key)) throw definitionError(`fields.${item.key}`, "字段键重复");
        keys.add(item.key);
    }
    return fields;
}

/** 校验并归一化一份模型定义；`modelKey` 可省略表示沿用当前键。 */
export function validateDefinition(input: unknown, locales: ContentLocales, modelKey?: string): ContentModelDefinition {
    if (!isObject(input)) throw definitionError("", "必须是对象");
    for (const key of Object.keys(input)) {
        if (!["kind", "modelKey", "label", "menu", "listColumns", "fields"].includes(key)) throw definitionError(key, "定义包含未声明的属性");
    }
    const key = modelKey ?? input.modelKey;
    if (typeof key !== "string" || !MODEL_KEY_RE.test(key)) throw definitionError("modelKey", "需为小写 slug");
    if (modelKey && input.modelKey !== undefined && input.modelKey !== modelKey) throw definitionError("modelKey", "不能更改模型键");
    if (input.kind !== "singleton" && input.kind !== "multiple") throw definitionError("kind", "需为 singleton 或 multiple");
    const fields = validateModelFields(input.fields, locales);

    let menu: ContentModelMenu = { group: "general", groupLabel: {}, order: 100 };
    if (input.menu !== undefined) {
        if (!isObject(input.menu)) throw definitionError("menu", "必须是对象");
        for (const name of Object.keys(input.menu)) if (!["group", "groupLabel", "order", "showInSidebar", "icon"].includes(name)) throw definitionError(`menu.${name}`, "未声明的属性");
        if (input.menu.icon !== undefined && !validModelIcon(input.menu.icon)) throw definitionError("menu.icon", "需为小写图标名称");
        if (input.menu.group !== undefined && (typeof input.menu.group !== "string" || !GROUP_KEY_RE.test(input.menu.group))) throw definitionError("menu.group", "需为小写 slug");
        if (input.menu.order !== undefined && (!isIndex(input.menu.order) || input.menu.order < 0 || input.menu.order > 9999)) throw definitionError("menu.order", "需为 0–9999 的整数");
        menu = {
            group: (input.menu.group as string | undefined) ?? menu.group,
            groupLabel: input.menu.groupLabel === undefined ? {} : labels(input.menu.groupLabel, "menu.groupLabel", locales, 40, false),
            order: (input.menu.order as number | undefined) ?? menu.order,
            ...(input.menu.icon !== undefined && { icon: input.menu.icon as string }),
        };
        const showInSidebar = input.menu.showInSidebar;
        if (showInSidebar !== undefined) {
            if (!isBoolean(showInSidebar)) throw definitionError("menu.showInSidebar", "必须是布尔值");
            menu.showInSidebar = showInSidebar;
        }
    }
    let listColumns: string[] = [];
    if (input.listColumns !== undefined) {
        if (!Array.isArray(input.listColumns) || input.listColumns.length > 6 || input.listColumns.some(column => typeof column !== "string")) throw definitionError("listColumns", "需为不超过 6 个字段键的数组");
        listColumns = input.listColumns as string[];
    }
    const keys = new Set(fields.map(item => item.key));
    for (const column of listColumns) if (!keys.has(column)) throw definitionError("listColumns", `引用了未声明的字段 ${column}`);
    return {
        kind: input.kind,
        modelKey: key,
        label: labels(input.label, "label", locales, 80),
        menu,
        listColumns,
        fields,
    };
}

const canonical = (value: unknown): unknown =>
    Array.isArray(value) ? value.map(canonical) : isObject(value) ? Object.keys(value).sort().reduce<Record<string, unknown>>((out, key) => { out[key] = canonical((value as Record<string, unknown>)[key]); return out; }, {}) : value;

/** 规范化定义的摘要：字段顺序有意义，对象键顺序无意义。 */
export function definitionDigest(definition: ContentModelDefinition): string {
    return createHash("sha256").update(JSON.stringify(canonical(definition))).digest("hex");
}

/** 候选字段是否可以进入公开投影。 */
export const publicFields = (definition: ContentModelDefinition): ContentFieldDefinition[] => selectPublicFields(definition.fields);

function incompatible(reason: string, path: string, details?: Record<string, unknown>): ManagedContentError {
    return conflict("CONTENT_INCOMPATIBLE_DEFINITION", `内容定义不兼容：${path} ${reason}`, { reason, path, ...details });
}

/**
 * 启用新候选前对照当前生效定义。只允许不会让已有记录失效、也不会扩大公开面的变化：
 * 新增可选字段、改标签/菜单/列表列/可筛选性、公开字段转私有、放宽长度和新增枚举选项。
 */
export function activationConflict(active: ContentModelDefinition | null, candidate: ContentModelDefinition): ManagedContentError | null {
    if (!active) return null;
    if (active.kind !== candidate.kind) return incompatible("不能更改单条/多条类型", "kind");
    const next = new Map(candidate.fields.map(item => [item.key, item] as const));
    for (const current of active.fields) {
        const replacement = next.get(current.key);
        const change = fieldChange(current, replacement);
        if (!replacement) return incompatible("不能删除或重命名字段", current.key, { field: current.key });
        if (change === "type") return incompatible("不能更改字段类型", current.key, { field: current.key });
        if (change === "localized") return incompatible("不能更改是否按语言区分", current.key, { field: current.key });
        if (change === "required") return incompatible("可选字段不能改为必填", current.key, { field: current.key });
        if (change === "exposed") {
            return conflict("CONTENT_FIELD_BECOMES_PUBLIC", `已有私有字段不能随定义更新直接公开：${current.key}`, { field: current.key });
        }
        if ((replacement.maxLength ?? 0) < (current.maxLength ?? 0)) return incompatible("不能收窄长度限制", current.key, { field: current.key });
        if (current.options) {
            const allowed = new Set((replacement.options ?? []).map(option => option.key));
            for (const option of current.options) {
                if (!allowed.has(option.key)) return incompatible("不能删除枚举选项", `${current.key}.${option.key}`, { field: current.key });
            }
        }
    }
    const added = addedRequiredField(active.fields, candidate.fields);
    if (added) {
        return conflict("CONTENT_NEW_FIELD_REQUIRED", `新增字段必须可选：${added.key}`, { field: added.key });
    }
    return null;
}

export function newRecordKey(): string {
    return `r-${createHash("sha256").update(`${Date.now()}:${Math.random()}`).digest("hex").slice(0, 16)}`;
}

export function assertRecordKey(recordKey: unknown, kind: "singleton" | "multiple"): string {
    if (kind === "singleton") {
        if (recordKey !== undefined && recordKey !== SINGLETON_RECORD_KEY) throw invalid("CONTENT_INPUT_INVALID", "单条模型不接受自定义记录键");
        return SINGLETON_RECORD_KEY;
    }
    if (recordKey === undefined) return newRecordKey();
    if (typeof recordKey !== "string" || !RECORD_KEY_RE.test(recordKey)) throw invalid("CONTENT_RECORD_KEY_INVALID", "记录键需为 1–100 位小写字母、数字、`-`、`.`");
    return recordKey;
}

const LINK_RE = /^https:\/\/[^\s/?#]+[^\s]*$/;
const SITE_PATH_RE = /^\/[^/\\\s][^\s\\]*$/;

function linkValue(text: string): boolean {
    return text.length <= TYPE_MAX_LENGTH.link && (LINK_RE.test(text) || SITE_PATH_RE.test(text) || text === "/");
}

type FieldIssue = [ContentFieldErrorCode, string];

export function referenceField(field: ContentFieldDefinition, mediaAsKey = false): ContentReferenceField {
    const type = field.type === "textarea" ? "text" : field.type === "select" ? "enum" : field.type;
    const maxLength = field.maxLength ?? TYPE_MAX_LENGTH[field.type];
    return {
        type, required: field.required, ...(maxLength > 0 && { maxLength }),
        ...(field.type === "select" && { options: field.options?.map(option => option.key) ?? [] }),
        ...(field.type === "link" && { httpsOnly: true }),
        ...(mediaAsKey && mediaKind(field.type) && { storage: "key" as const }),
    };
}

function authoringReference(field: ContentFieldDefinition, raw: ContentReferenceValue, allowed: boolean) {
    if (!allowed) return { value: null, issue: ["TYPE", "元数据引用需要正式内容库"] as FieldIssue };
    try {
        return { value: normalizeContentReferenceValue(raw, referenceField(field)) as ContentReferenceValue };
    } catch (error) {
        if (!(error instanceof InvalidMetadata)) throw error;
        return { value: null, issue: ["TYPE", error.message] as FieldIssue };
    }
}

function sharedIssue(fieldDef: ContentFieldDefinition, value: unknown): { value: ContentValue | null; issue?: FieldIssue } {
    if (value === null) {
        return fieldDef.required ? { value: null, issue: ["REQUIRED", "该字段必填"] } : { value: null };
    }
    switch (fieldDef.type) {
        case "text":
        case "textarea": {
            if (typeof value !== "string") return { value: null, issue: ["TYPE", "需为文本"] };
            const text = value.trim();
            if (!text) return fieldDef.required ? { value: null, issue: ["REQUIRED", "该字段必填"] } : { value: null };
            if (!matchesScalar(text, fieldDef.type, fieldDef.maxLength ?? TYPE_MAX_LENGTH[fieldDef.type])) return { value: null, issue: ["TOO_LONG", `超过 ${fieldDef.maxLength} 个字符`] };
            return { value: text };
        }
        case "link": {
            if (typeof value !== "string") return { value: null, issue: ["TYPE", "需为链接文本"] };
            const text = value.trim();
            if (!text) return fieldDef.required ? { value: null, issue: ["REQUIRED", "该字段必填"] } : { value: null };
            return linkValue(text) ? { value: text } : { value: null, issue: ["LINK", "需为 https 链接或站内路径"] };
        }
        case "boolean":
            return isBoolean(value) ? { value } : { value: null, issue: ["TYPE", "需为布尔值"] };
        case "number": {
            const parsed = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : NaN;
            return matchesScalar(parsed, "number") ? { value: parsed } : { value: null, issue: ["NUMBER", "需为有限数值"] };
        }
        case "select": {
            const text = typeof value === "string" ? value : "";
            return (fieldDef.options ?? []).some(option => option.key === text) ? { value: text } : { value: null, issue: ["OPTION", "不在声明的选项内"] };
        }
        case "date": {
            if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return { value: null, issue: ["DATE", "需为有效日期"] };
            const time = Date.parse(value);
            return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value ? { value } : { value: null, issue: ["DATE", "需为有效日期"] };
        }
        case "image":
        case "video":
        case "audio":
        case "file":
            return typeof value === "string" && value.length > 0 && value.length <= 1024 && !/[\x00-\x1f\x7f]/.test(value)
                ? { value } : { value: null, issue: ["MEDIA", "请选择有效的媒体文件"] };
        default:
            return { value: null, issue: ["TYPE", "不支持的类型"] };
    }
}

function localizedIssue(fieldDef: ContentFieldDefinition, value: unknown): { value: string | null; issue?: FieldIssue } {
    if (value === null || value === undefined) return { value: null };
    if (typeof value !== "string") return { value: null, issue: ["TYPE", "需为文本"] };
    if (mediaKind(fieldDef.type)) {
        const checked = sharedIssue(fieldDef, value);
        return { value: checked.value as string | null, issue: checked.issue };
    }
    const text = value.trim();
    if (!text) return { value: null };
    if (text.length > (fieldDef.maxLength ?? TYPE_MAX_LENGTH.text)) return { value: null, issue: ["TOO_LONG", `超过 ${fieldDef.maxLength} 个字符`] };
    return { value: text };
}

/**
 * 把一份字段补丁应用到现有值上，返回完整的记录值。
 * 省略 = 不改；显式 null / 空文本 = 清除，只允许清除可选值和非默认语言的译文。
 * 任何字段错误都会整体拒绝，不产生部分写入。
 */
export function applyRecordPatch(args: { definition: ContentModelDefinition; current: ContentValues | null; patch: unknown; locales: ContentLocales;
    allowReferences?: boolean }): { content: ContentValues; changed: boolean } {
    const { definition, locales } = args;
    const patch = args.patch;
    if (!isObject(patch)) throw invalid("CONTENT_INPUT_INVALID", "记录补丁必须是对象");
    for (const key of Object.keys(patch)) if (!["shared", "localized"].includes(key)) throw invalid("CONTENT_INPUT_INVALID", "记录补丁只接受 shared 与 localized");
    const fields = new Map(definition.fields.map(item => [item.key, item] as const));
    const issues: Record<string, ContentFieldErrorCode> = {};
    const messages: Record<string, string> = {};
    const fail = (key: string, issue: FieldIssue): void => { issues[key] = issue[0]; messages[key] = issue[1]; };
    const before = args.current ?? { shared: {}, localized: {} };
    const shared: Record<string, ContentAuthoringValue | null> = { ...before.shared };
    const localized: ContentValues["localized"] = {};
    for (const [locale, values] of Object.entries(before.localized)) localized[locale] = { ...values };
    let changed = Object.hasOwn(before, "references");

    if (patch.shared !== undefined) {
        if (!isObject(patch.shared)) throw invalid("CONTENT_INPUT_INVALID", "shared 必须是对象");
        for (const [key, raw] of Object.entries(patch.shared)) {
            const fieldDef = fields.get(key);
            if (!fieldDef) { fail(key, ["UNKNOWN_FIELD", "未声明的字段"]); continue; }
            if (fieldDef.localized) { fail(key, ["NOT_SHARED", "该字段按语言区分，请写入 localized"]); continue; }
            if (raw === undefined) continue;
            const checked = isContentReferenceValue(raw) ? authoringReference(fieldDef, raw, args.allowReferences === true) : sharedIssue(fieldDef, raw);
            if (checked.issue) fail(key, checked.issue);
            if (!isDeepStrictEqual(checked.value, shared[key]) && !(checked.value === null && shared[key] === undefined)) changed = true;
            if (checked.value === null) delete shared[key]; else shared[key] = checked.value;
        }
    }
    if (patch.localized !== undefined) {
        if (!isObject(patch.localized)) throw invalid("CONTENT_INPUT_INVALID", "localized 必须是按语言组织的对象");
        for (const [locale, values] of Object.entries(patch.localized)) {
            if (!locales.enabledLanguages.includes(locale)) { fail(`localized.${locale}`, ["LOCALE", "未启用的语言"]); continue; }
            if (!isObject(values)) throw invalid("CONTENT_INPUT_INVALID", `localized.${locale} 必须是对象`);
            const bucket = localized[locale] ?? (localized[locale] = {});
            for (const [key, raw] of Object.entries(values)) {
                const fieldDef = fields.get(key);
                if (!fieldDef) { fail(`localized.${locale}.${key}`, ["UNKNOWN_FIELD", "未声明的字段"]); continue; }
                if (!fieldDef.localized) { fail(`localized.${locale}.${key}`, ["NOT_LOCALIZED", "该字段是共享字段，请写入 shared"]); continue; }
                if (raw === undefined) continue;
                const checked = isContentReferenceValue(raw) ? authoringReference(fieldDef, raw, args.allowReferences === true) : localizedIssue(fieldDef, raw);
                if (checked.issue) fail(`localized.${locale}.${key}`, checked.issue);
                if (checked.value === null && fieldDef.required && locale === locales.defaultLanguage) fail(`localized.${locale}.${key}`, ["REQUIRED", "默认语言的必填字段不能清空"]);
                if (!isDeepStrictEqual(checked.value, bucket[key])) changed = true;
                if (checked.value === null) delete bucket[key]; else bucket[key] = checked.value;
            }
        }
    }
    for (const fieldDef of definition.fields) {
        if (!fieldDef.required) continue;
        if (!fieldDef.localized) {
            if (!Object.hasOwn(shared, fieldDef.key)) fail(fieldDef.key, ["REQUIRED", "该字段必填"]);
        } else if (!Object.hasOwn(localized[locales.defaultLanguage] ?? {}, fieldDef.key)) {
            fail(`localized.${locales.defaultLanguage}.${fieldDef.key}`, ["REQUIRED", "缺少默认语言的值"]);
        }
    }
    if (Object.keys(issues).length > 0) {
        throw new ManagedContentError(400, "CONTENT_FIELDS_INVALID", "内容值未通过校验", { fields: issues, details: { messages } });
    }
    return { content: { shared, localized }, changed };
}


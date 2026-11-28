/**
 * ContentEntriesSDK - 通用内容条目 SDK（公开只读，Browser / Node 同一份代码）
 *
 * 读的是「已启用、公开且可见」的生效值。缺失（未填写、被隐藏、未公开、应用已停用）
 * 是服务端给出的同一种结果：单条与列表都返回 null。真正的空列表是成功，返回
 * `{ items: [], nextCursor: null }`。其余失败——无效的筛选或语言、服务故障、响应形状不对——
 * 一律抛出，不降格成「没有内容」。
 *
 * 语言回退在服务端完成：`fieldLocales` 报告每个按语言字段实际取值的语言，共享字段没有标签。
 */
import type { HttpReader } from "@mosaic-base/shell";
import { convertMetadataValue, type MetadataScalar } from "@mosaic-base/site-contract";

/** `"site"` 或 `"app:<应用键>"` */
export type ContentEntriesScope = "site" | `app:${string}`;

export interface ContentEntriesTarget {
    /** 缺省 `"site"` */
    scope?: ContentEntriesScope;
    /** 模型键 */
    model: string;
    /** 内容语言；缺省由服务端取站点默认语言 */
    locale?: string;
}

export interface ContentEntriesListQuery extends ContentEntriesTarget {
    /** 共享可筛选枚举字段的取值：字段键 → 选项键 */
    filter?: Record<string, string>;
    /** 每页条数，1–50，缺省 20 */
    limit?: number;
    /** 上一页返回的 nextCursor；模型或筛选变化后游标失效，服务端返回 400 */
    cursor?: string;
}

/** 一份公开可见的取值。私有字段从不出现在 `data` 里。 */
export interface ContentEntry {
    data: Record<string, unknown>;
    fieldLocales: Record<string, string>;
}

export interface ContentRecordEntry extends ContentEntry {
    recordKey: string;
}

export interface ContentEntriesPage {
    items: ContentRecordEntry[];
    nextCursor: string | null;
}

interface ReadySingleton {
    status: "ready";
    data: Record<string, unknown>;
    fieldLocales: Record<string, string>;
}

interface ReadyList {
    status: "ready";
    items: Array<{ recordKey: string; data: Record<string, unknown>; fieldLocales: Record<string, string> }>;
    nextCursor: string | null;
}

type PublicResult = ReadySingleton | ReadyList | { status: "missing" };

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

const segment = (value: string): string => {
    if (typeof value !== "string" || !value) throw new Error("Content entry address requires a non-empty key");
    return encodeURIComponent(value);
};

function parseEntry(value: { data: unknown; fieldLocales: unknown }): ContentEntry {
    if (!isRecord(value.data) || !isRecord(value.fieldLocales) || !Object.values(value.fieldLocales).every(locale => typeof locale === "string")) {
        throw new Error("Invalid public content response");
    }
    return { data: value.data, fieldLocales: value.fieldLocales as Record<string, string> };
}

function parseList(value: ReadyList): ContentEntriesPage {
    if (!Array.isArray(value.items)) throw new Error("Invalid public content list response");
    return {
        items: value.items.map(item => {
            if (!item || typeof item.recordKey !== "string" || !item.recordKey) throw new Error("Invalid public content list response");
            return { recordKey: item.recordKey, ...parseEntry(item) };
        }),
        nextCursor: typeof value.nextCursor === "string" && value.nextCursor ? value.nextCursor : null,
    };
}

export class ContentEntriesSDK {
    constructor(private readonly httpService: HttpReader) {}

    private base(target: ContentEntriesTarget): string {
        const scope = target.scope ?? "site";
        return scope === "site"
            ? `/public/content/site/${segment(target.model)}`
            : `/public/content/app/${segment(scope.slice("app:".length))}/${segment(target.model)}`;
    }

    /** 单条模型的公开值；未填写、被隐藏、未公开或应用已停用时为 null。 */
    getSingleton(target: ContentEntriesTarget): Promise<ContentEntry | null> {
        return this.read(this.base(target), target.locale);
    }

    /** Shared metadata keeps its source types and reports the locale used by each field. */
    async getMetadata(key: string, options: { locale?: string; field?: string; as?: never } | { locale?: string; field: string; as: MetadataScalar } = {}): Promise<ContentEntry | null> {
        const entry = await this.read("/public/content/metadata/groups/" + segment(key), options.locale,
            options.field === undefined ? {} : { field: options.field });
        if (!entry || options.as === undefined) return entry;
        const value = convertMetadataValue(entry.data[options.field], options.as);
        return value === undefined ? null : { ...entry, data: { [options.field]: value } };
    }

    /** 多条模型里的一条公开可见记录；不存在与不可见是同一个结果 null。 */
    getRecord(target: ContentEntriesTarget & { recordKey: string }): Promise<ContentRecordEntry | null> {
        const { recordKey } = target;
        return this.read(`${this.base(target)}/records/${segment(recordKey)}`, target.locale).then(entry =>
            entry ? { recordKey, ...entry } : null,
        );
    }

    /** 多条模型的公开可见记录：服务端先按共享枚举筛选，再按记录键稳定分页。 */
    async list(query: ContentEntriesListQuery): Promise<ContentEntriesPage | null> {
        const params: Record<string, unknown> = {};
        for (const [key, value] of Object.entries(query.filter ?? {})) {
            if (typeof value !== "string") throw new Error("Content entry filters must map a field key to an option key");
            params[key] = value;
        }
        if (query.limit !== undefined) params.limit = query.limit;
        if (query.cursor) params.cursor = query.cursor;
        const result = await this.fetch(`${this.base(query)}/records`, query.locale, params);
        return result.status === "missing" ? null : parseList(result as ReadyList);
    }

    private read(path: string, locale?: string, params?: Record<string, unknown>): Promise<ContentEntry | null> {
        return this.fetch(path, locale, params).then(result => {
            if (result.status === "missing") return null;
            if (!("data" in result) || !isRecord(result.data)) throw new Error("Invalid public content response");
            return parseEntry(result);
        });
    }

    private async fetch(path: string, locale: string | undefined, extra: Record<string, unknown> = {}): Promise<PublicResult> {
        const params = { ...extra, ...(locale ? { locale } : {}) };
        try {
            const response = await this.httpService.get<{ code?: number; data?: PublicResult }>(path, { params });
            if (response?.code !== 200 || !response.data || typeof response.data.status !== "string") {
                throw Object.assign(new Error("Invalid public content response envelope"), { status: 502 });
            }
            return response.data;
        } catch (error) {
            // 404 只出现在路由不存在（试点未启用）时；已启用时缺失由服务端收敛为 missing。
            if ((error as { status?: number })?.status === 404) return { status: "missing" };
            throw error;
        }
    }
}

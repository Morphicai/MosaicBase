import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { canonicalLanguageTag, isContentReferenceValue, safeSiteUrl, SiteConfig, type ContentReferenceField, type ContentReferenceValue } from "@mosaic-base/site-contract";
import { ContentEngine, ContentTransaction } from "../content-engine/content-engine.service";
import { HOME_COPY } from "../content-engine/native-content-models";
import { articleMediaUrls, cleanArticleHtml } from "../article/utils/content-safety";
import { FileCatalog } from "../oss/file-catalog.service";
import { SiteService } from "../site/site.service";
import { MetadataService } from "../metadata/metadata.service";
import { normalizeContentReferenceValue, referencesForValue } from "../metadata/content-reference-values";
import { InvalidMetadata } from "../metadata/metadata-values";

export const HOME_COPY_COLLECTION = "dynamic-content";
const HOME_TEXT_KEY = /^home\.(hero\.(title|subtitle|ctaLabel)|highlights\.[1-4]\.(title|description))$/;
const collection = { collection: HOME_COPY, depth: 0, overrideAccess: true };

interface HomeText {
    id: number;
    key: string;
    language: string;
    value: string;
    metadataReference?: EditValue | null;
}

type HomeCopyKind = "text" | "url" | "html" | "image";
type PublicValue = string | { type: Exclude<HomeCopyKind, "text">; value: string };
type EditValue = string | ContentReferenceValue;
type Policy = Pick<SiteConfig, "defaultLanguage" | "enabledLanguages">;

function fieldFor(kind: HomeCopyKind): ContentReferenceField {
    switch (kind) {
        case "text": return { type: "text", maxLength: 1000, required: true };
        case "url": return { type: "link", maxLength: 500, required: true };
        case "image": return { type: "image", storage: "url", maxLength: 500, required: true };
        case "html": return { type: "richText", maxLength: 65536, required: true };
    }
}

@Injectable()
export class PayloadHomeCopy {
    constructor(private readonly engine: ContentEngine, private readonly site: SiteService, private readonly catalog: FileCatalog,
        private readonly metadata: MetadataService) {}

    get enabled(): boolean {
        return this.engine.enabled;
    }

    private kind(key: string): HomeCopyKind | undefined {
        if (HOME_TEXT_KEY.test(key)) return "text";
        if (!this.engine.supportsTransactions) return undefined;
        if (key === "home.hero.ctaHref") return "url";
        if (key === "home.intro.html") return "html";
        if (key === "home.hero.image") return "image";
    }

    private project(kind: HomeCopyKind, key: string, value: string): PublicValue {
        if (kind === "html") return { type: kind, value: cleanArticleHtml(value) };
        if (kind === "url" || kind === "image") return { type: kind, value: safeSiteUrl(value, key, kind === "image") };
        return value;
    }

    private languages(requested: unknown, { defaultLanguage, enabledLanguages }: Policy) {
        const language = requested === undefined ? defaultLanguage : canonicalLanguageTag(requested);
        if (!language || !enabledLanguages.includes(language)) throw new BadRequestException("CONTENT_LANGUAGE_NOT_ENABLED");
        return { language, defaultLanguage };
    }

    private async find(key: string, language: string, req?: ContentTransaction): Promise<HomeText | undefined> {
        const { docs } = await this.engine.localApi().find<HomeText>({
            ...collection,
            where: { and: [{ key: { equals: key } }, { language: { equals: language } }] },
            limit: 1,
            req,
        });
        return docs[0];
    }

    async read(key: string, requested?: string): Promise<PublicValue> {
        return this.readContext(async (policy, req) => {
            const { language, defaultLanguage } = this.languages(requested, policy);
            const kind = this.kind(key);
            if (kind) {
                const row = await this.find(key, language, req) ?? (language !== defaultLanguage ? await this.find(key, defaultLanguage, req) : undefined);
                if (row) {
                    const [item] = await this.publicRows([row], policy, req);
                    if (item) return item.value;
                }
            }
            throw new NotFoundException(`字典项不存在: ${HOME_COPY_COLLECTION}.${key}`);
        });
    }

    private async rows(language: string, defaultLanguage: string, req?: ContentTransaction) {
        const api = this.engine.localApi();
        const { docs } = await api.find<HomeText>({
            ...collection, req,
            where: { language: { in: language === defaultLanguage ? [language] : [language, defaultLanguage] } },
            pagination: false,
        });
        const values = new Map<string, HomeText>();
        for (const row of docs) {
            if (this.kind(row.key) && (!values.has(row.key) || row.language === language)) values.set(row.key, row);
        }
        return [...values.values()].sort((left, right) => left.key.localeCompare(right.key));
    }

    private async publicRows(rows: HomeText[], policy: Policy, req?: ContentTransaction) {
        const references = rows.filter(row => row.metadataReference);
        const resolved = references.length ? await this.metadata.resolveContentPlans(references.map(row => ({
            fields: { value: fieldFor(this.kind(row.key)) }, values: { value: row.metadataReference }, locale: row.language,
        })), req, policy) : [];
        const values = new Map(references.map((row, index) => [row.key, resolved[index].data.value]));
        return rows.flatMap(row => {
            const value = row.metadataReference ? values.get(row.key) : row.value;
            return typeof value === "string" ? [{ key: row.key, value: this.project(this.kind(row.key), row.key, value), sortOrder: 0 }] : [];
        });
    }

    list(requested: string | undefined, publicRead: true): Promise<Array<{ key: string; value: PublicValue; sortOrder: number }>>;
    list(requested?: string): Promise<Array<{ key: string; value: EditValue; sortOrder: number }>>;
    async list(requested?: string, publicRead = false) {
        return this.readContext(async (policy, req) => {
            const { language, defaultLanguage } = this.languages(requested, policy);
            const rows = await this.rows(language, publicRead ? defaultLanguage : language, req);
            return publicRead ? this.publicRows(rows, policy, req) :
                rows.map(row => ({ key: row.key, value: row.metadataReference ?? row.value, sortOrder: 0 }));
        });
    }

    private async readContext<T>(work: (policy: Policy, req?: ContentTransaction) => Promise<T>): Promise<T> {
        if (!this.engine.supportsTransactions) return work(await this.site.get());
        return this.engine.transaction(async req => work(await this.site.readContentPolicy(req), req), true);
    }

    private async edit<T>(requested: string | undefined,
        work: (language: string, policy: Policy, req?: ContentTransaction) => Promise<T>): Promise<T> {
        if (!this.engine.supportsTransactions) {
            const policy = await this.site.get();
            return work(this.languages(requested, policy).language, policy);
        }
        return this.engine.transaction(async req => {
            const policy = await this.site.lockContentPolicy(req);
            return work(this.languages(requested, policy).language, policy, req);
        });
    }

    private validate(kind: HomeCopyKind, key: string, raw: unknown) {
        const { maxLength } = fieldFor(kind);
        if (typeof raw !== "string" || !raw.trim() || Buffer.byteLength(raw, "utf8") > maxLength) {
            throw new BadRequestException("CONTENT_COPY_TEXT_REQUIRED");
        }
        try {
            const result = this.project(kind, key, raw);
            const value = typeof result === "string" ? result : result.value;
            if (value.trim()) return value;
        } catch {}
        throw new BadRequestException("CONTENT_COPY_VALUE_INVALID");
    }

    async write(key: string, input: unknown, requested?: string): Promise<{ key: string; value: EditValue }> {
        const api = this.engine.localApi();
        const raw = input && typeof input === "object" && !Array.isArray(input) &&
            Object.keys(input).length === 1 ? (input as { value?: unknown }).value : undefined;
        const kind = this.kind(key);
        if (!kind) throw new BadRequestException("CONTENT_COPY_TEXT_REQUIRED");
        const field = fieldFor(kind);
        let reference: EditValue | undefined;
        try {
            const normalized = normalizeContentReferenceValue(raw, field);
            if (isContentReferenceValue(normalized)) reference = normalized;
            if (kind === "html" && typeof normalized === "string" && referencesForValue(normalized, field).length) {
                if (Buffer.byteLength(normalized, "utf8") > field.maxLength) throw new InvalidMetadata("Rich text is too long");
                reference = cleanArticleHtml(normalized, "preserve");
            }
        } catch (error) {
            if (!(error instanceof InvalidMetadata)) throw error;
            throw new BadRequestException({ code: "CONTENT_COPY_VALUE_INVALID", path: key, message: error.message });
        }
        if (reference && !this.metadata.available) throw new BadRequestException("CONTENT_REFERENCE_UNAVAILABLE");
        try {
            return await this.edit(requested, async (language, policy, req) => {
                const consumer = `home-copy/${language}:${key}`;
                let value: string;
                if (reference) {
                    const fields = { value: field };
                    const values = { value: reference };
                    const [resolved] = await this.metadata.trackContentValues(consumer, [{ fields, values, locale: language }], req, policy);
                    value = this.validate(kind, key, resolved.data.value);
                } else {
                    value = this.validate(kind, key, raw);
                    if (req) await this.metadata.clearContentValues(consumer, req);
                }
                if (req && kind !== "text") {
                    const directHtml = typeof reference === "string" ? reference : reference ? "" : value;
                    await this.catalog.replaceContentReferences(req, { kind: "home-copy", key: `${language}:${key}` },
                        kind === "html" ? articleMediaUrls(directHtml) : reference ? [] : [value],
                        kind === "html" ? articleMediaUrls(directHtml, [], true) : kind === "image" && !reference ? [value] : []);
                }
                const row = await this.find(key, language, req);
                const args = { ...collection, req, data: { key, language, value, ...(req && { metadataReference: reference ?? null }) } };
                const saved = row ? await api.update<HomeText>({ ...args, id: row.id }) : await api.create<HomeText>(args);
                return { key: saved.key, value: saved.metadataReference ?? saved.value };
            });
        } catch (error) {
            const code = error?.cause?.code ?? error?.code;
            const unique = error?.data?.errors?.some(field => field.tableName === "mosaic_home_copy");
            if (unique || code === "23505" || code === "SQLITE_CONSTRAINT_UNIQUE") throw new ConflictException("CONTENT_COPY_CONFLICT");
            throw error;
        }
    }

    async remove(key: string, requested?: string): Promise<void> {
        const api = this.engine.localApi();
        const kind = this.kind(key);
        if (!kind) throw new NotFoundException("CONTENT_COPY_NOT_FOUND");
        await this.edit(requested, async (language, _policy, req) => {
            if (req) await this.metadata.clearContentValues(`home-copy/${language}:${key}`, req);
            if (req && kind !== "text") await this.catalog.removeContentReferences(req, { kind: "home-copy", key: `${language}:${key}` });
            const row = await this.find(key, language, req);
            if (row) await api.delete({ ...collection, req, id: row.id });
        });
    }
}

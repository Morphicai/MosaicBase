import { BadRequestException, ConflictException, GoneException, Injectable, NotFoundException } from "@nestjs/common";
import { canonicalLanguageTag, safeSiteUrl, SiteConfig } from "@mosaic-base/site-contract";
import { createHash } from "node:crypto";
import { ContentEngine, ContentTransaction } from "../content-engine/content-engine.service";
import { PROMOTIONS, PROMOTION_VERSIONS } from "../content-engine/promotion-model";
import { articleMediaUrls, cleanArticleHtml } from "../article/utils/content-safety";
import { FileCatalog } from "../oss/file-catalog.service";
import { SiteService } from "../site/site.service";
import { MetadataService } from "../metadata/metadata.service";
import { nativeReferences } from "../content-engine/native-field-references";
import { promotionDisplay, promotionReferenceFields, type PromotionContent } from "./promotion-field-references";

type Policy = Pick<SiteConfig, "defaultLanguage" | "enabledLanguages">;
type Promotion = { id: number; key: string; revision: number; draftVersion?: number; publishedVersion?: number };
type Version = { id: number; promotion: number; content: PromotionContent };
export type PromotionPin = { key: string; version: number; language: string; metadata?: string };
const keyPattern = /^[a-z][a-z0-9-]{1,78}[a-z0-9]$/;

function object(value: unknown, fields: string[]) {
    if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).some(field => !fields.includes(field))) {
        throw new BadRequestException("PROMOTION_FIELDS_INVALID");
    }
    return value as Record<string, unknown>;
}

function line(value: unknown, limit: number) {
    if (value === undefined || value === "") return undefined;
    if (typeof value !== "string" || Buffer.byteLength(value, "utf8") > limit) throw new BadRequestException("PROMOTION_FIELDS_INVALID");
    return value.trim() || undefined;
}

function validateContent(input: unknown, site: Policy): PromotionContent {
    const { actionHref, note, translations, metadataReferences } = object(input, ["actionHref", "note", "translations", "metadataReferences"]);
    const href = line(actionHref, 500);
    const localized = Object.entries(object(translations, site.enabledLanguages)).map(([language, value]) => {
        const fields = object(value, ["title", "body", "actionLabel"]);
        const body = line(fields.body, 65536);
        return [language, { title: line(fields.title, 500), body: body && cleanArticleHtml(body, "preserve"), actionLabel: line(fields.actionLabel, 200) }] as const;
    });
    const refs = nativeReferences(metadataReferences, promotionReferenceFields(site.enabledLanguages));
    try {
        return { actionHref: href && safeSiteUrl(href, "actionHref"), note: line(note, 3000),
            translations: Object.fromEntries(localized), ...(refs && { metadataReferences: refs }) };
    } catch {
        throw new BadRequestException("PROMOTION_LINK_INVALID");
    }
}

@Injectable()
export class PromotionService {
    constructor(private readonly engine: ContentEngine, private readonly site: SiteService, private readonly media: FileCatalog,
        private readonly metadata: MetadataService) {}

    private requireAvailable() {
        if (!this.engine.supportsTransactions) throw new NotFoundException("PROMOTIONS_UNAVAILABLE");
    }

    private async lookup(key: string, req: ContentTransaction): Promise<Promotion | undefined> {
        if (!keyPattern.test(key)) throw new BadRequestException("PROMOTION_KEY_INVALID");
        const { docs } = await this.engine.localApi().find<Promotion>({
            collection: PROMOTIONS, req, depth: 0, limit: 1, where: { key: { equals: key } },
        });
        return docs[0];
    }

    private async version(promotion: Promotion, id: number, req: ContentTransaction): Promise<Version> {
        const { docs } = await this.engine.localApi().find<Version>({
            collection: PROMOTION_VERSIONS, req, depth: 0, limit: 1,
            where: { and: [{ id: { equals: id } }, { promotion: { equals: promotion.id } }] },
        });
        if (!docs[0]) throw new GoneException("PROMOTION_VERSION_MISSING");
        return docs[0];
    }

    async list() {
        this.requireAvailable();
        const { docs } = await this.engine.localApi().find<Promotion>({ collection: PROMOTIONS, depth: 0, pagination: false, sort: "key" });
        return docs.map(({ key, revision, draftVersion, publishedVersion }) => ({ key, revision, draftVersion, publishedVersion }));
    }

    async read(key: string) {
        this.requireAvailable();
        return this.engine.transaction(async req => {
            const row = await this.lookup(key, req);
            if (!row) throw new NotFoundException("PROMOTION_MISSING");
            return { ...row, content: (await this.version(row, row.draftVersion, req)).content };
        }, true);
    }

    async write(operation: "draft" | "publish" | "withdraw", key: string, raw: unknown, actor: string) {
        this.requireAvailable();
        if (!keyPattern.test(key)) throw new BadRequestException("PROMOTION_KEY_INVALID");
        const input = object(raw, ["revision", "commandId", ...(operation === "draft" ? ["content"] : operation === "publish" ? ["version"] : [])]);
        const { commandId, revision } = input;
        if (typeof commandId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(commandId) ||
            typeof revision !== "number" || !Number.isSafeInteger(revision) || revision < 0) throw new BadRequestException("PROMOTION_COMMAND_INVALID");
        const fingerprint = createHash("sha256").update(JSON.stringify([operation, key, input])).digest("hex");
        const replay = async (req: ContentTransaction) => {
            const [receipt] = await this.engine.queryTransaction<{ fingerprint: string; result: Promotion }>(req,
                "SELECT fingerprint, result FROM mosaic_promotion_commands WHERE actor = $1 AND command_id = $2", [actor, commandId]);
            if (receipt && receipt.fingerprint !== fingerprint) throw new ConflictException("PROMOTION_COMMAND_CONFLICT");
            return receipt?.result;
        };
        try {
            return await this.engine.transaction(async req => {
                const site = await this.site.lockContentPolicy(req);
                const saved = await replay(req);
                if (saved) return saved;
                if (operation === "draft") await this.media.lockContentReferences(req);
                let row = await this.lookup(key, req);
                if ((row?.revision ?? 0) !== revision || (!row && operation !== "draft")) throw new ConflictException("PROMOTION_REVISION_CONFLICT");
                const api = this.engine.localApi();
                const data: Partial<Promotion> = { revision: revision + 1 };
                let content: PromotionContent | undefined;
                if (operation === "draft") {
                    content = validateContent(input.content, site);
                    if (row?.draftVersion) {
                        const previous = (await this.version(row, row.draftVersion, req)).content;
                        if (content.metadataReferences === undefined) content.metadataReferences = previous.metadataReferences;
                        for (const [locale, value] of Object.entries(previous.translations)) {
                            if (site.enabledLanguages.includes(locale)) continue;
                            content.translations[locale] = value;
                        }
                        for (const [path, reference] of Object.entries(previous.metadataReferences ?? {})) {
                            const [, locale] = path.split(".");
                            if (locale && !site.enabledLanguages.includes(locale)) (content.metadataReferences ??= {})[path] = reference;
                        }
                    }
                    for (const translation of Object.values(content.translations)) {
                        await this.metadata.checkArticle(translation.body ?? "");
                    }
                    if (!row) row = await api.create<Promotion>({ collection: PROMOTIONS, depth: 0, req, data: { key, revision: 0 } });
                    const version = await api.create<Version>({ collection: PROMOTION_VERSIONS, depth: 0, req, data: { promotion: row.id, content } });
                    const translations = Object.values(content.translations);
                    await this.media.replaceContentReferences(req, { kind: "promotion-version", key: String(version.id) },
                        [...translations.flatMap(value => articleMediaUrls(value.body || "")), ...(content.actionHref ? [content.actionHref] : [])],
                        translations.flatMap(value => articleMediaUrls(value.body || "", [], true)));
                    data.draftVersion = version.id;
                } else if (operation === "publish") {
                    if (input.version !== row.draftVersion) throw new ConflictException("PROMOTION_VERSION_CONFLICT");
                    const { content } = await this.version(row, row.draftVersion, req);
                    if (!promotionDisplay(content, site.defaultLanguage).complete) throw new BadRequestException("PROMOTION_DEFAULT_LANGUAGE_REQUIRED");
                    const locales = new Set([...site.enabledLanguages, ...Object.keys(content.translations),
                        ...Object.keys(content.metadataReferences ?? {}).filter(path => path.startsWith("translations.")).map(path => path.split(".")[1])]);
                    const active = [...locales].map(locale => promotionDisplay(content, locale)).filter(value => value.complete);
                    await this.metadata.trackContentValues(`promotions/${key}`, active.map(value => value.plan), req, site);
                    data.publishedVersion = row.draftVersion;
                } else {
                    await this.metadata.clearContentValues(`promotions/${key}`, req);
                    data.publishedVersion = null;
                }
                const updated = await api.update<Promotion>({ collection: PROMOTIONS, id: row.id, req, depth: 0, data });
                const result = content ? { ...updated, content } : updated;
                await this.engine.queryTransaction(req,
                    "INSERT INTO mosaic_promotion_commands(actor, command_id, fingerprint, result) VALUES ($1, $2, $3, $4)",
                    [actor, commandId, fingerprint, JSON.stringify(result)]);
                return result;
            });
        } catch (error) {
            if (error instanceof BadRequestException || error instanceof ConflictException || error instanceof NotFoundException) throw error;
            const saved = await this.engine.transaction(replay).catch(() => undefined);
            if (saved) return saved;
            throw error;
        }
    }

    async assertReference(key: string, req: ContentTransaction) {
        if (!await this.lookup(key, req)) throw new BadRequestException("PROMOTION_REFERENCE_INVALID");
    }

    async pin(key: string, language: string, site: Policy, req: ContentTransaction): Promise<PromotionPin | null> {
        const row = await this.lookup(key, req);
        if (!row?.publishedVersion) return null;
        const version = await this.version(row, row.publishedVersion, req);
        const complete = (locale: string) => site.enabledLanguages.includes(locale) && promotionDisplay(version.content, locale).complete;
        const selected = complete(language) ? language : complete(site.defaultLanguage) ? site.defaultLanguage : null;
        return selected ? { key, version: version.id, language: selected } : null;
    }

    async pinForPreview(pin: PromotionPin, site: Policy, req: ContentTransaction, subject: string): Promise<PromotionPin> {
        const row = await this.lookup(pin.key, req);
        if (!row) throw new GoneException("PROMOTION_MISSING");
        const { content } = await this.version(row, pin.version, req);
        const { plan } = promotionDisplay(content, pin.language);
        const id = await this.metadata.pinContentValues(`promotions/${pin.key}`, plan.fields, plan.values, { locale: pin.language, policy: site }, subject, req);
        return { ...pin, ...(id && { metadata: id }) };
    }

    async project(pin: PromotionPin | null, site: Policy, req: ContentTransaction, previewSubject?: string) {
        if (!pin) return null;
        const row = await this.lookup(pin.key, req);
        if (!row) throw new GoneException("PROMOTION_MISSING");
        if (!site.enabledLanguages.includes(pin.language)) return null;
        const { content } = await this.version(row, pin.version, req);
        const { plan, project } = promotionDisplay(content, pin.language);
        const result = previewSubject && pin.metadata
            ? await this.metadata.readContentValuePreview(pin.metadata, previewSubject, req)
            : await this.metadata.resolveContentValues(plan.fields, plan.values, { locale: pin.language, policy: site }, req);
        return project(result.data);
    }

    async homeReference(req: ContentTransaction) {
        const [row] = await this.engine.queryTransaction<{ key: string }>(req, "SELECT promotion_key AS key FROM mosaic_home_promotion WHERE id = 1");
        return row?.key ?? null;
    }

    async readHome() {
        this.requireAvailable();
        return this.engine.transaction(async req => ({ key: await this.homeReference(req) }), true);
    }

    async bindHome(raw: unknown) {
        this.requireAvailable();
        const { key } = object(raw, ["key"]);
        if (key !== null && typeof key !== "string") throw new BadRequestException("PROMOTION_KEY_INVALID");
        return this.engine.transaction(async req => {
            if (typeof key === "string") await this.assertReference(key, req);
            await this.engine.queryTransaction(req, "INSERT INTO mosaic_home_promotion(id, promotion_key) VALUES (1, $1) ON CONFLICT (id) DO UPDATE SET promotion_key = EXCLUDED.promotion_key", [key]);
            return { key };
        });
    }

    async publicHome(requested?: string) {
        this.requireAvailable();
        return this.engine.transaction(async req => {
            const site = await this.site.readContentPolicy(req);
            const language = requested === undefined ? site.defaultLanguage : canonicalLanguageTag(requested);
            if (!language || !site.enabledLanguages.includes(language)) throw new BadRequestException("PROMOTION_LANGUAGE_INVALID");
            const key = await this.homeReference(req);
            return key ? this.project(await this.pin(key, language, site, req), site, req) : null;
        }, true);
    }
}

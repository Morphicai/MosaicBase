import { BadRequestException, ConflictException, Injectable, NotFoundException, Optional, ServiceUnavailableException } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { Repository } from "typeorm";
import { setTimeout as pause } from "timers/promises";
import { canonicalLanguageTag, PUBLIC_SITE_NAMESPACE, publicSiteCopy } from "@mosaic-base/site-contract";
import { configurationDigest, issueConfigurationConfirmation, verifyConfigurationConfirmation } from "../../shared/utils/configuration-confirmation";
import { I18nEntryEntity } from "./entities/i18n-entry.entity";
import { ContentEngine } from "../content-engine/content-engine.service";
import { MetadataService } from "../metadata/metadata.service";
import { SiteService } from "../site/site.service";
import { applySystemExtensions, type ExtensionState, type ExtensionValues } from "../content-engine/system-content-models";
import { I18nStore, isDuplicateKey, NamespaceRace, PayloadI18nStore, TypeOrmI18nStore } from "./i18n-store";
import { ConfirmI18nImportDto, CreateI18nEntryDto, I18nRevisionDto, UpdateI18nEntryDto, WriteI18nTranslationDto } from "./i18n.dto";
import { calculateImport, EntryValues, hasTranslation, I18N_KEY, I18N_NAMESPACE, ImportInput, normalizeEntry, normalizeImport, normalizeTranslation } from "./i18n-import";

export const DEFAULT_LOCALE = "zh-CN";

@Injectable()
export class I18nService {
    private readonly store: I18nStore;

    constructor(@InjectRepository(I18nEntryEntity) repo: Repository<I18nEntryEntity>, @Optional() engine?: ContentEngine,
        @Optional() private readonly metadata?: MetadataService, @Optional() private readonly site?: SiteService) {
        this.store = engine?.supportsTransactions ? new PayloadI18nStore(engine, metadata && site ? { metadata, site } : undefined) : new TypeOrmI18nStore(repo);
    }

    async listNamespaces(): Promise<{ namespace: string; count: number; locales: string[]; contentRevision: number }[]> {
        const { list } = await this.store.entries();
        const grouped = new Map<string, { count: number; locales: Set<string> }>();
        for (const entry of list) {
            const group = grouped.get(entry.namespace) ?? { count: 0, locales: new Set<string>() };
            group.count++;
            for (const locale of Object.keys(entry.translations || {})) group.locales.add(locale);
            grouped.set(entry.namespace, group);
        }
        const namespaces = [...grouped.keys()].sort();
        const revisions = await this.store.namespaceRevisions(namespaces);
        return namespaces.map(namespace => ({ namespace, count: grouped.get(namespace).count, contentRevision: revisions.get(namespace) ?? 0,
            locales: [...grouped.get(namespace).locales].sort() }));
    }
    private async revision(namespace: string, store = this.store): Promise<number> {
        return (await store.namespaceRevisions([namespace])).get(namespace) ?? 0;
    }
    async listEntries(namespace: string, page = 1, pageSize = 50, keyword?: string) {
        if (typeof namespace !== "string" || !I18N_NAMESPACE.test(namespace)) throw new BadRequestException("I18N_NAMESPACE_INVALID");
        if (!Number.isInteger(page) || page < 1 || !Number.isInteger(pageSize) || pageSize < 1 || pageSize > 200) throw new BadRequestException("I18N_PAGINATION_INVALID");
        const namespaceRevision = await this.revision(namespace), kw = keyword?.trim();
        if (!kw) {
            const { list, total } = await this.store.entries({ namespace }, { page, pageSize });
            return { list, total, page, pageSize, namespaceRevision };
        }
        const { rows, messages } = await this.readTranslations(namespace);
        const lower = kw.toLowerCase();
        const filtered = rows.filter(row => row.key.toLowerCase().includes(lower) || Object.values(messages.get(row.key) ?? {}).some(value => value.toLowerCase().includes(lower)));
        filtered.sort((a, b) => a.key.localeCompare(b.key));
        return { list: filtered.slice((page - 1) * pageSize, page * pageSize), total: filtered.length, page, pageSize, namespaceRevision };
    }
    private only(input: unknown, allowed: string[]): void {
        if (!input || typeof input !== "object" || Array.isArray(input) || Object.keys(input).some(key => !allowed.includes(key))) throw new BadRequestException("I18N_INPUT_INVALID");
    }
    private assertReferenceAvailability(values: EntryValues["translations"]) {
        if (!this.metadata?.available && Object.values(values).some(value => typeof value !== "string")) {
            throw new BadRequestException("CONTENT_REFERENCE_UNAVAILABLE");
        }
    }
    private expected(value: unknown): asserts value is number {
        if (!Number.isSafeInteger(value) || Number(value) < 1 || Number(value) >= 2147483647) throw new BadRequestException("I18N_REVISION_REQUIRED");
    }
    async findEntry(id: string): Promise<I18nEntryEntity> {
        if (typeof id !== "string" || !/^[1-9][0-9]{0,19}$/.test(id)) throw new BadRequestException("I18N_ENTRY_ID_INVALID");
        const [row] = (await this.store.entries({ id })).list;
        if (!row) throw new NotFoundException("I18N_ENTRY_NOT_FOUND");
        return row;
    }
    private checkRow(row: I18nEntryEntity | undefined, expectedRevision: number): asserts row is I18nEntryEntity {
        if (!row) throw new NotFoundException("I18N_ENTRY_NOT_FOUND");
        if (row.rowRevision !== expectedRevision) throw new ConflictException("I18N_REVISION_CONFLICT");
    }
    private async saveRow(store: I18nStore, row: I18nEntryEntity, values: EntryValues & { extensions?: ExtensionValues | null }): Promise<I18nEntryEntity> {
        const updated = await store.update(row, values);
        if (!updated) throw new ConflictException("I18N_REVISION_CONFLICT");
        return updated;
    }
    private async mutate<T>(namespace: string, work: (store: I18nStore, revision: number, extensions?: ExtensionState) => Promise<{ value: T; changed: boolean }>, expectedNamespaceRevision?: number, modifyExtensions = false): Promise<{ value: T; namespaceRevision: number }> {
        for (let attempt = 0; attempt < 8; attempt++) {
            try {
                return await this.store.transaction(async store => {
                    const extensions = modifyExtensions ? await store.extensionFields?.() : undefined;
                    if (modifyExtensions && !extensions) throw new BadRequestException("CONTENT_EXTENSIONS_UNAVAILABLE");
                    await store.ensureNamespace(namespace);
                    const base = await this.revision(namespace, store);
                    if (expectedNamespaceRevision !== undefined && base !== expectedNamespaceRevision) throw new ConflictException("I18N_NAMESPACE_REVISION_CONFLICT");
                    if (base >= 2147483646) throw new ServiceUnavailableException("I18N_NAMESPACE_REVISION_EXHAUSTED");
                    if (!await store.setNamespaceRevision(namespace, base, base + 1)) throw new NamespaceRace();
                    const result = await work(store, base, extensions);
                    if (!result.changed && !await store.setNamespaceRevision(namespace, base + 1, base)) throw new NamespaceRace();
                    return { value: result.value, namespaceRevision: base + (result.changed ? 1 : 0) };
                });
            } catch (error) {
                const code = error?.driverError?.code ?? error?.cause?.code ?? error?.code;
                if (error instanceof NamespaceRace || ["SQLITE_BUSY", "SQLITE_BUSY_SNAPSHOT", "ER_LOCK_DEADLOCK", "ER_LOCK_WAIT_TIMEOUT", "40001", "40P01"].includes(code)) { await pause(5 * (attempt + 1)); continue; }
                if (isDuplicateKey(error)) throw new ConflictException("I18N_KEY_EXISTS");
                throw error;
            }
        }
        throw new ServiceUnavailableException("I18N_NAMESPACE_BUSY");
    }
    async create(dto: CreateI18nEntryDto): Promise<I18nEntryEntity> {
        this.only(dto, ["namespace", "key", "translations", "remark", "extensions", "expectedDefinitionRevision"]);
        const values = normalizeEntry(dto.namespace, dto.key, dto.translations, dto.remark);
        this.assertReferenceAvailability(values.translations);
        return (await this.mutate(dto.namespace, async (store, _revision, schema) => {
            if ((await store.entries({ namespace: dto.namespace, key: dto.key })).list.length) throw new ConflictException("I18N_KEY_EXISTS");
            const value = await store.insert(dto.namespace, dto.key, schema ? { ...values, extensions: applySystemExtensions(schema, dto) } : values);
            return { value, changed: true };
        }, undefined, dto.extensions !== undefined)).value;
    }
    async update(id: string, dto: UpdateI18nEntryDto): Promise<I18nEntryEntity> {
        this.only(dto, ["expectedRevision", "translations", "remark", "extensions", "expectedDefinitionRevision"]); this.expected(dto.expectedRevision);
        const original = await this.findEntry(id);
        return (await this.mutate(original.namespace, async (store, _revision, schema) => {
            const [row] = (await store.entries({ id })).list; this.checkRow(row, dto.expectedRevision);
            const values = normalizeEntry(row.namespace, row.key, dto.translations === undefined ? row.translations : dto.translations, dto.remark === undefined ? row.remark : dto.remark);
            this.assertReferenceAvailability(values.translations);
            const extensions = schema ? applySystemExtensions(schema, dto, row.extensions) : undefined;
            const changed = configurationDigest(values) !== configurationDigest({ translations: row.translations, remark: row.remark })
                || (schema && configurationDigest(extensions) !== configurationDigest(row.extensions ?? null));
            const next = schema ? { ...values, extensions } : values;
            return { value: changed ? await this.saveRow(store, row, next) : row, changed: !!changed };
        }, undefined, dto.extensions !== undefined)).value;
    }
    async remove(id: string, input: I18nRevisionDto): Promise<void> {
        this.only(input, ["expectedRevision"]);
        const { expectedRevision } = input; this.expected(expectedRevision);
        const original = await this.findEntry(id);
        await this.mutate(original.namespace, async store => {
            const [row] = (await store.entries({ id })).list; this.checkRow(row, expectedRevision);
            if (!await store.remove(row)) throw new ConflictException("I18N_REVISION_CONFLICT");
            return { value: undefined, changed: true };
        });
    }
    async listMissing(namespace: string, languageTag: string) {
        const locale = canonicalLanguageTag(languageTag);
        if (typeof namespace !== "string" || !I18N_NAMESPACE.test(namespace) || !locale) throw new BadRequestException("I18N_LOCALE_INVALID");
        const { rows, messages } = await this.readTranslations(namespace, [DEFAULT_LOCALE, locale]);
        if (!rows.length) throw new NotFoundException("I18N_NAMESPACE_NOT_FOUND");
        return rows.flatMap(row => {
            const translations = messages.get(row.key);
            const source = translations?.[DEFAULT_LOCALE];
            if (!source?.trim() || translations?.[locale]?.trim()) return [];
            return [{ entryId: String(row.id), key: row.key, source, remark: row.remark, rowRevision: row.rowRevision }];
        });
    }
    async writeTranslation(input: WriteI18nTranslationDto): Promise<I18nEntryEntity> {
        this.only(input, ["entryId", "namespace", "key", "locale", "text", "expectedRevision"]);
        const { entryId, namespace, key, text, expectedRevision } = input; this.expected(expectedRevision);
        const locale = canonicalLanguageTag(input.locale);
        if (typeof entryId !== "string" || !/^[1-9][0-9]{0,19}$/.test(entryId)) throw new BadRequestException("I18N_ENTRY_ID_REQUIRED");
        if (typeof namespace !== "string" || typeof key !== "string" || !I18N_NAMESPACE.test(namespace) || !I18N_KEY.test(key) || !locale) throw new BadRequestException("I18N_TRANSLATION_INVALID");
        const translated = normalizeTranslation(text);
        if (!hasTranslation(translated)) throw new BadRequestException("I18N_TRANSLATION_INVALID");
        this.assertReferenceAvailability({ [locale]: translated });
        return (await this.mutate(namespace, async store => {
            const [row] = (await store.entries({ id: entryId, namespace, key })).list; this.checkRow(row, expectedRevision);
            if (hasTranslation(row.translations?.[locale])) throw new BadRequestException("I18N_TRANSLATION_EXISTS");
            const values = normalizeEntry(namespace, key, { ...row.translations, [locale]: typeof translated === "string" ? translated.trim() : translated }, row.remark);
            return { value: await this.saveRow(store, row, values), changed: true };
        })).value;
    }
    async exportNamespace(namespace: string) {
        if (typeof namespace !== "string" || !I18N_NAMESPACE.test(namespace)) throw new BadRequestException("I18N_NAMESPACE_INVALID");
        const { list: rows } = await this.store.entries({ namespace });
        return { namespace, entries: Object.fromEntries(rows.map(row => [row.key, { translations: row.translations, remark: row.remark || "" }])) };
    }
    private async plan(input: ImportInput, store: I18nStore) {
        const keys = Object.keys(input.entries);
        const rows = keys.length ? (await store.entries({ namespace: input.namespace, keys })).list : [];
        return calculateImport(input, rows);
    }
    private effects(plan: ReturnType<typeof calculateImport>) {
        return { created: plan.created, updated: plan.updated, skipped: plan.skipped, changes: plan.changes };
    }
    async previewImport(input: ImportInput, actorId: string) {
        this.only(input, ["namespace", "entries", "mode"]);
        const normalized = normalizeImport(input), inputDigest = configurationDigest(normalized);
        for (const entry of Object.values(normalized.entries)) this.assertReferenceAvailability(entry.translations);
        return this.store.transaction(async store => {
            const revision = await this.revision(normalized.namespace, store), plan = await this.plan(normalized, store), effects = this.effects(plan);
            const previewDigest = configurationDigest({ revision, ...effects });
            const previewToken = issueConfigurationConfirmation({ aud: "i18n-import-preview", actorId, revision, inputDigest, effectDigest: previewDigest, namespace: normalized.namespace, mode: normalized.mode });
            return { namespace: normalized.namespace, expectedNamespaceRevision: revision, inputDigest, previewDigest, ...effects, previewToken };
        }, true);
    }
    async importNamespace(input: ConfirmI18nImportDto, actorId: string) {
        this.only(input, ["namespace", "entries", "mode", "expectedNamespaceRevision", "previewDigest", "previewToken"]);
        const normalized = normalizeImport(input);
        for (const entry of Object.values(normalized.entries)) this.assertReferenceAvailability(entry.translations);
        if (!Number.isSafeInteger(input.expectedNamespaceRevision) || input.expectedNamespaceRevision < 0 || typeof input.previewDigest !== "string" || !/^[a-f0-9]{64}$/.test(input.previewDigest)) throw new BadRequestException("I18N_IMPORT_PREVIEW_REQUIRED");
        const proof = verifyConfigurationConfirmation(input.previewToken, "i18n-import-preview", actorId);
        if (proof.namespace !== normalized.namespace || proof.mode !== normalized.mode || proof.revision !== input.expectedNamespaceRevision || proof.inputDigest !== configurationDigest(normalized) || proof.effectDigest !== input.previewDigest) throw new ConflictException("I18N_IMPORT_PREVIEW_CONFLICT");
        const result = await this.mutate(normalized.namespace, async (store, revision) => {
            const plan = await this.plan(normalized, store), effects = this.effects(plan);
            if (configurationDigest({ revision, ...effects }) !== input.previewDigest) throw new ConflictException("I18N_IMPORT_PREVIEW_CONFLICT");
            for (const write of plan.writes) {
                if (write.id) {
                    const [row] = (await store.entries({ id: write.id })).list; this.checkRow(row, write.rowRevision);
                    await this.saveRow(store, row, write.values);
                } else await store.insert(normalized.namespace, write.key, write.values);
            }
            return { value: { created: plan.created, updated: plan.updated, skipped: plan.skipped }, changed: !!plan.writes.length };
        }, input.expectedNamespaceRevision);
        return { ...result.value, namespaceRevision: result.namespaceRevision };
    }
    private readTranslations(namespace: string, locales?: string[]) {
        const read = async (store: I18nStore) => {
            const { list: rows } = await store.entries({ namespace });
            const messages = store.resolveTranslations ? await store.resolveTranslations(rows, locales) :
                new Map(rows.map(row => [row.key, Object.fromEntries(Object.entries(row.translations ?? {})
                    .filter((entry): entry is [string, string] => typeof entry[1] === "string"))]));
            return { rows, messages };
        };
        return this.store.resolveTranslations ? this.store.transaction(read, true) : read(this.store);
    }

    async publicRead(namespace: string, languageTag: string): Promise<Record<string, string>> {
        return (await this.publicReadResolved(namespace, languageTag)).messages;
    }

    async publicReadResolved(namespace: string, languageTag: string, exact = false): Promise<{ messages: Record<string, string>; resolvedLocales: Record<string, string> }> {
        const locale = canonicalLanguageTag(languageTag);
        if (typeof namespace !== "string" || !I18N_NAMESPACE.test(namespace) || !locale) throw new BadRequestException("I18N_LOCALE_INVALID");
        const defaultSiteLanguage = !exact && namespace === PUBLIC_SITE_NAMESPACE
            ? await this.site?.get().then(config => config.defaultLanguage).catch(() => undefined) : undefined;
        const languages = exact ? [locale] : namespace === PUBLIC_SITE_NAMESPACE
            ? [locale, defaultSiteLanguage, "en-US"].filter((tag): tag is string => Boolean(tag))
            : [locale, DEFAULT_LOCALE];
        const legacyFallback = exact ? languages : [...new Set([...languages, DEFAULT_LOCALE])];
        const { rows, messages } = await this.readTranslations(namespace, legacyFallback);
        if (!rows.length) throw new NotFoundException("I18N_NAMESPACE_NOT_FOUND");
        const resolved = rows.flatMap(row => {
            const translations = messages.get(row.key);
            const fallbackOrder = namespace === PUBLIC_SITE_NAMESPACE && Object.hasOwn(publicSiteCopy, row.key) ? languages : legacyFallback;
            const tag = fallbackOrder.find(candidate => translations?.[candidate]?.trim());
            return tag ? [{ key: row.key, tag, text: translations![tag] }] : [];
        });
        return {
            messages: Object.fromEntries(resolved.map(({ key, text }) => [key, text])),
            resolvedLocales: Object.fromEntries(resolved.map(({ key, tag }) => [key, tag])),
        };
    }
}

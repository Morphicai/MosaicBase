import { In, Repository } from "typeorm";
import { databaseTransaction } from "../../shared/database/transaction";
import { ContentEngine, type ContentTransaction } from "../content-engine/content-engine.service";
import { I18nEntryEntity } from "./entities/i18n-entry.entity";
import { I18nNamespaceState } from "./entities/i18n-namespace-state.entity";
import { TRANSLATIONS, TRANSLATION_NAMESPACES } from "./i18n-content-model";
import { TRANSLATION_REFERENCE_FIELD, type EntryValues } from "./i18n-import";
import { systemExtensionFields, systemExtensionReferenceFields, TRANSLATION_MODEL_KEY, type ExtensionState, type ExtensionValues } from "../content-engine/system-content-models";
import { MetadataService } from "../metadata/metadata.service";
import { SiteService } from "../site/site.service";
import { isContentReferenceValue, type SiteConfig } from "@mosaic-base/site-contract";
import type { ContentReferencePlan } from "../metadata/content-reference-store";

type EntryFilter = { namespace?: string; key?: string; keys?: string[]; id?: string };
type EntryPage = { page: number; pageSize: number };
type EntryResult = { list: I18nEntryEntity[]; total: number };
type EntryWrite = EntryValues & { extensions?: ExtensionValues | null };
type ReferenceServices = { metadata: MetadataService; site: SiteService };
type Policy = Pick<SiteConfig, "defaultLanguage" | "enabledLanguages">;

function hasReferences(row: I18nEntryEntity) {
    return Object.values(row.translations).some(isContentReferenceValue) ||
        Object.values(row.extensions ?? {}).some(isContentReferenceValue);
}

export class NamespaceRace extends Error {}

export function isDuplicateKey(error: any): boolean {
    const code = error?.driverError?.code ?? error?.cause?.code ?? error?.code;
    return ["23505", "ER_DUP_ENTRY", "SQLITE_CONSTRAINT_UNIQUE", "SQLITE_CONSTRAINT_PRIMARYKEY"].includes(code);
}

export interface I18nStore {
    entries(filter?: EntryFilter, page?: EntryPage): Promise<EntryResult>;
    namespaceRevisions(namespaces: string[]): Promise<Map<string, number>>;
    ensureNamespace(namespace: string): Promise<void>;
    setNamespaceRevision(namespace: string, previous: number, next: number): Promise<boolean>;
    insert(namespace: string, key: string, values: EntryWrite): Promise<I18nEntryEntity>;
    update(row: I18nEntryEntity, values: EntryWrite): Promise<I18nEntryEntity | undefined>;
    extensionFields?(): Promise<ExtensionState>;
    remove(row: I18nEntryEntity): Promise<boolean>;
    resolveTranslations?(rows: I18nEntryEntity[], locales?: string[]): Promise<Map<string, Record<string, string>>>;
    transaction<T>(work: (store: I18nStore) => Promise<T>, consistentRead?: boolean): Promise<T>;
}

export class TypeOrmI18nStore implements I18nStore {
    constructor(private readonly repo: Repository<I18nEntryEntity>) {}

    private get states() { return this.repo.manager.getRepository(I18nNamespaceState); }

    async entries({ namespace, key, keys, id }: EntryFilter = {}, page?: EntryPage): Promise<EntryResult> {
        if (page) {
            const [list, total] = await this.repo.createQueryBuilder("e").where("e.namespace = :namespace", { namespace }).orderBy("e.key", "ASC")
                .skip((page.page - 1) * page.pageSize).take(page.pageSize).getManyAndCount();
            return { list, total };
        }
        const where = { ...(namespace && { namespace }), ...(key && { key }), ...(keys && { key: In(keys) }), ...(id && { id }) };
        if (id) {
            const row = namespace ? await this.repo.findOne(where) : await this.repo.findOne(id);
            return row ? { list: [row], total: 1 } : { list: [], total: 0 };
        }
        const list = await this.repo.find({ where, order: { key: "ASC" } });
        return { list, total: list.length };
    }

    async namespaceRevisions(namespaces: string[]): Promise<Map<string, number>> {
        if (!namespaces.length) return new Map();
        if (namespaces.length === 1) {
            const state = await this.states.findOne(namespaces[0]);
            return new Map([[namespaces[0], state?.contentRevision ?? 0]]);
        }
        const states = await this.states.findByIds(namespaces);
        return new Map(states.map(state => [state.namespace, state.contentRevision]));
    }

    async ensureNamespace(namespace: string): Promise<void> {
        await this.states.createQueryBuilder().insert().values({ namespace, contentRevision: 0 }).orIgnore().execute();
    }

    async setNamespaceRevision(namespace: string, previous: number, next: number): Promise<boolean> {
        const result = await this.states.createQueryBuilder().update().set({ contentRevision: next })
            .where("namespace = :namespace AND content_revision = :previous", { namespace, previous }).execute();
        return result.affected === 1;
    }

    insert(namespace: string, key: string, values: EntryValues) {
        return this.repo.save(this.repo.create({ namespace, key, ...values, rowRevision: 1 }));
    }

    async update(row: I18nEntryEntity, values: EntryValues) {
        const result = await this.repo.update({ id: row.id, rowRevision: row.rowRevision }, { ...values, rowRevision: row.rowRevision + 1 });
        return result.affected === 1 ? this.repo.findOneOrFail(row.id) : undefined;
    }

    async remove(row: I18nEntryEntity): Promise<boolean> {
        return (await this.repo.delete({ id: row.id, rowRevision: row.rowRevision })).affected === 1;
    }

    transaction<T>(work: (store: I18nStore) => Promise<T>): Promise<T> {
        return databaseTransaction(this.repo.manager, manager => work(new TypeOrmI18nStore(manager.getRepository(I18nEntryEntity))));
    }
}

type TranslationDocument = Omit<I18nEntryEntity, "id" | "key" | "createDate" | "updateDate"> & {
    id: number; entryKey: string; createdAt: string; updatedAt: string;
};
type NamespaceDocument = { namespace: string; contentRevision: number };

function project(doc: TranslationDocument): I18nEntryEntity {
    return {
        id: String(doc.id), namespace: doc.namespace, key: doc.entryKey, translations: doc.translations,
        rowRevision: doc.rowRevision, remark: doc.remark ?? null, createDate: new Date(doc.createdAt), updateDate: new Date(doc.updatedAt),
        ...(doc.extensions && { extensions: doc.extensions }),
    };
}

export class PayloadI18nStore implements I18nStore {
    constructor(private readonly engine: ContentEngine, private readonly references?: ReferenceServices,
        private readonly req?: ContentTransaction, private readonly policy?: Policy) {}

    private get api() { return this.engine.localApi(); }
    private get options() { return { req: this.req, overrideAccess: true, depth: 0 }; }

    extensionFields() {
        if (!this.req) throw new Error("Translation extensions require an active transaction");
        return systemExtensionFields(this.engine, TRANSLATION_MODEL_KEY, this.req, true);
    }

    async entries({ namespace, key, keys, id }: EntryFilter = {}, page?: EntryPage): Promise<EntryResult> {
        if (id && Number(id) > 2147483647) return { list: [], total: 0 };
        const where = {
            ...(namespace && { namespace: { equals: namespace } }),
            ...(key && { entryKey: { equals: key } }),
            ...(keys && { entryKey: { in: keys } }),
            ...(id && { id: { equals: Number(id) } }),
        };
        const result = await this.api.find<TranslationDocument>({
            ...this.options, collection: TRANSLATIONS, where, sort: "entryKey",
            ...(page ? { page: page.page, limit: page.pageSize } : { pagination: false }),
        });
        return { list: result.docs.map(project), total: result.totalDocs };
    }

    async namespaceRevisions(namespaces: string[]): Promise<Map<string, number>> {
        if (!namespaces.length) return new Map();
        const { docs } = await this.api.find<NamespaceDocument>({ ...this.options, collection: TRANSLATION_NAMESPACES,
            where: { namespace: { in: namespaces } }, pagination: false });
        return new Map(docs.map(state => [state.namespace, state.contentRevision]));
    }

    async ensureNamespace(namespace: string): Promise<void> {
        if ((await this.namespaceRevisions([namespace])).has(namespace)) return;
        try {
            await this.api.create({ ...this.options, collection: TRANSLATION_NAMESPACES, data: { namespace, contentRevision: 0 } });
        } catch (error) {
            if (isDuplicateKey(error) || error?.data?.errors?.some(field => field.tableName === "mosaic_translation_namespaces" && field.path === "namespace")) {
                throw new NamespaceRace();
            }
            throw error;
        }
    }

    async setNamespaceRevision(namespace: string, previous: number, next: number): Promise<boolean> {
        return Boolean(await this.api.db.updateOne({ collection: TRANSLATION_NAMESPACES, req: this.req,
            where: { namespace: { equals: namespace }, contentRevision: { equals: previous } },
            data: { contentRevision: next }, options: { atomic: true },
        }));
    }

    async insert(namespace: string, key: string, values: EntryWrite) {
        const doc = await this.api.create<TranslationDocument>({ ...this.options, collection: TRANSLATIONS,
            data: { namespace, entryKey: key, ...values, rowRevision: 1 } });
        const entry = project(doc);
        if (hasReferences(entry)) await this.registerTranslations(entry);
        return entry;
    }

    async update(row: I18nEntryEntity, values: EntryWrite) {
        const doc = await this.api.db.updateOne<TranslationDocument>({ collection: TRANSLATIONS, req: this.req,
            where: { id: { equals: Number(row.id) }, rowRevision: { equals: row.rowRevision } },
            data: { ...values, rowRevision: row.rowRevision + 1, updatedAt: new Date().toISOString() }, options: { atomic: true },
        });
        if (!doc) return undefined;
        const entry = project(doc);
        if (hasReferences(row) || hasReferences(entry)) await this.registerTranslations(entry);
        return entry;
    }

    async remove(row: I18nEntryEntity): Promise<boolean> {
        // The namespace CAS holds a write lock until commit. Every supported mutation takes it before reading entries.
        if (hasReferences(row)) await this.references?.metadata.clearContentValues(`translations/${row.id}`, this.req);
        return Boolean(await this.api.delete({ ...this.options, collection: TRANSLATIONS, id: Number(row.id) }));
    }

    private async registerTranslations(row: I18nEntryEntity) {
        if (!this.references) return;
        const plans: ContentReferencePlan[] = Object.entries(row.translations).flatMap(([locale, value]) => typeof value === "string" ? [] : [{
            fields: { value: TRANSLATION_REFERENCE_FIELD }, values: { value }, locale,
        }]);
        if (row.extensions && Object.values(row.extensions).some(isContentReferenceValue)) {
            plans.push({
                fields: systemExtensionReferenceFields(await this.extensionFields(), false), values: row.extensions,
                locale: this.policy.defaultLanguage, useDefaultLocale: true, enforce: false,
            });
        }
        const consumer = `translations/${row.id}`;
        if (plans.length) await this.references.metadata.trackContentValues(consumer, plans, this.req, this.policy);
        else await this.references.metadata.clearContentValues(consumer, this.req);
    }

    async resolveTranslations(rows: I18nEntryEntity[], locales?: string[]) {
        const allowed = locales && new Set(locales);
        const messages = new Map<string, Record<string, string>>();
        const references = new Map<string, Record<string, unknown>>();
        for (const row of rows) {
            messages.set(row.key, Object.fromEntries(Object.entries(row.translations ?? {})
                .filter((entry): entry is [string, string] => (!allowed || allowed.has(entry[0])) && typeof entry[1] === "string")));
            for (const [locale, value] of Object.entries(row.translations ?? {})) {
                if (typeof value === "string" || allowed && !allowed.has(locale)) continue;
                const group = references.get(locale) ?? {};
                group[row.key] = value;
                references.set(locale, group);
            }
        }
        if (!references.size || !this.references) return messages;
        const policy = this.policy ?? await this.references.site.readContentPolicy(this.req);
        const plans = [...references].flatMap(([locale, values]) => !policy.enabledLanguages.includes(locale) ? [] : [{
            locale, values, fields: Object.fromEntries(Object.keys(values).map(key => [key, TRANSLATION_REFERENCE_FIELD])),
        }]);
        const resolved = await this.references.metadata.resolveContentPlans(plans, this.req, policy);
        resolved.forEach(({ data }, index) => {
            for (const [key, value] of Object.entries(data)) {
                if (typeof value === "string") messages.get(key)[plans[index].locale] = value;
            }
        });
        return messages;
    }

    transaction<T>(work: (store: I18nStore) => Promise<T>, consistentRead?: boolean): Promise<T> {
        return this.engine.transaction(async req => {
            const policy = !consistentRead && this.references ? await this.references.site.lockContentPolicy(req) : undefined;
            return work(new PayloadI18nStore(this.engine, this.references, req, policy));
        }, consistentRead);
    }
}

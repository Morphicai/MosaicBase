import { databaseTransaction } from "../../shared/database/transaction";
import { BadRequestException, ConflictException, Injectable, NotFoundException, ServiceUnavailableException } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { EntityManager, In, Repository } from "typeorm";
import { setTimeout as pause } from "timers/promises";
import { configurationDigest, issueConfigurationConfirmation, verifyConfigurationConfirmation } from "../../shared/utils/configuration-confirmation";
import { I18nEntryEntity } from "./entities/i18n-entry.entity";
import { I18nNamespaceState } from "./entities/i18n-namespace-state.entity";
import { ConfirmI18nImportDto, CreateI18nEntryDto, I18nRevisionDto, UpdateI18nEntryDto, WriteI18nTranslationDto } from "./i18n.dto";
import { calculateImport, EntryValues, I18N_KEY, I18N_LOCALE, I18N_NAMESPACE, ImportInput, normalizeEntry, normalizeImport } from "./i18n-import";

export const DEFAULT_LOCALE = "zh-CN";
class NamespaceRace extends Error {}

@Injectable()
export class I18nService {
    constructor(@InjectRepository(I18nEntryEntity) private readonly repo: Repository<I18nEntryEntity>) {}

    async listNamespaces(): Promise<{ namespace: string; count: number; locales: string[]; contentRevision: number }[]> {
        const rows = await this.repo.createQueryBuilder("e").select("e.namespace", "namespace").addSelect("COUNT(*)", "count").groupBy("e.namespace").orderBy("e.namespace", "ASC").getRawMany();
        if (!rows.length) return [];
        const [entries, states] = await Promise.all([this.repo.find({ select: ["namespace", "translations"] }), this.repo.manager.getRepository(I18nNamespaceState).findByIds(rows.map(row => row.namespace))]);
        const revisions = new Map(states.map(state => [state.namespace, state.contentRevision]));
        return rows.map(row => ({ namespace: row.namespace, count: Number(row.count), contentRevision: revisions.get(row.namespace) ?? 0,
            locales: [...new Set(entries.filter(entry => entry.namespace === row.namespace).flatMap(entry => Object.keys(entry.translations || {})))].sort() }));
    }
    private async revision(namespace: string, manager = this.repo.manager): Promise<number> {
        return (await manager.getRepository(I18nNamespaceState).findOne(namespace))?.contentRevision ?? 0;
    }
    async listEntries(namespace: string, page = 1, pageSize = 50, keyword?: string) {
        if (typeof namespace !== "string" || !I18N_NAMESPACE.test(namespace)) throw new BadRequestException("I18N_NAMESPACE_INVALID");
        if (!Number.isInteger(page) || page < 1 || !Number.isInteger(pageSize) || pageSize < 1 || pageSize > 200) throw new BadRequestException("I18N_PAGINATION_INVALID");
        const namespaceRevision = await this.revision(namespace), kw = keyword?.trim();
        if (!kw) {
            const [list, total] = await this.repo.createQueryBuilder("e").where("e.namespace = :namespace", { namespace }).orderBy("e.key", "ASC").skip((page - 1) * pageSize).take(pageSize).getManyAndCount();
            return { list, total, page, pageSize, namespaceRevision };
        }
        const rows = await this.repo.find({ where: { namespace } }), lower = kw.toLowerCase();
        const filtered = rows.filter(row => row.key.toLowerCase().includes(lower) || Object.values(row.translations || {}).some(value => value.toLowerCase().includes(lower)));
        filtered.sort((a, b) => a.key.localeCompare(b.key));
        return { list: filtered.slice((page - 1) * pageSize, page * pageSize), total: filtered.length, page, pageSize, namespaceRevision };
    }
    private only(input: unknown, allowed: string[]): void {
        if (!input || typeof input !== "object" || Array.isArray(input) || Object.keys(input).some(key => !allowed.includes(key))) throw new BadRequestException("I18N_INPUT_INVALID");
    }
    private expected(value: unknown): asserts value is number {
        if (!Number.isSafeInteger(value) || Number(value) < 1 || Number(value) >= 2147483647) throw new BadRequestException("I18N_REVISION_REQUIRED");
    }
    async findEntry(id: string): Promise<I18nEntryEntity> {
        if (typeof id !== "string" || !/^[1-9][0-9]{0,19}$/.test(id)) throw new BadRequestException("I18N_ENTRY_ID_INVALID");
        const row = await this.repo.findOne(id);
        if (!row) throw new NotFoundException("I18N_ENTRY_NOT_FOUND");
        return row;
    }
    private checkRow(row: I18nEntryEntity | undefined, expectedRevision: number): asserts row is I18nEntryEntity {
        if (!row) throw new NotFoundException("I18N_ENTRY_NOT_FOUND");
        if (row.rowRevision !== expectedRevision) throw new ConflictException("I18N_REVISION_CONFLICT");
    }
    private async saveRow(manager: EntityManager, row: I18nEntryEntity, values: EntryValues): Promise<I18nEntryEntity> {
        const result = await manager.getRepository(I18nEntryEntity).update({ id: row.id, rowRevision: row.rowRevision }, { ...values, rowRevision: row.rowRevision + 1 });
        if (result.affected !== 1) throw new ConflictException("I18N_REVISION_CONFLICT");
        return manager.getRepository(I18nEntryEntity).findOneOrFail(row.id);
    }
    private async mutate<T>(namespace: string, work: (manager: EntityManager, revision: number) => Promise<{ value: T; changed: boolean }>, expectedNamespaceRevision?: number): Promise<{ value: T; namespaceRevision: number }> {
        for (let attempt = 0; attempt < 8; attempt++) {
            try {
                return await databaseTransaction(this.repo.manager, async manager => {
                    const states = manager.getRepository(I18nNamespaceState);
                    await states.createQueryBuilder().insert().values({ namespace, contentRevision: 0 }).orIgnore().execute();
                    const state = await states.findOneOrFail(namespace), base = state.contentRevision;
                    if (expectedNamespaceRevision !== undefined && base !== expectedNamespaceRevision) throw new ConflictException("I18N_NAMESPACE_REVISION_CONFLICT");
                    if (base >= 2147483646) throw new ServiceUnavailableException("I18N_NAMESPACE_REVISION_EXHAUSTED");
                    const admitted = await states.createQueryBuilder().update().set({ contentRevision: base + 1 }).where("namespace = :namespace AND content_revision = :revision", { namespace, revision: base }).execute();
                    if (admitted.affected !== 1) throw new NamespaceRace();
                    const result = await work(manager, base);
                    if (!result.changed) await states.update(namespace, { contentRevision: base });
                    return { value: result.value, namespaceRevision: base + (result.changed ? 1 : 0) };
                });
            } catch (error) {
                const code = error?.driverError?.code || error?.code;
                if (error instanceof NamespaceRace || ["SQLITE_BUSY", "SQLITE_BUSY_SNAPSHOT", "ER_LOCK_DEADLOCK", "ER_LOCK_WAIT_TIMEOUT"].includes(code)) { await pause(5 * (attempt + 1)); continue; }
                if (["ER_DUP_ENTRY", "SQLITE_CONSTRAINT_UNIQUE", "SQLITE_CONSTRAINT_PRIMARYKEY"].includes(code)) throw new ConflictException("I18N_KEY_EXISTS");
                throw error;
            }
        }
        throw new ServiceUnavailableException("I18N_NAMESPACE_BUSY");
    }
    async create(dto: CreateI18nEntryDto): Promise<I18nEntryEntity> {
        this.only(dto, ["namespace", "key", "translations", "remark"]);
        const values = normalizeEntry(dto.namespace, dto.key, dto.translations, dto.remark);
        return (await this.mutate(dto.namespace, async manager => {
            const repo = manager.getRepository(I18nEntryEntity);
            if (await repo.findOne({ namespace: dto.namespace, key: dto.key })) throw new ConflictException("I18N_KEY_EXISTS");
            const value = await repo.save(repo.create({ namespace: dto.namespace, key: dto.key, ...values, rowRevision: 1 }));
            return { value, changed: true };
        })).value;
    }
    async update(id: string, dto: UpdateI18nEntryDto): Promise<I18nEntryEntity> {
        this.only(dto, ["expectedRevision", "translations", "remark"]); this.expected(dto.expectedRevision);
        const original = await this.findEntry(id);
        return (await this.mutate(original.namespace, async manager => {
            const row = await manager.getRepository(I18nEntryEntity).findOne(id); this.checkRow(row, dto.expectedRevision);
            const values = normalizeEntry(row.namespace, row.key, dto.translations === undefined ? row.translations : dto.translations, dto.remark === undefined ? row.remark : dto.remark);
            const changed = configurationDigest(values) !== configurationDigest({ translations: row.translations, remark: row.remark });
            return { value: changed ? await this.saveRow(manager, row, values) : row, changed };
        })).value;
    }
    async remove(id: string, input: I18nRevisionDto): Promise<void> {
        this.only(input, ["expectedRevision"]);
        const { expectedRevision } = input; this.expected(expectedRevision);
        const original = await this.findEntry(id);
        await this.mutate(original.namespace, async manager => {
            const row = await manager.getRepository(I18nEntryEntity).findOne(id); this.checkRow(row, expectedRevision);
            const result = await manager.getRepository(I18nEntryEntity).delete({ id, rowRevision: expectedRevision });
            if (result.affected !== 1) throw new ConflictException("I18N_REVISION_CONFLICT");
            return { value: undefined, changed: true };
        });
    }
    async listMissing(namespace: string, locale: string) {
        if (typeof namespace !== "string" || typeof locale !== "string" || !I18N_NAMESPACE.test(namespace) || !I18N_LOCALE.test(locale)) throw new BadRequestException("I18N_LOCALE_INVALID");
        const rows = await this.repo.find({ where: { namespace } });
        if (!rows.length) throw new NotFoundException("I18N_NAMESPACE_NOT_FOUND");
        return rows.filter(row => row.translations?.[DEFAULT_LOCALE]?.trim() && !row.translations?.[locale]?.trim()).map(row => ({ entryId: String(row.id), key: row.key, source: row.translations[DEFAULT_LOCALE], remark: row.remark, rowRevision: row.rowRevision }));
    }
    async writeTranslation(input: WriteI18nTranslationDto): Promise<I18nEntryEntity> {
        this.only(input, ["entryId", "namespace", "key", "locale", "text", "expectedRevision"]);
        const { entryId, namespace, key, locale, text, expectedRevision } = input; this.expected(expectedRevision);
        if (typeof entryId !== "string" || !/^[1-9][0-9]{0,19}$/.test(entryId)) throw new BadRequestException("I18N_ENTRY_ID_REQUIRED");
        if (typeof namespace !== "string" || typeof key !== "string" || typeof locale !== "string" || !I18N_NAMESPACE.test(namespace) || !I18N_KEY.test(key) || !I18N_LOCALE.test(locale) || typeof text !== "string" || !text.trim()) throw new BadRequestException("I18N_TRANSLATION_INVALID");
        return (await this.mutate(namespace, async manager => {
            const row = await manager.getRepository(I18nEntryEntity).findOne({ id: entryId, namespace, key }); this.checkRow(row, expectedRevision);
            if (row.translations?.[locale]?.trim()) throw new BadRequestException("I18N_TRANSLATION_EXISTS");
            const values = normalizeEntry(namespace, key, { ...row.translations, [locale]: text.trim() }, row.remark);
            return { value: await this.saveRow(manager, row, values), changed: true };
        })).value;
    }
    async exportNamespace(namespace: string) {
        if (typeof namespace !== "string" || !I18N_NAMESPACE.test(namespace)) throw new BadRequestException("I18N_NAMESPACE_INVALID");
        const rows = await this.repo.find({ where: { namespace }, order: { key: "ASC" } });
        return { namespace, entries: Object.fromEntries(rows.map(row => [row.key, { translations: row.translations, remark: row.remark || "" }])) };
    }
    private async plan(input: ImportInput, manager: EntityManager) {
        const keys = Object.keys(input.entries), rows = keys.length ? await manager.getRepository(I18nEntryEntity).find({ where: { namespace: input.namespace, key: In(keys) } }) : [];
        return calculateImport(input, rows);
    }
    private effects(plan: ReturnType<typeof calculateImport>) {
        return { created: plan.created, updated: plan.updated, skipped: plan.skipped, changes: plan.changes };
    }
    async previewImport(input: ImportInput, actorId: string) {
        this.only(input, ["namespace", "entries", "mode"]);
        const normalized = normalizeImport(input), inputDigest = configurationDigest(normalized);
        return databaseTransaction(this.repo.manager, async manager => {
            const revision = await this.revision(normalized.namespace, manager), plan = await this.plan(normalized, manager), effects = this.effects(plan);
            const previewDigest = configurationDigest({ revision, ...effects });
            const previewToken = issueConfigurationConfirmation({ aud: "i18n-import-preview", actorId, revision, inputDigest, effectDigest: previewDigest, namespace: normalized.namespace, mode: normalized.mode });
            return { namespace: normalized.namespace, expectedNamespaceRevision: revision, inputDigest, previewDigest, ...effects, previewToken };
        });
    }
    async importNamespace(input: ConfirmI18nImportDto, actorId: string) {
        this.only(input, ["namespace", "entries", "mode", "expectedNamespaceRevision", "previewDigest", "previewToken"]);
        const normalized = normalizeImport(input);
        if (!Number.isSafeInteger(input.expectedNamespaceRevision) || input.expectedNamespaceRevision < 0 || typeof input.previewDigest !== "string" || !/^[a-f0-9]{64}$/.test(input.previewDigest)) throw new BadRequestException("I18N_IMPORT_PREVIEW_REQUIRED");
        const proof = verifyConfigurationConfirmation(input.previewToken, "i18n-import-preview", actorId);
        if (proof.namespace !== normalized.namespace || proof.mode !== normalized.mode || proof.revision !== input.expectedNamespaceRevision || proof.inputDigest !== configurationDigest(normalized) || proof.effectDigest !== input.previewDigest) throw new ConflictException("I18N_IMPORT_PREVIEW_CONFLICT");
        const result = await this.mutate(normalized.namespace, async (manager, revision) => {
            const plan = await this.plan(normalized, manager), effects = this.effects(plan);
            if (configurationDigest({ revision, ...effects }) !== input.previewDigest) throw new ConflictException("I18N_IMPORT_PREVIEW_CONFLICT");
            const repo = manager.getRepository(I18nEntryEntity);
            for (const write of plan.writes) {
                if (write.id) {
                    const row = await repo.findOne(write.id); this.checkRow(row, write.rowRevision);
                    await this.saveRow(manager, row, write.values);
                } else await repo.insert({ namespace: normalized.namespace, key: write.key, ...write.values, rowRevision: 1 });
            }
            return { value: { created: plan.created, updated: plan.updated, skipped: plan.skipped }, changed: !!plan.writes.length };
        }, input.expectedNamespaceRevision);
        return { ...result.value, namespaceRevision: result.namespaceRevision };
    }
    async publicRead(namespace: string, locale: string): Promise<Record<string, string>> {
        if (typeof namespace !== "string" || typeof locale !== "string" || !I18N_NAMESPACE.test(namespace) || !I18N_LOCALE.test(locale)) throw new BadRequestException("I18N_LOCALE_INVALID");
        const rows = await this.repo.find({ where: { namespace } });
        if (!rows.length) throw new NotFoundException("I18N_NAMESPACE_NOT_FOUND");
        return Object.fromEntries(rows.flatMap(row => {
            const text = row.translations?.[locale]?.trim() ? row.translations[locale] : row.translations?.[DEFAULT_LOCALE];
            return text?.trim() ? [[row.key, text]] : [];
        }));
    }
}

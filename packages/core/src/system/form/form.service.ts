import { BadRequestException, ConflictException, Injectable } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { IsNull, Not, Repository } from "typeorm";

import { ResultData } from "../../shared/utils/result";
import { FormSchemaEntity } from "./entities/form-schema.entity";
import { FormEntryEntity } from "./entities/form-entry.entity";
import { FormContentService, FormDraftPatch } from "./form-content.service";
import { validateSchema, validateEntry, FormSchema } from "./schema-validator";

function checkPage(page: number, pageSize: number) {
    if (!Number.isSafeInteger(page) || !Number.isSafeInteger(pageSize) || page < 1 || pageSize < 1 || pageSize > 100) {
        throw new BadRequestException("页码必须为正整数，单页最多 100 条");
    }
}

@Injectable()
export class FormService {
    constructor(
        @InjectRepository(FormSchemaEntity) private readonly schemaRepo: Repository<FormSchemaEntity>,
        @InjectRepository(FormEntryEntity) private readonly entryRepo: Repository<FormEntryEntity>,
        private readonly content: FormContentService,
    ) {}

    // ── 管理侧 ──────────────────────────────────────────────

    async list(page = 1, pageSize = 20): Promise<ResultData> {
        checkPage(page, pageSize);
        if (this.content.enabled) return ResultData.ok(await this.content.list(page, pageSize));
        const [list, total] = await this.schemaRepo.findAndCount({
            order: { updateDate: "DESC" },
            skip: (page - 1) * pageSize,
            take: pageSize,
        });
        return ResultData.ok({ list, total });
    }

    async create(name: string, slug: string, schemaJson: unknown, translations?: unknown, references?: unknown): Promise<ResultData> {
        if (this.content.enabled) return ResultData.ok(await this.content.create(name, slug, schemaJson, translations, references));
        if (references !== undefined) throw new BadRequestException("CONTENT_REFERENCES_UNAVAILABLE");
        const errors = validateSchema(schemaJson);
        if (errors.length) return ResultData.fail(400, `schema 不合法: ${errors.join("; ")}`);
        if (!/^[a-z0-9-]{2,64}$/.test(slug)) return ResultData.fail(400, "slug 只能是小写字母/数字/短横线");
        const exists = await this.schemaRepo.findOne({ where: { slug } });
        if (exists) return ResultData.fail(400, `slug "${slug}" 已被占用`);
        const saved = await this.schemaRepo.save(
            this.schemaRepo.create({ name, slug, schemaJson: schemaJson as Record<string, unknown> }),
        );
        return ResultData.ok(saved);
    }

    async update(id: string, patch: FormDraftPatch): Promise<ResultData> {
        if (this.content.enabled) return ResultData.ok(await this.content.saveDraft(id, patch));
        if (patch.metadataReferences !== undefined) throw new BadRequestException("CONTENT_REFERENCES_UNAVAILABLE");
        const row = await this.schemaRepo.findOne({ where: { id } });
        if (!row) return ResultData.fail(404, "表单不存在");
        if (patch.schemaJson !== undefined) {
            const errors = validateSchema(patch.schemaJson);
            if (errors.length) return ResultData.fail(400, `schema 不合法: ${errors.join("; ")}`);
            row.schemaJson = patch.schemaJson as Record<string, unknown>;
            // 结构变了就是新版本;老数据行上冻结着各自的版本号,互不打扰
            row.schemaVersion += 1;
        }
        if (patch.name !== undefined) row.name = patch.name;
        if (patch.enabled !== undefined) row.enabled = Boolean(patch.enabled);
        const saved = await this.schemaRepo.save(row);
        return ResultData.ok(saved);
    }

    async publish(id: string, expectedRevision: unknown): Promise<ResultData> {
        return ResultData.ok(await this.content.publish(id, expectedRevision));
    }

    async unpublish(id: string, expectedRevision: unknown): Promise<ResultData> {
        return ResultData.ok(await this.content.unpublish(id, expectedRevision));
    }

    async remove(id: string, expectedRevision?: unknown): Promise<ResultData> {
        if (this.content.enabled) {
            await this.content.archive(id, expectedRevision);
            return ResultData.ok({ id });
        }
        const row = await this.schemaRepo.findOne({ where: { id } });
        if (!row) return ResultData.fail(404, "表单不存在");
        await this.entryRepo.delete({ formId: id, schemaSnapshot: IsNull() });
        await this.schemaRepo.delete({ id });
        return ResultData.ok({ id });
    }

    async listEntries(formId: string, page = 1, pageSize = 20): Promise<ResultData> {
        checkPage(page, pageSize);
        if (this.content.enabled) await this.content.assertExists(formId);
        // Isolate old TypeORM form IDs from the opted-in Payload IDs, which have a distinct sequence.
        const schemaSnapshot = this.content.enabled ? Not(IsNull()) : IsNull();
        const [list, total] = await this.entryRepo.findAndCount({
            where: { formId, schemaSnapshot },
            order: { createDate: "DESC", id: "DESC" },
            skip: (page - 1) * pageSize,
            take: pageSize,
        });
        return ResultData.ok({
            list: list.map(({ schemaSnapshot, ...row }) => schemaSnapshot ? { ...row, ...schemaSnapshot } : row),
            total,
        });
    }

    // ── 公开侧 ──────────────────────────────────────────────
    // 未启用与不存在同样返回 null:公开接口不区分"没有"和"停用",不暴露存在性

    async findEnabledBySlug(slug: string, language?: unknown) {
        if (this.content.enabled) return this.content.findPublished(slug, language);
        const row = await this.schemaRepo.findOne({ where: { slug, enabled: true } });
        return row ?? null;
    }

    async submitEntry(
        form: { id: string; schemaJson: unknown; schemaVersion: number; language?: string },
        schemaVersion: unknown,
        data: unknown,
        sourceIp: string,
    ): Promise<ResultData> {
        if (this.content.enabled) {
            if (typeof schemaVersion !== "number" || !Number.isSafeInteger(schemaVersion) || schemaVersion < 1) {
                throw new BadRequestException({ code: "FORM_SCHEMA_VERSION_REQUIRED", message: "请先加载表单结构和版本" });
            }
            if (schemaVersion !== form.schemaVersion) {
                throw new ConflictException({ code: "FORM_SCHEMA_VERSION_STALE", message: "表单已更新，请刷新后确认填写内容", schemaVersion: form.schemaVersion });
            }
        }
        const schema = form.schemaJson as FormSchema;
        const errors = validateEntry(schema, data);
        if (errors.length && this.content.enabled) throw new BadRequestException({ code: "FORM_ENTRY_INVALID", message: errors[0], errors });
        if (errors.length) return ResultData.fail(400, errors[0]);
        const saved = await this.entryRepo.save(
            this.entryRepo.create({
                formId: form.id,
                schemaVersion: form.schemaVersion,
                schemaSnapshot: this.content.enabled ? { schema, language: form.language } : null,
                dataJson: data as Record<string, unknown>,
                sourceIp,
            }),
        );
        return ResultData.ok(this.content.enabled ? { id: saved.id, schemaVersion: saved.schemaVersion } : { id: saved.id });
    }
}

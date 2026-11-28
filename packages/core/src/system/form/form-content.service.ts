import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { ContentEngine, type ContentTransaction } from "../content-engine/content-engine.service";
import { nativeReferences } from "../content-engine/native-field-references";
import { MetadataService } from "../metadata/metadata.service";
import { enabledLocale } from "../site/public-locale";
import { SiteService } from "../site/site.service";
import { formTranslations, localizedForm } from "./form-content-language";
import { FORM_CONTENT_COLLECTION } from "./form-content-model";
import { formDisplay, formReferenceFields, formReferenceLocales, formTrackingPlan, type FormDefinition } from "./form-field-references";
import { FormSchema, validateSchema } from "./schema-validator";

interface FormDocument {
    id: number;
    slug: string;
    draft: FormDefinition;
    published?: FormDefinition;
    revision: number;
    publishedVersion: number;
    enabled: boolean;
    archived: boolean;
    createdAt: string;
    updatedAt: string;
}

export interface FormDraftPatch {
    name?: string;
    schemaJson?: unknown;
    enabled?: boolean;
    expectedRevision?: number;
    translations?: unknown;
    metadataReferences?: unknown;
}

const collection = { collection: FORM_CONTENT_COLLECTION, depth: 0, overrideAccess: true };

function definition(name: unknown, schemaJson: unknown, references?: unknown): FormDefinition {
    const nodes = references && typeof references === "object" && !Array.isArray(references) ? references : {};
    const directName = typeof name === "string" ? name.trim() : "";
    if ((name !== undefined && typeof name !== "string") || (!directName && !Object.hasOwn(nodes, "name")) || directName.length > 100) {
        throw new BadRequestException("表单名称必须为 1 到 100 个字符");
    }
    const schema = schemaJson as FormSchema;
    const needsLabel = (field: FormSchema["fields"][number]) => field &&
        (field.label === undefined || (typeof field.label === "string" && !field.label.trim())) && Object.hasOwn(nodes, `fields.${field.key}.label`);
    const checked = Array.isArray(schema?.fields) ? { ...schema, fields: schema.fields.map(field =>
        needsLabel(field) ? { ...field, label: field.key } : field) } : schemaJson;
    const errors = validateSchema(checked);
    if (errors.length) throw new BadRequestException({ code: "FORM_SCHEMA_INVALID", message: "表单结构不合法", errors });
    return { name: directName, schemaJson: { ...schema, fields: schema.fields.map(field =>
        needsLabel(field) ? { ...field, label: "" } : field) } };
}

function managementView(doc: FormDocument) {
    const { name, schemaJson, translations, metadataReferences } = doc.draft;
    return {
        id: String(doc.id),
        slug: doc.slug,
        name, schemaJson, translations, metadataReferences,
        revision: doc.revision,
        schemaVersion: doc.publishedVersion,
        enabled: doc.enabled,
        createDate: doc.createdAt,
        updateDate: doc.updatedAt,
    };
}

@Injectable()
export class FormContentService {
    constructor(private readonly engine: ContentEngine, private readonly site: SiteService, private readonly metadata: MetadataService) {}

    get enabled(): boolean {
        return this.engine.enabled;
    }

    async list(page: number, pageSize: number) {
        const { docs, totalDocs } = await this.engine.localApi().find<FormDocument>({
            ...collection,
            where: { archived: { equals: false } },
            sort: ["-updatedAt", "-id"],
            page,
            limit: pageSize,
        });
        return { list: docs.map(managementView), total: totalDocs };
    }

    private async findOne(where: object, req?: ContentTransaction): Promise<FormDocument | undefined> {
        const { docs } = await this.engine.localApi().find<FormDocument>({ ...collection, where, limit: 1, req });
        return docs[0];
    }

    private async findById(id: string, req?: ContentTransaction) {
        if (!/^[1-9][0-9]*$/.test(id) || !Number.isSafeInteger(Number(id))) throw new NotFoundException("表单不存在");
        const doc = await this.findOne({ id: { equals: Number(id) } }, req);
        if (!doc) throw new NotFoundException("表单不存在");
        return doc;
    }

    async assertExists(id: string): Promise<void> {
        await this.findById(id);
    }

    async create(name: unknown, slug: unknown, schemaJson: unknown, translations: unknown, references?: unknown) {
        const draft = definition(name, schemaJson, references);
        draft.translations = formTranslations(translations, draft.schemaJson);
        if (references !== undefined) {
            if (!this.engine.supportsTransactions) throw new BadRequestException("CONTENT_REFERENCES_UNAVAILABLE");
            draft.metadataReferences = nativeReferences(references, formReferenceFields(draft.schemaJson, (await this.site.get()).enabledLanguages));
        }
        if (typeof slug !== "string" || !/^[a-z0-9-]{2,64}$/.test(slug)) {
            throw new BadRequestException("slug 只能是小写字母、数字和短横线（2 到 64 个字符）");
        }
        if (await this.findOne({ slug: { equals: slug } })) throw new ConflictException("表单 slug 已被占用");
        try {
            const doc = await this.engine.localApi().create<FormDocument>({ ...collection, data: { slug, draft } });
            return managementView(doc);
        } catch (error) {
            // The database constraint arbitrates simultaneous creates after the advisory check.
            const code = error?.cause?.code ?? error?.code;
            const slugError = error?.name === "ValidationError" && error?.data?.errors?.some?.(item =>
                item.path === "slug" && (!item.tableName || item.tableName === "mosaic_forms"));
            if (slugError || code === "23505" || /^SQLITE_CONSTRAINT(?:_UNIQUE)?$/.test(code ?? "")) {
                throw new ConflictException("表单 slug 已被占用");
            }
            throw error;
        }
    }

    private async change(id: string, expectedRevision: unknown, update: (doc: FormDocument, req?: ContentTransaction) => object | Promise<object>,
        effect?: "publish" | "unpublish") {
        this.engine.localApi();
        if (typeof expectedRevision !== "number" || !Number.isSafeInteger(expectedRevision) || expectedRevision < 1) {
            throw new BadRequestException({ code: "FORM_REVISION_REQUIRED", message: "需要当前的表单修订号" });
        }
        const write = async (req?: ContentTransaction) => {
            const policy = req && await this.site.lockContentPolicy(req);
            const doc = await this.findById(id, req);
            if (doc.archived) throw new NotFoundException("表单不存在");
            const data = await update(doc, req);
            // The revision check and pointer update use the same connection as reference registration.
            const saved = await this.engine.localApi().db.updateOne<FormDocument>({
                collection: FORM_CONTENT_COLLECTION, req,
                where: { and: [{ id: { equals: doc.id } }, { revision: { equals: expectedRevision } }] },
                data: { ...data, revision: expectedRevision + 1 },
                options: { atomic: true },
            });
            if (!saved) throw new ConflictException({ code: "FORM_REVISION_CONFLICT", message: "表单已更改，请刷新后重试" });
            if (req && effect === "publish") {
                await this.metadata.trackContentValues(`forms/${id}`, [formTrackingPlan(saved.published, policy.defaultLanguage)], req, policy);
            }
            if (req && effect === "unpublish") await this.metadata.clearContentValues(`forms/${id}`, req);
            return managementView(saved);
        };
        return this.engine.supportsTransactions ? this.engine.transaction(write) : write();
    }

    saveDraft(id: string, patch?: FormDraftPatch) {
        if (patch?.enabled !== undefined) throw new BadRequestException("请使用表单发布或停用操作");
        return this.change(id, patch?.expectedRevision, async (doc, req) => {
            const draft = definition(
                patch.name === undefined ? doc.draft.name : patch.name,
                patch.schemaJson === undefined ? doc.draft.schemaJson : patch.schemaJson,
                patch.metadataReferences ?? doc.draft.metadataReferences,
            );
            const hasTranslations = patch.translations !== undefined;
            draft.translations = formTranslations(hasTranslations ? patch.translations : doc.draft.translations, draft.schemaJson, !hasTranslations);
            if (patch.metadataReferences !== undefined && !req) throw new BadRequestException("CONTENT_REFERENCES_UNAVAILABLE");
            if (req && (patch.metadataReferences !== undefined || doc.draft.metadataReferences)) {
                const enabled = (await this.site.readContentPolicy(req)).enabledLanguages;
                const fields = formReferenceFields(draft.schemaJson, patch.metadataReferences !== undefined ? enabled :
                    [...new Set([...enabled, ...formReferenceLocales(doc.draft.metadataReferences)])]);
                draft.metadataReferences = patch.metadataReferences !== undefined
                    ? nativeReferences(patch.metadataReferences, fields)
                    : Object.fromEntries(Object.entries(doc.draft.metadataReferences).filter(([path]) => Object.hasOwn(fields, path)));
            }
            return { draft };
        });
    }

    publish(id: string, expectedRevision: unknown) {
        return this.change(id, expectedRevision, doc => ({
            published: doc.draft,
            publishedVersion: doc.publishedVersion + 1,
            enabled: true,
        }), "publish");
    }

    unpublish(id: string, expectedRevision: unknown) {
        return this.change(id, expectedRevision, () => ({ enabled: false }), "unpublish");
    }

    archive(id: string, expectedRevision: unknown) {
        return this.change(id, expectedRevision, () => ({ enabled: false, archived: true }), "unpublish");
    }

    async findPublished(slug: string, requestedLanguage: unknown) {
        const read = async (req?: ContentTransaction) => {
            const doc = await this.findOne({ and: [{ slug: { equals: slug } }, { enabled: { equals: true } }, { archived: { equals: false } }] }, req);
            if (!doc?.published) return null;
            const policy = req ? await this.site.readContentPolicy(req) : await this.site.get();
            const language = requestedLanguage === undefined ? policy.defaultLanguage : enabledLocale(requestedLanguage, policy.enabledLanguages);
            if (!language) throw new BadRequestException({ code: "FORM_LANGUAGE_NOT_ENABLED", message: "请刷新并选择可用的表单语言" });
            let display = localizedForm(doc.published, language);
            if (req && doc.published.metadataReferences) {
                const { plan, project } = formDisplay(doc.published, language);
                display = project((await this.metadata.resolveContentValues(plan.fields, plan.values, { locale: language, policy }, req)).data);
            }
            return { id: String(doc.id), slug: doc.slug, ...display, schemaVersion: doc.publishedVersion, language };
        };
        return this.engine.supportsTransactions ? this.engine.transaction(read, true) : read();
    }
}

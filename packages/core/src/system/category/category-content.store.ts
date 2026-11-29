import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { categorySeed } from "../../shared/database/seed-definitions";
import { CATEGORY_COLLECTION } from "../article/article-content-model";
import { ArticleHttpCode } from "../article/enums/article-http-code.enum";
import { ContentEngine, ContentTransaction } from "../content-engine/content-engine.service";
import { applySystemExtensions, CATEGORY_MODEL_KEY, publicSystemExtensions, type ExtensionState, systemExtensionFields } from "../content-engine/system-content-models";
import { extensionReferenceFields, extensionReferenceValues, nativeReferencePlan, nativeReferences, referenceValue } from "../content-engine/native-field-references";
import { MetadataService } from "../metadata/metadata.service";
import type { ContentReferenceField } from "../metadata/metadata-values";
import { SiteService } from "../site/site.service";
import type { SiteConfig } from "@mosaic-base/site-contract";
import { CreateCategoryDto } from "./dto/create-category.dto";
import { FindAllCategoryDto } from "./dto/find-all-category.dto";
import { UpdateCategoryDto } from "./dto/update-category.dto";
import { CategoryEntity } from "./entities/category.entity";

export async function lockArticleCatalog(engine: ContentEngine, req: ContentTransaction): Promise<void> {
    // Category edits/deletion and the article mutations that validate category links share this lock.
    await engine.queryTransaction(req, "SELECT pg_advisory_xact_lock(301084927, 1)");
}

type CategoryDocument = Pick<CategoryEntity, "id" | "code" | "name" | "description" | "translations" | "icon" | "config" | "sortWeight" | "extensions" | "metadataReferences"> & {
    parent?: number | null;
    createdAt: string;
    updatedAt: string;
};

export function categoryEntity(doc: CategoryDocument): CategoryEntity {
    return Object.assign(new CategoryEntity(), {
        id: doc.id, code: doc.code, name: doc.name, description: doc.description ?? null, icon: doc.icon ?? null,
        config: doc.config ?? null, sortWeight: doc.sortWeight, parentId: doc.parent ?? null, isBuiltIn: false,
        createDate: new Date(doc.createdAt), updateDate: new Date(doc.updatedAt),
        ...(doc.extensions && { extensions: doc.extensions }),
        ...(doc.translations && { translations: doc.translations }),
        ...(doc.metadataReferences && { metadataReferences: doc.metadataReferences }),
    });
}

const collection = { collection: CATEGORY_COLLECTION, overrideAccess: true, depth: 0 };
const categoryMissing = () => new NotFoundException({ code: ArticleHttpCode.CATEGORY_NOT_FOUND, message: "分类不存在" });
const categoryExists = () => new ConflictException({ code: ArticleHttpCode.CATEGORY_ALREADY_EXISTS, message: "分类代码已存在" });
const categoryFields: Record<string, ContentReferenceField> = {
    name: { type: "text", required: true, maxLength: 100 },
    description: { type: "text", maxLength: 500 },
};
const consumer = (id: number) => `categories/${id}`;

@Injectable()
export class CategoryContentStore {
    constructor(private readonly engine: ContentEngine, private readonly site: SiteService, private readonly metadata: MetadataService) {}

    get enabled(): boolean { return this.engine.supportsTransactions; }

    async byId(id: number, req?: ContentTransaction): Promise<CategoryEntity | undefined> {
        if (!Number.isSafeInteger(id) || id < 1 || id > 2147483647) return undefined;
        const doc = await this.findDocument({ id: { equals: id } }, req);
        return doc && categoryEntity(doc);
    }

    private async findDocument(where: object, req?: ContentTransaction): Promise<CategoryDocument | undefined> {
        const result = await this.engine.localApi().find<CategoryDocument>({ ...collection, where, limit: 1, req });
        return result.docs[0];
    }

    async byCode(code: string, req?: ContentTransaction): Promise<CategoryEntity | undefined> {
        const doc = await this.findDocument({ code: { equals: code } }, req);
        return doc && categoryEntity(doc);
    }

    async initialize(req: ContentTransaction): Promise<void> {
        await lockArticleCatalog(this.engine, req);
        for (const { code, name, description, translations, icon, config, sortWeight } of categorySeed.rows) {
            if (!await this.byCode(code, req)) {
                await this.engine.localApi().create({ ...collection, data: { code, name, description, translations, icon, config, sortWeight }, req });
            }
        }
    }

    async list(input: FindAllCategoryDto, req?: ContentTransaction): Promise<{ categories: CategoryEntity[]; total: number }> {
        if (!req) return this.engine.transaction(tx => this.list(input, tx), true);
        if (input.isBuiltIn) return { categories: [], total: 0 };
        const { tree = true, page = 1, limit = 20 } = input;
        let ids: number[] | undefined;
        if (input.name) {
            const pattern = "%" + input.name.replace(/[!%_]/g, "!$&") + "%";
            const matching = await this.engine.queryTransaction<{ id: number }>(req, `SELECT c.id FROM mosaic_categories c
                LEFT JOIN mosaic_content_reference_projections p
                    ON p.consumer = 'categories/' || c.id AND p.locale = 'shared' AND p.field = 'name'
                WHERE COALESCE(p.value #>> '{}', c.name) ILIKE $1 ESCAPE '!'`, [pattern]);
            ids = matching.map(row => row.id);
            if (!ids.length) return { categories: [], total: 0 };
        }
        const where = {
            ...(input.parentId !== undefined && { parent: { equals: input.parentId } }),
            ...(ids && { id: { in: ids } }),
        };
        const result = await this.engine.localApi().find<CategoryDocument>({ ...collection, where, req,
            sort: ["-sortWeight", "createdAt", "id"], ...(tree ? { pagination: false } : { page, limit }) });
        const categories = result.docs.map(categoryEntity);
        if (!tree) {
            const parents = [...new Set(categories.map(category => category.parentId).filter(Boolean))];
            if (parents.length) {
                const { docs } = await this.engine.localApi().find<CategoryDocument>({ ...collection, req,
                    where: { id: { in: parents } }, pagination: false });
                const byId = new Map(docs.map(doc => [doc.id, categoryEntity(doc)]));
                for (const category of categories) category.parent = byId.get(category.parentId) ?? null;
            }
        }
        return { categories, total: result.totalDocs };
    }

    async withRelations(category: CategoryEntity | undefined, req?: ContentTransaction): Promise<CategoryEntity> {
        if (!category) throw categoryMissing();
        const { categories } = await this.list({ parentId: category.id }, req);
        category.children = categories;
        category.parent = category.parentId ? await this.byId(category.parentId, req) ?? null : null;
        return category;
    }

    async create(input: CreateCategoryDto): Promise<CategoryEntity> {
        return this.engine.transaction(async req => {
            const policy = await this.site.lockContentPolicy(req);
            await lockArticleCatalog(this.engine, req);
            const schema = await systemExtensionFields(this.engine, CATEGORY_MODEL_KEY, req, true);
            if (await this.byCode(input.code, req)) throw categoryExists();
            await this.validateParent(input.parentId, undefined, req);
            const { name, code, description, translations, icon, sortWeight, config } = input;
            const references = nativeReferences(input.metadataReferences, categoryFields);
            if (!name?.trim() && !references?.name) throw new BadRequestException("CATEGORY_NAME_REQUIRED");
            const saved = await this.engine.localApi().create<CategoryDocument>({ ...collection, req,
                data: { name: name || code, code, description, translations, icon, parent: input.parentId, sortWeight, config,
                    ...(references && { metadataReferences: references }),
                    ...(input.extensions !== undefined && { extensions: applySystemExtensions(schema, input) }) } });
            await this.track(saved, schema, policy, req);
            return categoryEntity(saved);
        });
    }

    async update(id: number, input: UpdateCategoryDto, validateConfig: (value: object) => void): Promise<CategoryEntity> {
        return this.engine.transaction(async req => {
            const policy = await this.site.lockContentPolicy(req);
            await lockArticleCatalog(this.engine, req);
            const schema = await systemExtensionFields(this.engine, CATEGORY_MODEL_KEY, req, true);
            const current = await this.byId(id, req);
            if (!current) throw categoryMissing();
            if (input.code !== undefined && current.code !== input.code && await this.byCode(input.code, req)) throw categoryExists();
            if (input.parentId !== undefined) await this.validateParent(input.parentId, id, req);
            const data = Object.fromEntries(["name", "code", "description", "translations", "sortWeight", "icon"].filter(key => input[key] !== undefined)
                .map(key => [key, input[key]]));
            const references = nativeReferences(input.metadataReferences, categoryFields) ?? current.metadataReferences;
            if (!(input.name ?? current.name)?.trim() && !references?.name) throw new BadRequestException("CATEGORY_NAME_REQUIRED");
            if (input.name === "" && references?.name) data.name = current.name;
            if (input.metadataReferences !== undefined) data.metadataReferences = references;
            if (input.parentId !== undefined) data.parent = input.parentId;
            if (input.extensions !== undefined) data.extensions = applySystemExtensions(schema, input, current.extensions);
            if (input.config !== undefined) {
                const config = input.config ? { ...current.config, ...Object.fromEntries(Object.entries(input.config).filter(([, value]) => value !== undefined)) } : null;
                if (config) validateConfig(config);
                data.config = config;
            }
            const saved = await this.engine.localApi().update<CategoryDocument>({ ...collection, id, req, data });
            await this.track(saved, schema, policy, req);
            return this.withRelations(categoryEntity(saved), req);
        });
    }

    async remove(id: number): Promise<void> {
        await this.engine.transaction(async req => {
            await this.site.lockContentPolicy(req);
            await lockArticleCatalog(this.engine, req);
            const current = await this.withRelations(await this.byId(id, req), req);
            const [references] = await this.engine.queryTransaction<{ used: boolean }>(req, `SELECT (
                EXISTS (SELECT 1 FROM mosaic_articles WHERE category_id = $1) OR
                EXISTS (SELECT 1 FROM _mosaic_articles_v WHERE version_category_id = $1)
            ) AS used`, [id]);
            if (current.children.length || references.used) throw new BadRequestException({
                code: ArticleHttpCode.CATEGORY_HAS_ARTICLES, message: "分类仍被文章、历史版本或子分类引用",
            });
            await this.engine.localApi().delete({ ...collection, id, req });
            await this.metadata.clearContentValues(consumer(id), req);
        });
    }

    private async track(category: CategoryDocument, schema: ExtensionState, policy: SiteConfig, req: ContentTransaction) {
        const references = { ...category.metadataReferences, ...extensionReferenceValues(category.extensions) };
        const plan = nativeReferencePlan({ ...categoryFields, ...extensionReferenceFields(schema) }, references, policy.defaultLanguage, ["name"]);
        await this.metadata.trackContentValues(consumer(category.id), [{ ...plan, projectionLocale: "shared", useDefaultLocale: true }], req, policy);
    }

    async publicValue(category: CategoryEntity, policy: SiteConfig, req: ContentTransaction) {
        if (!category) return category;
        const referenceValues = { ...category.metadataReferences, ...extensionReferenceValues(category.extensions) };
        if (!Object.keys(referenceValues).length) return category;
        const extensions = await systemExtensionFields(this.engine, CATEGORY_MODEL_KEY, req);
        const plan = nativeReferencePlan({ ...categoryFields, ...extensionReferenceFields(extensions) }, referenceValues, policy.defaultLanguage);
        const { data } = await this.metadata.resolveContentValues(plan.fields, plan.values, { locale: plan.locale, policy }, req);
        const direct = publicSystemExtensions(extensions, category.extensions) ?? {};
        return { ...category,
            name: referenceValue(plan.fields, data, "name", category.name, ""),
            description: referenceValue(plan.fields, data, "description", category.description, null),
            extensions: Object.fromEntries(extensions.fields.filter(field => field.public).flatMap(({ key }) => {
                const value = referenceValue(plan.fields, data, `extensions.${key}`, direct[key], undefined);
                return value === undefined ? [] : [[key, value]];
            })),
            metadataReferences: undefined,
        } as CategoryEntity;
    }

    private async validateParent(parentId: number, childId: number | undefined, req: ContentTransaction): Promise<void> {
        const visited = new Set<number>(childId === undefined ? [] : [childId]);
        while (parentId) {
            if (visited.has(parentId)) throw new BadRequestException({ code: ArticleHttpCode.INVALID_CATEGORY_CONFIG, message: "分类不能循环引用" });
            visited.add(parentId);
            const parent = await this.byId(parentId, req);
            if (!parent) throw categoryMissing();
            parentId = parent.parentId;
        }
    }
}

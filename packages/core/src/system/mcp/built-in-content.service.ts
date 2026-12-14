import { BadRequestException, Injectable } from "@nestjs/common";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { ConfigService } from "@nestjs/config";
import { ArticleService } from "../article/article.service";
import { CategoryService } from "../category/category.service";
import { SiteService } from "../site/site.service";
import { SiteMenuService } from "../site/site-menu.module";
import { CreateArticleDto } from "../article/dto/create-article.dto";
import { UpdateArticleDto } from "../article/dto/update-article.dto";
import { ContentMutationDto, PublishContentDto } from "../article/dto/content-command.dto";
import { assertContentContract } from "../managed-content/managed-content.contract";
import {
    assertBuiltInAccess, builtInModel, builtInModelsFor, BuiltInContentModelDescriptor, unsupportedCapability,
} from "./content-provider.registry";
import { validateMcpDto } from "./mcp-dto";

interface ActorContext {
    scopes: string[];
    user: { id: string; perms?: string[] };
}

@Injectable()
export class BuiltInContentService {
    constructor(
        private readonly articles: ArticleService,
        private readonly categories: CategoryService,
        private readonly site: SiteService,
        private readonly menu: SiteMenuService,
        private readonly config: ConfigService,
    ) {}

    listModels(context: ActorContext): BuiltInContentModelDescriptor[] {
        return builtInModelsFor(context.scopes, context.user);
    }

    getModel(modelKey: string, context: ActorContext): BuiltInContentModelDescriptor {
        const model = this.model(modelKey);
        assertBuiltInAccess(model, false, context.scopes, context.user);
        return model;
    }

    async listRecords(params: Record<string, unknown>, context: ActorContext): Promise<unknown> {
        const model = this.model(String(params.modelKey));
        assertBuiltInAccess(model, false, context.scopes, context.user);
        if (!model.capabilities.list) unsupportedCapability(model.modelKey, "list");
        const input = params.input ?? {};
        assertContentContract(model.listInputSchema, input);
        const limit = params.limit === undefined ? 20 : Number(params.limit);
        const page = this.pageFromCursor(params.cursor, model.modelKey, params, limit);
        if (model.modelKey === "builtin.blog.category") return this.listCategories(page, limit, params);
        if (model.modelKey === "builtin.blog.article") return this.listArticles(page, limit, params, input);
        return unsupportedCapability(model.modelKey, "list");
    }

    async getRecord(modelKey: string, recordKey: string, context: ActorContext): Promise<unknown> {
        const model = this.model(modelKey);
        assertBuiltInAccess(model, false, context.scopes, context.user);
        if (!model.capabilities.get) unsupportedCapability(model.modelKey, "get");
        if (model.modelKey === "builtin.blog.category") return this.categoryRecord(await this.categories.findOne(this.numericKey(recordKey)));
        if (model.modelKey === "builtin.blog.article") return this.articleRecord(await this.articles.findOne(this.numericKey(recordKey)));
        if (model.modelKey === "builtin.site.config") {
            this.singletonKey(recordKey);
            return this.siteRecord(await this.site.getManaged());
        }
        if (model.modelKey === "builtin.site.navigation") {
            this.singletonKey(recordKey);
            const menu = await this.menu.getManaged();
            return { recordKey: "_singleton", revision: menu.revision, native: menu };
        }
        return unsupportedCapability(model.modelKey, "get");
    }

    async createRecord(params: Record<string, unknown>, context: ActorContext): Promise<unknown> {
        const model = this.model(String(params.modelKey));
        assertBuiltInAccess(model, true, context.scopes, context.user);
        if (!model.capabilities.create || model.modelKey !== "builtin.blog.article") unsupportedCapability(model.modelKey, "create");
        if (params.recordKey !== undefined) throw new BadRequestException("内置文章由系统分配 ID，不接受自定义 recordKey");
        const input = params.input;
        assertContentContract(model.createInputSchema!, input);
        const dto = await validateMcpDto(CreateArticleDto, input);
        return this.writeRecord(await this.articles.create(dto, String(context.user.id)));
    }

    async updateRecord(params: Record<string, unknown>, context: ActorContext): Promise<unknown> {
        const model = this.model(String(params.modelKey));
        assertBuiltInAccess(model, true, context.scopes, context.user);
        if (!model.capabilities.update) unsupportedCapability(model.modelKey, "update");
        assertContentContract(model.updateInputSchema!, params.input);
        if (model.modelKey === "builtin.blog.article") {
            const dto = await validateMcpDto(UpdateArticleDto, params.input);
            return this.writeRecord(await this.articles.update(this.numericKey(String(params.recordKey)), dto, String(context.user.id)));
        }
        if (model.modelKey === "builtin.site.config") {
            this.singletonKey(String(params.recordKey));
            return this.siteRecord(await this.site.update(params.input, String(context.user.id)));
        }
        if (model.modelKey === "builtin.site.navigation") {
            this.singletonKey(String(params.recordKey));
            const menu = await this.menu.update(params.input);
            return { recordKey: "_singleton", revision: menu.revision, native: menu };
        }
        return unsupportedCapability(model.modelKey, "update");
    }

    async deleteRecord(params: Record<string, unknown>, context: ActorContext): Promise<unknown> {
        const model = this.model(String(params.modelKey));
        assertBuiltInAccess(model, true, context.scopes, context.user);
        if (!model.capabilities.archive || model.modelKey !== "builtin.blog.article") unsupportedCapability(model.modelKey, "archive");
        const input = { commandId: params.commandId, expectedRevision: params.expectedRevision };
        const dto = await validateMcpDto(ContentMutationDto, input);
        return this.writeRecord(await this.articles.archive(this.numericKey(String(params.recordKey)), dto, String(context.user.id)));
    }

    async executeAction(params: Record<string, unknown>, context: ActorContext): Promise<unknown> {
        const model = this.model(String(params.modelKey));
        assertBuiltInAccess(model, true, context.scopes, context.user);
        const action = String(params.action);
        const descriptor = model.actions[action];
        if (!descriptor) unsupportedCapability(model.modelKey, action);
        assertContentContract(descriptor.inputSchema, params.input);
        if (model.modelKey === "builtin.blog.article" && action === "publish") {
            const dto = await validateMcpDto(PublishContentDto, params.input);
            return this.writeRecord(await this.articles.publish(this.numericKey(String(params.recordKey)), dto, String(context.user.id)));
        }
        if (model.modelKey === "builtin.site.config" && action === "preview-language-impact") {
            this.singletonKey(String(params.recordKey));
            return { recordKey: "_singleton", action, native: await this.site.previewLanguageImpact(params.input, String(context.user.id)) };
        }
        return unsupportedCapability(model.modelKey, action);
    }

    private model(modelKey: string): BuiltInContentModelDescriptor {
        const model = builtInModel(modelKey);
        if (!model) throw new BadRequestException("CONTENT_PROVIDER_NOT_FOUND");
        return model;
    }

    private numericKey(recordKey: string): number {
        if (!/^[1-9][0-9]*$/.test(recordKey)) throw new BadRequestException("CONTENT_RECORD_KEY_INVALID");
        const id = Number(recordKey);
        if (!Number.isSafeInteger(id)) throw new BadRequestException("CONTENT_RECORD_KEY_INVALID");
        return id;
    }

    private singletonKey(recordKey: string): void {
        if (recordKey !== "_singleton") throw new BadRequestException("CONTENT_RECORD_KEY_INVALID");
    }

    private pageFromCursor(raw: unknown, modelKey: string, params: Record<string, unknown>, limit: number): number {
        if (raw === undefined) return 1;
        if (typeof raw !== "string" || raw.length > 2048) throw new BadRequestException("CONTENT_CURSOR_INVALID");
        try {
            const separator = raw.lastIndexOf(".");
            if (separator <= 0) throw new Error("invalid");
            const cursor = JSON.parse(Buffer.from(raw.slice(0, separator), "base64url").toString("utf8"));
            const expectedDigest = this.cursorDigest(modelKey, params, limit);
            const expectedSignature = this.cursorSignature(modelKey, expectedDigest, cursor.page);
            const given = Buffer.from(raw.slice(separator + 1), "utf8");
            const expected = Buffer.from(expectedSignature, "utf8");
            if (given.length !== expected.length || !timingSafeEqual(given, expected)) throw new Error("invalid");
            if (cursor.modelKey !== modelKey || cursor.digest !== expectedDigest || !Number.isSafeInteger(cursor.page) || cursor.page < 2) throw new Error("invalid");
            return cursor.page;
        } catch {
            throw new BadRequestException("CONTENT_CURSOR_INVALID");
        }
    }

    private nextCursor(modelKey: string, params: Record<string, unknown>, limit: number, page: number, totalPages: number): string | null {
        if (page >= totalPages) return null;
        return `${Buffer.from(JSON.stringify({ page: page + 1, modelKey, digest: this.cursorDigest(modelKey, params, limit) })).toString("base64url")}.${this.cursorSignature(modelKey, this.cursorDigest(modelKey, params, limit), page + 1)}`;
    }

    private cursorSignature(modelKey: string, digest: string, page: number): string {
        const secret = createHash("sha256").update("mosaic-builtin-content-cursor-v1").update(String(this.config.get("jwt.secretkey"))).digest("hex");
        return createHmac("sha256", secret).update(`${modelKey}\n${digest}\n${page}`).digest("base64url");
    }

    private cursorDigest(modelKey: string, params: Record<string, unknown>, limit: number): string {
        return createHash("sha256").update(JSON.stringify({ modelKey, state: params.state || "visible", locale: params.locale || null, input: params.input || {}, limit })).digest("hex");
    }

    private async listCategories(page: number, limit: number, params: Record<string, unknown>) {
        const result = await this.categories.findAll({ tree: true });
        const flat = this.flattenCategories(result.categories);
        const total = flat.length;
        const totalPages = Math.ceil(total / limit);
        return {
            items: flat.slice((page - 1) * limit, page * limit).map(category => this.categoryRecord(category)),
            total, page, pageSize: limit, totalPages,
            nextCursor: this.nextCursor("builtin.blog.category", params, limit, page, totalPages),
        };
    }

    private flattenCategories(categories: any[]): any[] {
        return categories.flatMap(category => [category, ...this.flattenCategories(category.children || [])]);
    }

    private async listArticles(page: number, limit: number, params: Record<string, unknown>, input: any) {
        const state = String(params.state || "visible");
        const status = ({ visible: "published", hidden: "draft", archived: "archived" } as Record<string, string>)[state];
        const query = { ...input, page, pageSize: limit, ...(status ? { status } : {}), ...(params.locale ? { language: params.locale } : {}) };
        const result = await this.articles.findAll(query);
        return {
            items: result.items.map(article => this.articleRecord(article)), total: result.total, page, pageSize: limit, totalPages: result.totalPages,
            nextCursor: this.nextCursor("builtin.blog.article", params, limit, page, result.totalPages),
        };
    }

    private categoryRecord(category: any) {
        return {
            recordKey: String(category.id),
            native: {
                id: Number(category.id), parentId: category.parentId === null || category.parentId === undefined ? null : Number(category.parentId),
                code: category.code, name: category.name, description: category.description || "", translations: category.translations || {},
                icon: category.icon || null, isBuiltIn: !!category.isBuiltIn, sortWeight: Number(category.sortWeight || 0),
            },
        };
    }

    private articleRecord(article: any) {
        return {
            recordKey: String(article.id), revision: Number(article.editRevision), visible: article.status === "published", archived: article.status === "archived",
            native: {
                id: Number(article.id), slug: article.slug || null, language: article.language, translationGroup: article.translationGroup,
                status: article.status, editRevision: Number(article.editRevision), currentVersionId: this.idOrNull(article.currentVersionId),
                publishedVersionId: this.idOrNull(article.publishedVersionId), categoryId: Number(article.categoryId),
                scheduledAt: article.scheduledAt || null, publishedAt: article.publishedAt || null,
                category: article.category ? this.categoryRecord(article.category).native : undefined,
                currentVersion: this.versionRecord(article.currentVersion), publishedVersion: this.versionRecord(article.publishedVersion),
                translations: Array.isArray(article.translations) ? article.translations.map((item: any) => ({ id: Number(item.id), language: item.language, status: item.status })) : undefined,
            },
        };
    }

    private versionRecord(version: any) {
        if (!version) return null;
        return {
            id: Number(version.id), versionNumber: Number(version.versionNumber), title: version.title, summary: version.summary || "",
            content: version.content, coverImages: version.coverImages || [], sortWeight: Number(version.sortWeight || 0),
            seoTitle: version.seoTitle || "", seoDescription: version.seoDescription || "", seoKeywords: version.seoKeywords || "",
            publicationMeta: version.publicationMeta || null, status: version.status,
        };
    }

    private writeRecord(result: any) {
        return {
            recordKey: String(result.id), revision: Number(result.editRevision), visible: result.status === "published", archived: result.status === "archived",
            native: { ...result, id: Number(result.id), versionId: this.idOrNull(result.versionId), publishedVersionId: this.idOrNull(result.publishedVersionId) },
        };
    }

    private siteRecord(current: any) {
        return {
            recordKey: "_singleton", revision: Number(current.revision),
            native: {
                config: current.config,
                revision: Number(current.revision),
                ...(current.presentationRevision !== undefined ? { presentationRevision: current.presentationRevision } : {}),
                ...(current.policyRevision !== undefined ? { policyRevision: current.policyRevision } : {}),
            },
        };
    }

    private idOrNull(value: unknown): number | null {
        return value === null || value === undefined ? null : Number(value);
    }
}

import { addedRequiredField, fieldChange, publicFields, readField, toContentField } from "@mosaic-base/content-engine";
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import type { CommerceExtensions } from "@mosaic-base/commerce-contract";
import { localizedProduct, validateTranslations } from "./commerce-markets";
import { buyerCommerceExtensions, validateCommerceExtensions } from "./commerce-extensions";
import { isBillingInterval } from "@mosaic-base/commerce-contract";
import { CommerceChannelsService } from "./commerce-channels.service";
import { CommerceDatabase, isUniqueViolation } from "./commerce.database";
import { EntityManager } from "typeorm";
import { canReplace } from "./commerce-subscription-groups";
import { CommerceAppRecord, CommerceOrder, CommerceProduct, CommerceProductCategory, CommerceProductType, CommerceSubscriptionGroup, ProductPresentation } from "./commerce.entity";
import { cleanContentHtml } from "@mosaic-base/content-engine/server";
import { isSharedImage, isSharedMetadataReference, matchesPresentationType, SharedMetadataReader } from "./commerce-shared-metadata";
import { CategoryReferencesConflict, ProductFieldValidationError } from "./commerce-category-error";
import { CommerceAccess } from "./commerce.access";
import type { CreateProductDto, SaveProductCategoryDto, SaveProductTypeDto, UpdateProductDto } from "./commerce.dto";

@Injectable()
export class CommerceCatalogService {
    constructor(private readonly db: CommerceDatabase, private readonly access: CommerceAccess,
        private readonly channels: CommerceChannelsService) {}

    async list(appKey: string, activeOnly: boolean, subscriptionGroup?: string, locale?: string, status?: CommerceProduct["status"], categoryKey?: string, summary = false, productCode?: string, connections?: readonly string[]) {
        const where = { appKey, ...(activeOnly ? { status: "active" as const } : status ? { status } : {}),
            ...(subscriptionGroup && { subscriptionGroup }), ...(categoryKey && !activeOnly && { categoryKey }), ...(productCode && { productCode }) };
        const { entries, app } = await this.db.snapshot(async manager => {
            const items = await manager.find(CommerceProduct, { where, order: { productCode: "ASC" } });
            const app = await manager.findOne(CommerceAppRecord, { appKey });
            const selected = items.filter(item => !activeOnly || !categoryKey ||
                (item.publishedContent ? item.publishedContent.categoryKey : item.categoryKey) === categoryKey);
            const entries = await Promise.all(selected.map(async product => {
                const published = activeOnly ? product.publishedContent : null;
                const categoryKey = published ? published.categoryKey : product.categoryKey;
                const typeKey = published ? published.typeKey : product.typeKey;
                return { product,
                category: !summary && categoryKey ? await manager.findOne(CommerceProductCategory, { appKey, categoryKey }) : undefined,
                type: !summary && typeKey ? await this.productType(manager, appKey, typeKey) : undefined,
                channels: (await this.channels.saleChannels(manager, appKey, product.productCode))
                    .filter(({ connection }) => !connections || connections.includes(connection.connectionId)) };
            }));
            return { entries, app };
        });
        const metadata = new SharedMetadataReader();
        const products = await Promise.all(entries.map(async ({ product, channels, category, type }) => {
            if (activeOnly) {
                const published = product.publishedContent;
                const schema = type ?? category;
                const fields = published?.fields.filter(field => schema?.fields.some(current => current.key === field.key &&
                    current.type === field.type && current.localized === field.localized && current.public));
                return this.buyerListing(published ? { ...product, name: published.name, translations: published.translations,
                    categoryKey: published.categoryKey, typeKey: published.typeKey, presentation: published.presentation } : product,
                summary ? undefined : fields ? { fields } : schema, channels, app, metadata, locale);
            }
            const { fulfillmentKey: _legacy, fulfillmentServiceKey, extensions: _extensions, publishedContent, ...standard } = product;
            return { ...standard, publishedRevision: publishedContent?.revision, ...(type && { typeRevision: type.revision }), extensions: undefined, businessDelivery: fulfillmentServiceKey ? "configured" : "default",
                channels: channels.map(channel => channel.option) };
        }));
        return activeOnly ? products.filter(product => product.channels.length > 0) : products;
    }

    async preview(appKey: string, productCode: string, locale?: string) {
        const { product, category, publication, type } = await this.db.snapshot(async manager => {
            const product = await manager.findOne(CommerceProduct, { appKey, productCode });
            if (!product) throw new NotFoundException("Product not found");
            const category = product.categoryKey
                ? await manager.findOne(CommerceProductCategory, { appKey, categoryKey: product.categoryKey }) : undefined;
            return { product, category, type: product.typeKey ? await this.productType(manager, appKey, product.typeKey) : undefined, publication: await this.channels.publicationOptions(manager, product) };
        });
        const listing = await this.buyerListing(product, type ?? category, publication.channels, publication.app, new SharedMetadataReader(), locale);
        return { ...listing, typeRevision: type?.revision, categoryRevision: category?.revision, salesPlanRevision: salesPlanRevision(publication.revision) };
    }

    private async buyerListing(product: CommerceProduct, category: Pick<CommerceProductCategory, "fields"> | undefined,
        channels: Awaited<ReturnType<CommerceChannelsService["saleChannels"]>>, app: CommerceAppRecord | undefined,
        metadata: SharedMetadataReader, locale?: string) {
        const { fulfillmentKey: _legacy, fulfillmentServiceKey: _service, extensions, presentation, publishedContent, salesEpoch: _salesEpoch, translations: _translations, ...standard } = product;
        return {
            ...standard, ...(publishedContent && { contentRevision: publishedContent.revision }), ...localizedProduct(product, locale, app?.defaultLocale), translations: undefined,
            extensions: buyerCommerceExtensions(extensions),
            ...(category && presentation && { presentation: await this.publicPresentation(category, presentation, metadata, locale, app?.defaultLocale) }),
            channels: (await Promise.all(channels.map(channel => this.channels.displayOption(product, channel, app))))
                .filter(channel => channel !== undefined),
        };
    }

    async getExtensions(appKey: string, productCode: string) {
        return this.db.read(async manager => {
            const item = await manager.findOne(CommerceProduct, { appKey, productCode });
            if (!item) throw new NotFoundException("Product not found");
            return item.extensions ?? {};
        });
    }

    async replaceExtensions(appKey: string, productCode: string, extensions: CommerceExtensions, serviceKey?: string) {
        validateCommerceExtensions(extensions);
        if (serviceKey && (Object.keys(extensions).length !== 1 || !Object.hasOwn(extensions, serviceKey))) {
            throw new ForbiddenException("A service can write only its own extension namespace");
        }
        return this.db.transaction(async manager => {
            const id = { appKey, productCode };
            const item = await manager.findOne<CommerceProduct>(CommerceProduct, { where: id });
            if (!item) throw new NotFoundException("Product not found");
            const merged = { ...item.extensions, ...extensions };
            validateCommerceExtensions(merged);
            const applied = await manager.update(CommerceProduct, { ...id, version: item.version }, {
                extensions: merged, version: item.version + 1,
            });
            if (!applied.affected) throw new ConflictException("Product changed. Refresh and retry.");
            return extensions;
        });
    }

    private async publicPresentation(category: Pick<CommerceProductCategory, "fields">, values: ProductPresentation, metadata: SharedMetadataReader,
        locale?: string, fallback?: string) {
        const entries = await Promise.all(publicFields(category.fields).map(async field => {
            const selected = readField(field, values, locale, fallback);
            const language = selected?.language;
            const raw = selected?.value;
            const definition = toContentField(field);
            if (definition.kind === "richText") {
                const html = typeof raw === "string" ? cleanProductHtml(raw) : "";
                return { key: field.key, label: field.label, value: { kind: "richText", html }, language, valid: !!html };
            }
            if (definition.kind === "media" && definition.multiple) {
                const images = (await Promise.all(galleryReferences(raw).map(async ref =>
                    (await metadata.read(ref, language ?? locale ?? fallback))?.value))).filter(isSharedImage);
                return { key: field.key, label: field.label, value: { kind: "gallery", images }, language, valid: images.length > 0 };
            }
            const resolved = isSharedMetadataReference(raw) ? await metadata.read(raw, language ?? locale ?? fallback) : undefined;
            const value = isSharedMetadataReference(raw) ? resolved?.value : raw;
            return { key: field.key, label: field.label, value, language: resolved?.locale ?? language, valid: matchesPresentationType(value, field.type) };
        }));
        const valid = entries.filter(entry => entry.valid);
        const rich = valid.filter(entry => typeof entry.value === "object");
        return {
            data: Object.fromEntries(valid.filter(entry => typeof entry.value !== "object").map(entry => [entry.key, entry.value])),
            ...(rich.length && { rich: Object.fromEntries(rich.map(entry => [entry.key, entry.value])) }),
            fieldLocales: Object.fromEntries(valid.filter(entry => entry.language).map(entry => [entry.key, entry.language])),
            labels: Object.fromEntries(valid.map(entry => [entry.key, entry.label])),
        };
    }

    private async validatePresentation(manager: EntityManager, appKey: string, categoryKey: string | null | undefined,
        revision: number | null | undefined, presentation: ProductPresentation | null | undefined, active: boolean, type?: CommerceProductType, previous?: ProductPresentation | null) {
        if (!categoryKey && !type) {
            if (presentation) throw new BadRequestException("Select a product category before entering its fields");
            return null;
        }
        const category = categoryKey ? await this.lockCategory(manager, { appKey, categoryKey }) : null;
        if (categoryKey && !category) throw new BadRequestException("Product category not found in this application");
        if (revision !== undefined && revision !== category?.revision) throw new ConflictException("Product category changed");
        const app = await manager.findOne(CommerceAppRecord, { appKey });
        const object = (value: unknown): value is Record<string, unknown> =>
            !!value && typeof value === "object" && !Array.isArray(value);
        if (presentation && (!object(presentation.shared) || !object(presentation.localized) ||
            Object.keys(presentation).some(key => key !== "shared" && key !== "localized"))) {
            throw new BadRequestException("Invalid product presentation");
        }
        const schema = type?.fields ?? category?.fields ?? [];
        const fields = new Map(schema.map(field => [field.key, field]));
        const metadata = new SharedMetadataReader();
        const validate = async (values: Record<string, unknown>, localized: boolean, locale?: string) => {
            for (const [key, value] of Object.entries(values)) {
                const field = fields.get(key);
                if (field && field.localized === localized) {
                    const old = localized && locale ? previous?.localized[locale]?.[key] : previous?.shared[key];
                    if (!active && (field.type === "gallery" || isSharedMetadataReference(value)) && isDeepStrictEqual(value, old)) {
                        continue;
                    }
                    if (field.type === "richText" && typeof value === "string" && Buffer.byteLength(value) <= 64 * 1024) {
                        const html = cleanProductHtml(value);
                        if (html) values[key] = html;
                        else delete values[key];
                        continue;
                    }
                    if (field.type === "gallery" && Array.isArray(value) && value.length <= 12) {
                        const refs = galleryReferences(value);
                        if (refs.length === value.length && new Set(refs.map(ref => ref.group + "/" + ref.field)).size === refs.length &&
                            (await Promise.all(refs.map(ref => metadata.read(ref, locale)))).every(result => isSharedImage(result?.value))) {
                            if (!refs.length) delete values[key];
                            continue;
                        }
                    }
                }
                const resolved = isSharedMetadataReference(value) ? await metadata.read(value, locale) : undefined;
                if (!field || field.localized !== localized ||
                    !matchesPresentationType(isSharedMetadataReference(value) ? resolved?.value : value, field.type)) {
                    throw new ProductFieldValidationError(`Invalid or unavailable category field ${key}`, key, localized ? locale : undefined);
                }
            }
        };
        await validate(presentation?.shared ?? {}, false, app?.defaultLocale);
        for (const [locale, values] of Object.entries(presentation?.localized ?? {})) {
            if (!app?.locales.includes(locale) || !object(values)) throw new BadRequestException("Invalid presentation locale");
            await validate(values, true, locale);
        }
        if (active) {
            for (const field of schema.filter(entry => entry.required)) {
                const locale = field.localized ? app?.defaultLocale ?? "en" : undefined;
                const value = locale ? presentation?.localized[locale]?.[field.key] : presentation?.shared[field.key];
                if (value === undefined || (typeof value === "string" && !value.trim())) {
                    throw new ProductFieldValidationError("Missing required category field", field.key, locale);
                }
            }
        }
        return category?.revision ?? null;
    }

    async listPublicCategories(appKey: string) {
        const visible = new Set((await this.list(appKey, true, undefined, undefined, undefined, undefined, true)).map(product => product.categoryKey));
        return (await this.listCategories(appKey)).filter(category => visible.has(category.categoryKey))
            .map(({ categoryKey, name, sortOrder }) => ({ categoryKey, name, sortOrder }));
    }

    listCategories(appKey: string) {
        return this.db.read(manager => manager.find(CommerceProductCategory, {
            where: { appKey }, order: { sortOrder: "ASC", categoryKey: "ASC" },
        }));
    }

    async listTypes(appKey: string) {
        return [this.generalType(appKey), ...await this.db.read(manager => manager.find(CommerceProductType, {
            where: { appKey }, order: { typeKey: "ASC" },
        }))];
    }

    private generalType(appKey: string): CommerceProductType {
        return { appKey, typeKey: "general", name: "General", revision: 1, fields: [], subscriptions: true };
    }

    private async productType(manager: EntityManager, appKey: string, typeKey: string, revision?: number, lock = false) {
        const type = typeKey === "general" ? this.generalType(appKey) : await manager.findOne(CommerceProductType, {
            where: { appKey, typeKey },
            ...(lock && manager.connection.options.type !== "better-sqlite3" && { lock: { mode: "pessimistic_write" as const } }),
        });
        if (!type) throw new BadRequestException("Product type not found in this application");
        if (revision !== undefined && revision !== type.revision) throw new ConflictException("Product type changed");
        return type;
    }

    async saveType(appKey: string, typeKey: string, input: SaveProductTypeDto) {
        if (!/^[a-z][a-z0-9-]{0,79}$/.test(typeKey) || typeKey === "general" || (typeKey.startsWith("legacy-") && input.expectedRevision === 0)) {
            throw new BadRequestException("Invalid or reserved product type key");
        }
        try {
            return await this.db.transaction(async manager => {
                const current = input.expectedRevision ? await this.productType(manager, appKey, typeKey, input.expectedRevision, true) : null;
                const { fields, subscriptions, name, expectedRevision } = input;
                if (current) {
                    const incoming = new Map(fields.map(field => [field.key, field]));
                    const incompatible = current.fields.some(field => fieldChange(field, incoming.get(field.key)) !== null)
                        || addedRequiredField(current.fields, fields) || (current.subscriptions && !subscriptions);
                    if (incompatible && await manager.count(CommerceProduct, { where: { appKey, typeKey } })) {
                        throw new ConflictException("Product type has references. Copy it to change its structure");
                    }
                }
                const defaultDeliveryService = input.defaultDeliveryService === undefined ? current?.defaultDeliveryService ?? null : input.defaultDeliveryService;
                if (defaultDeliveryService) await this.access.requireDeliveryService(appKey, defaultDeliveryService, manager);
                const saved = { appKey, typeKey, fields, subscriptions, defaultDeliveryService, name: name.trim(), revision: expectedRevision + 1 };
                if (current) await manager.update(CommerceProductType, { appKey, typeKey }, saved);
                else await manager.insert(CommerceProductType, saved);
                return saved;
            });
        } catch (error) {
            if (isUniqueViolation(error)) throw new ConflictException("Product type already exists");
            throw error;
        }
    }

    async saveCategory(appKey: string, categoryKey: string, input: SaveProductCategoryDto) {
        if (!/^[a-z][a-z0-9-]{0,59}$/.test(categoryKey)) throw new BadRequestException("Invalid product category");
        const { expectedRevision, fields, sortOrder, name } = input;
        const id = { appKey, categoryKey };
        try {
            return await this.db.transaction(async manager => {
                const current = await this.lockCategory(manager, id);
                if ((current?.revision ?? 0) !== expectedRevision) throw new ConflictException("Product category changed");
                if (input.defaultTypeKey) await this.productType(manager, appKey, input.defaultTypeKey);
                const saved = { ...id, name: name.trim(), sortOrder, fields, revision: expectedRevision + 1,
                    defaultTypeKey: input.defaultTypeKey === undefined ? current?.defaultTypeKey ?? null : input.defaultTypeKey };
                if (!current) {
                    await manager.insert(CommerceProductCategory, saved);
                    return saved;
                }
                const incoming = new Map(fields.map(field => [field.key, field]));
                const incompatible = current.fields.some(field => fieldChange(field, incoming.get(field.key)) !== null)
                    || addedRequiredField(current.fields, fields);
                if (incompatible) await this.requireEmptyCategory(manager, id);
                await manager.update(CommerceProductCategory, id, saved);
                return saved;
            });
        } catch (error) {
            if (isUniqueViolation(error)) throw new ConflictException("Product category already exists");
            throw error;
        }
    }

    async deleteCategory(appKey: string, categoryKey: string, expectedRevision: number) {
        const id = { appKey, categoryKey };
        await this.db.transaction(async manager => {
            const current = await this.lockCategory(manager, id);
            if (!current) throw new NotFoundException("Product category not found");
            if (current.revision !== expectedRevision) throw new ConflictException("Product category changed");
            await this.requireEmptyCategory(manager, id);
            await manager.delete(CommerceProductCategory, id);
        });
    }

    private lockCategory(manager: EntityManager, where: { appKey: string; categoryKey: string }) {
        return manager.findOne<CommerceProductCategory>(CommerceProductCategory, { where,
            ...(manager.connection.options.type !== "better-sqlite3" && { lock: { mode: "pessimistic_write" as const } }),
        });
    }

    private async requireEmptyCategory(manager: EntityManager, where: { appKey: string; categoryKey: string }) {
        const references = await manager.find(CommerceProduct, { where, select: ["productCode"], take: 25 });
        if (references.length) throw new CategoryReferencesConflict(where.categoryKey, references.map(product => product.productCode));
    }

    async listGroups(appKey: string, activeOnly: boolean) {
        const groups = await this.db.read(manager => manager.find(CommerceSubscriptionGroup, {
            where: { appKey }, order: { groupKey: "ASC" },
        }));
        const visible = activeOnly ? new Set((await this.list(appKey, true, undefined, undefined, undefined, undefined, true)).map(product => product.subscriptionGroup)) : null;
        return groups.filter(group => !visible || visible.has(group.groupKey))
            .map(({ groupKey, name }) => ({ subscriptionGroup: groupKey, name }));
    }

    async saveGroup(appKey: string, groupKey: string, name: string) {
        if (!/^[a-z][a-z0-9-]{0,59}$/.test(groupKey)) throw new BadRequestException("Invalid subscription group");
        const group = { appKey, groupKey, name: name.trim() };
        return this.db.transaction(async manager => {
            const existing = await manager.findOne(CommerceSubscriptionGroup, { appKey, groupKey });
            if (existing) await manager.update(CommerceSubscriptionGroup, { appKey, groupKey }, { name: group.name });
            else await manager.insert(CommerceSubscriptionGroup, group);
            return { subscriptionGroup: groupKey, name: group.name };
        });
    }

    private async verifyGroup(manager: EntityManager, appKey: string, groupKey: string | null | undefined, purchaseType: CommerceProduct["purchaseType"]) {
        if (!groupKey) return;
        if (purchaseType !== "subscription" || !await manager.findOne(CommerceSubscriptionGroup, { appKey, groupKey })) {
            throw new BadRequestException("Select an existing subscription group in this application");
        }
    }

    async create(appKey: string, input: CreateProductDto): Promise<CommerceProduct> {
        if (input.status === "active") throw new BadRequestException("Configure an enabled channel before publishing the product");
        const { fulfillmentKey: _ignored, typeRevision, ...fields } = input;
        const product: CommerceProduct = { ...fields, fulfillmentKey: "default", name: input.name.trim(), appKey, productCode: input.productCode.toLowerCase(),
            version: 1, status: "draft", purchaseType: input.purchaseType ?? "one_time",
            billingInterval: input.billingInterval ?? null };
        if (product.billingInterval !== null && (product.purchaseType !== "subscription" || !isBillingInterval(product.billingInterval))) {
            throw new BadRequestException("Invalid legacy product billing interval");
        }
        if (product.subscriptionGroup && product.purchaseType !== "subscription") {
            throw new BadRequestException("Subscription groups require a subscription product");
        }
        this.validate(product);
        try {
            await this.db.transaction(async manager => {
                if (input.translations) {
                    const app = await manager.findOne(CommerceAppRecord, { appKey });
                    validateTranslations(input.translations, app?.locales);
                }
                await this.verifyGroup(manager, appKey, product.subscriptionGroup, product.purchaseType);
                const category = product.categoryKey ? await this.lockCategory(manager, { appKey, categoryKey: product.categoryKey }) : null;
                product.typeKey = input.typeKey ?? category?.defaultTypeKey ?? (category?.fields.length ? null : "general");
                const type = product.typeKey ? await this.productType(manager, appKey, product.typeKey, typeRevision, true) : undefined;
                if (type && !type.subscriptions && product.purchaseType === "subscription") throw new BadRequestException("Product type does not allow subscriptions");
                product.fulfillmentServiceKey ??= type?.defaultDeliveryService ?? undefined;
                product.categoryRevision = await this.validatePresentation(manager, appKey, product.categoryKey,
                    input.categoryRevision, product.presentation, false, type);
                await manager.insert(CommerceProduct, product);
            });
        } catch (error) {
            if (isUniqueViolation(error)) throw new ConflictException("Product code already exists in this application");
            throw error;
        }
        return product;
    }

    async update(appKey: string, code: string, input: UpdateProductDto): Promise<CommerceProduct> {
        const id = { appKey, productCode: code.toLowerCase() };
        const publication = input.status === "active" ? await this.db.snapshot(async manager => {
            const product = await manager.findOne<CommerceProduct>(CommerceProduct, id);
            if (!product) throw new NotFoundException("Product not found");
            return { product, options: await this.channels.publicationOptions(manager, product) };
        }) : null;
        if (publication && input.expectedSalesPlanRevision !== undefined &&
            input.expectedSalesPlanRevision !== salesPlanRevision(publication.options.revision)) {
            throw new ConflictException("Sales plans changed. Review the preview again.");
        }
        if (publication && !await this.channels.hasVerifiedOption(publication.product, publication.options)) {
            throw new BadRequestException("Configure at least one verified sales plan before publishing the product");
        }
        return this.db.transaction(async manager => {
            const current = await manager.findOne<CommerceProduct>(CommerceProduct, { where: id,
                ...(manager.connection.options.type !== "better-sqlite3" && { lock: { mode: "pessimistic_write" as const } }) });
            if (!current) throw new NotFoundException("Product not found");
            if (input.expectedVersion !== undefined && current.version !== input.expectedVersion) {
                throw new ConflictException("Product changed. Refresh and retry.");
            }
            const { name, fulfillmentServiceKey, status, translations, subscriptionGroup } = input;
            if (current.status === "archived" && status && status !== "archived") {
                throw new ConflictException("Archived products cannot be republished");
            }
            if (subscriptionGroup !== undefined && (subscriptionGroup ?? null) !== (current.subscriptionGroup ?? null)) {
                await this.verifyGroup(manager, appKey, subscriptionGroup, current.purchaseType);
                const orders = await manager.find(CommerceOrder, { appKey, kind: "subscription_initial" });
                for (const order of orders.filter(row => row.product.productCode === current.productCode)) {
                    if (!await canReplace(manager, order.orderNo)) throw new ConflictException("Product has a pending purchase or effective subscription");
                }
            }
            if (translations) {
                const app = await manager.findOne(CommerceAppRecord, { appKey });
                validateTranslations(translations, app?.locales);
            }
            const changesCategory = input.typeKey !== undefined || input.categoryKey !== undefined || input.presentation !== undefined || input.categoryRevision !== undefined;
            const categoryKey = input.categoryKey === undefined ? current.categoryKey : input.categoryKey;
            if (categoryKey) await this.lockCategory(manager, { appKey, categoryKey });
            const typeKey = input.typeKey ?? current.typeKey;
            const type = typeKey ? await this.productType(manager, appKey, typeKey, input.typeRevision, true) : undefined;
            if (type && !type.subscriptions && current.purchaseType === "subscription") throw new BadRequestException("Product type does not allow subscriptions");
            if (input.typeKey && input.typeKey !== current.typeKey && current.presentation) {
                const previous = current.typeKey ? await this.productType(manager, appKey, current.typeKey) :
                    current.categoryKey ? await this.lockCategory(manager, { appKey, categoryKey: current.categoryKey }) : null;
                const incoming = new Map(type!.fields.map(field => [field.key, field]));
                const populatedKeys = new Set(Object.values(current.presentation.localized)
                    .flatMap(values => Object.keys(values)).concat(Object.keys(current.presentation.shared)));
                if (previous?.fields.some(field => populatedKeys.has(field.key) &&
                    ["removed", "type", "localized", "exposed"].includes(fieldChange(field, incoming.get(field.key)) ?? ""))) {
                    throw new ConflictException("Product type is incompatible with existing content");
                }
            }
            const presentation = input.presentation ?? (!typeKey && input.categoryKey !== undefined && input.categoryKey !== current.categoryKey ? null : current.presentation);
            const categoryRevision = changesCategory || status === "active"
                ? await this.validatePresentation(manager, appKey, categoryKey, input.categoryRevision, presentation, status === "active", type,
                    typeKey === current.typeKey && (typeKey || categoryKey === current.categoryKey) ? current.presentation : null)
                : current.categoryRevision;
            const update = {
                ...(changesCategory || status === "active" ? { categoryKey, categoryRevision, presentation, typeKey } : {}),
                name: name?.trim() ?? current.name,
                ...(status && status !== current.status && { salesEpoch: (current.salesEpoch ?? 1) + 1 }),
                fulfillmentServiceKey: fulfillmentServiceKey ?? current.fulfillmentServiceKey,
                status: status ?? current.status, ...(subscriptionGroup !== undefined && { subscriptionGroup }), ...(translations && { translations }), version: current.version + 1,
            };
            this.validate(update);
            if (status === "active" && update.fulfillmentServiceKey) {
                await this.access.requireDeliveryService(appKey, update.fulfillmentServiceKey, manager);
            }
            if (publication && (current.version !== publication.product.version ||
                (await this.channels.publicationOptions(manager, current)).revision !== publication.options.revision)) {
                throw new ConflictException("Product or sales plans changed. Refresh and retry.");
            }
            const schema = status === "active" ? type ?? (categoryKey ? await this.lockCategory(manager, { appKey, categoryKey }) : null) : null;
            const publishedContent = status === "active" ? {
                name: update.name, categoryKey, typeKey, fields: schema?.fields ?? [], revision: update.version,
                translations: translations ?? current.translations, presentation,
            } : current.publishedContent;
            const applied = await manager.update(CommerceProduct, { ...id, version: current.version }, { ...update, publishedContent });
            if (!applied.affected) throw new ConflictException("Product changed. Refresh and retry.");
            return { ...current, ...update };
        });
    }

    private validate(product: Pick<CommerceProduct, "name">): void {
        if (!product.name) throw new BadRequestException("Product needs a name");
    }
}

function cleanProductHtml(html: string) {
    const cleaned = cleanContentHtml(html, { images: false });
    return cleaned.replace(/<[^>]*>|&nbsp;|&#160;/g, "").trim() ? cleaned : "";
}

function galleryReferences(value: unknown) {
    return Array.isArray(value) && value.length <= 12 ? value.filter(isSharedMetadataReference) : [];
}

function salesPlanRevision(revision: string) {
    return createHash("sha256").update(revision).digest("hex");
}

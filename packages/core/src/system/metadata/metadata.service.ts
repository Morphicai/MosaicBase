import { BadRequestException, ConflictException, ForbiddenException, GoneException, Injectable, NotFoundException, OnModuleInit } from "@nestjs/common";
import { canonicalLanguageTag, ContentReferenceField, SiteConfig } from "@mosaic-base/site-contract";
import { createHash, randomUUID } from "node:crypto";
import { ContentEngine, ContentTransaction } from "../content-engine/content-engine.service";
import { FileCatalog } from "../oss/file-catalog.service";
import { keyFromPublicUrl } from "../oss/file-key";
import { ServiceRegistryService } from "../service-ops/service-registry.service";
import { SiteService } from "../site/site.service";
import { METADATA_DOCUMENTS, METADATA_VERSIONS } from "./metadata-model";
import { articleReferences, inlineContentValues } from "./article-metadata";
import { readPublishedReferenceSources, resolveReferencePlans } from "./content-reference-reader";
import {
    ContentReferenceOptions, ContentReferencePlan, ContentReferenceResult, ContentReferenceStore,
    metadataAddress as addressOf, ReferenceAudience,
} from "./content-reference-store";
import { ContentReferenceFields, normalizeContentReferenceValue, referencesForValue } from "./content-reference-values";
import {
    check, contentReferenceFieldOf, groupOf, InvalidMetadata, keyOf, map, mediaOf, MetadataGroup, MetadataProjection,
    Dependency, MetadataScope, projectValue, retainMetadataValues, scopeOf,
} from "./metadata-values";

type Document = { id: number; address: string; revision: number; draftVersion?: number; publishedVersion?: number };
type Version = { id: number; document: number; content: MetadataGroup };
type Policy = Pick<SiteConfig, "enabledLanguages" | "defaultLanguage">;
type Result = { projection: MetadataProjection; pins: Dependency[] };
type PreviewSnapshot = Result & { scope: MetadataScope; language: string; consumer?: string; issues?: Record<string, string> };
type ReferenceTarget = { audience: ReferenceAudience; field?: ContentReferenceField };
type ReferenceAuthorizer = (user: unknown, appKey: string | undefined, modelKey: string, path: string) => Promise<ReferenceTarget>;

const MISSING = { status: "missing" } as const;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const PREVIEW_DURATION = 60 * 60 * 1000;

@Injectable()
export class MetadataService implements OnModuleInit {
    private readonly consumers: ContentReferenceStore;
    private authorizeReferenceTarget?: ReferenceAuthorizer;

    constructor(private readonly engine: ContentEngine, private readonly site: SiteService, private readonly media: FileCatalog,
        private readonly registry: ServiceRegistryService) {
        this.consumers = new ContentReferenceStore(engine, (plans, req, policy) => this.resolvePlans(plans, req, policy));
    }

    onModuleInit() {
        if (this.engine.supportsTransactions) {
            this.site.registerMetadataLanguageCheck((policy, req, commit) => this.validatePolicy(policy, req, commit));
            this.site.registerMetadataReferences(this);
        }
    }

    get available() { return this.engine.supportsTransactions; }

    registerReferenceTargetAccess(authorize: ReferenceAuthorizer) {
        this.authorizeReferenceTarget = authorize;
    }

    async resolveContentValues(fields: ContentReferenceFields, values: Record<string, unknown>, options: ContentReferenceOptions, req?: ContentTransaction) {
        const { policy, ...plan } = options;
        return (await this.resolveContentPlans([{ ...plan, fields, values }], req, policy))[0];
    }

    private resolvePlans(plans: ContentReferencePlan[], req: ContentTransaction, policy: Policy) {
        return resolveReferencePlans(plans, policy, addresses => readPublishedReferenceSources(this.engine, req, addresses),
            this.projectionAsset(req), scope => this.activeScope(scope));
    }

    async resolveContentPlans(plans: ContentReferencePlan[], req?: ContentTransaction, policy?: Policy) {
        const project = async (transaction: ContentTransaction) => this.resolvePlans(plans, transaction, policy ?? await this.site.readContentPolicy(transaction));
        return req ? project(req) : this.engine.transaction(project, true);
    }

    async trackContentValues(consumer: string, plans: ContentReferencePlan[], req: ContentTransaction, policy?: Policy) {
        return this.consumers.track(consumer, plans, req, policy ?? await this.site.readContentPolicy(req));
    }

    clearContentValues(consumer: string, req: ContentTransaction) {
        return this.consumers.clear(consumer, req);
    }

    async pinContentValues(consumer: string, fields: ContentReferenceFields, values: Record<string, unknown>,
        options: ContentReferenceOptions, subject: string, req: ContentTransaction) {
        if (!Object.entries(fields).some(([key, field]) => referencesForValue(normalizeContentReferenceValue(values[key], field), field).length)) return null;
        const { data, fieldLocales, issues, pins } = await this.resolveContentValues(fields, values, options, req);
        const scope = options.audience && options.audience !== "public" ? `app:${options.audience.appKey}` as const : "shared";
        return (await this.persistPreview({ scope, language: options.locale, pins,
            projection: { values: data, languages: fieldLocales }, consumer, issues }, subject, req)).id;
    }

    async readContentValuePreview(id: string, subject: string, req: ContentTransaction): Promise<ContentReferenceResult> {
        const { projection, pins, issues = {} } = await this.getPreview(id, subject, req);
        return { data: projection.values, fieldLocales: projection.languages, pins, issues };
    }

    private async referenceTarget(user: unknown, appKey: unknown, modelKey: unknown, path: unknown): Promise<ReferenceTarget> {
        if (appKey === undefined && modelKey === undefined) return { audience: "public" };
        check(appKey === undefined || typeof appKey === "string" && scopeOf("app:" + appKey), "Invalid application key");
        check(typeof modelKey === "string" && typeof path === "string", "A model and content field are required");
        if (!this.authorizeReferenceTarget) throw new NotFoundException("METADATA_SCOPE_MISSING");
        return this.authorizeReferenceTarget(user, appKey as string | undefined, modelKey, path);
    }

    async referenceCandidates(user: unknown, localeInput?: unknown, appKey?: unknown, modelKey?: unknown, path?: unknown, exact = false) {
        return this.guarded(async () => {
            const { audience } = await this.referenceTarget(user, appKey, modelKey, path);
            return this.engine.transaction(async req => {
                const policy = await this.site.readContentPolicy(req);
                const locale = this.locale(localeInput, policy);
                const own = audience === "public" ? null : "groups/app:" + audience.appKey + "/";
                const sources = await this.engine.queryTransaction<{ scope: MetadataScope; key: string; content: MetadataGroup }>(req, `
                    SELECT split_part(d.address, '/', 2) AS scope, split_part(d.address, '/', 3) AS key, v.content
                    FROM mosaic_metadata d JOIN mosaic_metadata_versions v ON v.id = d.published_version AND v.document_id = d.id
                    WHERE (d.address >= 'groups/shared/' AND d.address < 'groups/shared0' AND v.content -> 'public' = 'true'::jsonb)
                        OR ($1::text IS NOT NULL AND d.address >= $1 AND d.address < (left($1, -1) || '0'))
                    ORDER BY d.address LIMIT 500
                `, [own]);
                return Promise.all(sources.map(async ({ scope, key, content }) => {
                    const projection = await this.projectGroup(content, locale, policy, req, scope === "shared", undefined, exact, true);
                    return { scope, key, title: content.title, fields: Object.fromEntries(Object.entries(projection.values).map(([field, value]) =>
                        [field, { type: content.fields[field].type, value, language: projection.languages[field] }])) };
                }));
            }, true);
        });
    }

    async previewReference(user: unknown, raw: unknown) {
        return this.guarded(async () => {
            const body = map(raw);
            const keys = ["locale", "appKey", "modelKey"];
            const entryKeys = ["path", "field", "value"];
            const batch = Object.hasOwn(body, "entries");
            map(body, [...keys, ...(batch ? ["entries"] : entryKeys)]);
            const entries = batch ? body.entries : [{ path: body.path, field: body.field, value: body.value }];
            check(Array.isArray(entries) && entries.length > 0 && entries.length <= 100, "Expected 1 to 100 preview fields");
            const validPath = (path: unknown): path is string =>
                typeof path === "string" && /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,240}$/.test(path) && !["constructor", "prototype"].includes(path);
            const keysInUse = new Set<string>();
            const inputs = entries.map(input => {
                const { path, key = path, field, value } = map(input, [...entryKeys, "key"]);
                check(validPath(path) && validPath(key), "Invalid content field path or preview key");
                check(!keysInUse.has(key), "Duplicate preview key");
                keysInUse.add(key);
                return { path, key, requested: contentReferenceFieldOf(field), value };
            });
            const paths = [...new Set(inputs.map(({ path }) => path))];
            const targets = new Map(await Promise.all(paths.map(async path =>
                [path, await this.referenceTarget(user, body.appKey, body.modelKey, path)] as const)));
            return this.engine.transaction(async req => {
                const policy = await this.site.readContentPolicy(req);
                const locale = this.locale(body.locale, policy);
                const results = await this.resolveContentPlans(inputs.map(({ path, key, requested, value }) => {
                    const target = targets.get(path);
                    const field = target.field?.type === "link" && requested.type === "text"
                        ? { type: "text" as const, required: true } : target.field ?? requested;
                    return { fields: { [key]: field }, values: { [key]: value }, audience: target.audience, locale };
                }), req, policy);
                return {
                    data: Object.assign(Object.create(null), ...results.map(result => result.data)),
                    fieldLocales: Object.assign(Object.create(null), ...results.map(result => result.fieldLocales)),
                    issues: Object.assign(Object.create(null), ...results.map(result => result.issues)),
                };
            }, true);
        });
    }

    private assertEnabled() {
        if (!this.available) throw new NotFoundException("METADATA_UNAVAILABLE");
    }

    private async guarded<T>(work: () => Promise<T>) {
        this.assertEnabled();
        try { return await work(); } catch (error) {
            if (!(error instanceof InvalidMetadata)) throw error;
            throw new BadRequestException({ code: "METADATA_INVALID", message: error.message });
        }
    }

    private locale(value: unknown, policy: Policy): string {
        const locale = value === undefined ? policy.defaultLanguage : canonicalLanguageTag(value);
        check(locale && policy.enabledLanguages.includes(locale), "Language is not enabled");
        return locale;
    }

    private async activeScope(scope: MetadataScope) {
        if (scope === "shared") return true;
        const row = await this.registry.getRawByKey(scope.slice(4));
        return !!row && row.manifestVersion === 2 && row.declarationOwnerId === null && row.enabled !== false;
    }

    private async find(address: string, req: ContentTransaction) {
        const { docs } = await this.engine.localApi().find<Document>({
            collection: METADATA_DOCUMENTS, req, depth: 0, limit: 1, where: { address: { equals: address } },
        });
        return docs[0];
    }

    private async loadVersion(document: Document, id: number, req: ContentTransaction): Promise<Version> {
        const { docs } = await this.engine.localApi().find<Version>({
            collection: METADATA_VERSIONS, req, depth: 0, limit: 1,
            where: { and: [{ id: { equals: id } }, { document: { equals: document.id } }] },
        });
        if (!docs[0]) throw new GoneException("METADATA_VERSION_MISSING");
        return docs[0];
    }

    private projectionAsset(req: ContentTransaction) {
        const assets = new Map<string, ReturnType<FileCatalog["publicContentAsset"]>>();
        return (url: string) => {
            const key = keyFromPublicUrl(url);
            if (!key) return Promise.resolve(null);
            if (!assets.has(key)) assets.set(key, this.media.publicContentAsset(key, req));
            return assets.get(key);
        };
    }

    private assertOwner(scope: MetadataScope, settings: MetadataGroup) {
        check(scope === "shared" || !settings.public, "Private app scope cannot be published publicly");
    }

    async list(includeAppScopes: boolean) {
        return this.guarded(async () => {
            return this.engine.transaction(async req => this.engine.queryTransaction<{
                scope: string; key: string; revision: number; title: string; draftVersion: number; publishedVersion?: number;
            }>(req, `
                SELECT split_part(d.address, '/', 2) AS scope, split_part(d.address, '/', 3) AS key,
                    d.revision::int, v.content ->> 'title' AS title, d.draft_version::int AS "draftVersion",
                    d.published_version::int AS "publishedVersion"
                FROM mosaic_metadata d JOIN mosaic_metadata_versions v ON v.id = d.draft_version
                WHERE d.address >= $1 AND d.address < $2 AND ($3::boolean OR d.address LIKE $4)
                ORDER BY d.address LIMIT 500
            `, ["groups/", "groups0", includeAppScopes, "groups/shared/%"]), true);
        });
    }

    async read(scopeInput: unknown, keyInput: unknown) {
        return this.guarded(async () => {
            const address = addressOf(scopeOf(scopeInput), keyOf(keyInput));
            return this.engine.transaction(async req => {
                const document = await this.find(address, req);
                if (!document) throw new NotFoundException("METADATA_MISSING");
                return { ...document, content: (await this.loadVersion(document, document.draftVersion, req)).content };
            }, true);
        });
    }

    async mutate(scopeInput: unknown, keyInput: unknown,
        operation: "definition" | "values" | "publish" | "withdraw", raw: unknown, actor: string, showImpact = false) {
        return this.guarded(async () => {
            const scope = scopeOf(scopeInput);
            const key = keyOf(keyInput);
            if (!await this.activeScope(scope)) throw new NotFoundException("METADATA_SCOPE_MISSING");
            const input = map(raw, ["revision", "commandId", ...(operation === "definition" || operation === "values" ? ["content"] :
                operation === "publish" ? ["version"] : [])]);
            const { revision, commandId } = input;
            check(typeof revision === "number" && Number.isSafeInteger(revision) && revision >= 0 && revision < 2147483647,
                "Invalid expected revision");
            check(typeof commandId === "string" && UUID.test(commandId), "Invalid command id");
            const address = addressOf(scope, key);
            const fingerprint = createHash("sha256").update(JSON.stringify([address, operation, input])).digest("hex");
            const replay = async (req: ContentTransaction) => {
                const [row] = await this.engine.queryTransaction<{ fingerprint: string; result: Document }>(req,
                    "SELECT fingerprint, result FROM mosaic_metadata_commands WHERE actor = $1 AND command_id = $2", [actor, commandId]);
                if (row && row.fingerprint !== fingerprint) throw new ConflictException("METADATA_COMMAND_CONFLICT");
                return row?.result;
            };

            return this.engine.transaction(async req => {
                const policy = await this.site.lockContentPolicy(req);
                const saved = await replay(req);
                if (saved) return saved;
                const api = this.engine.localApi();
                let document = await this.find(address, req);
                if ((document?.revision ?? 0) !== revision || (!document && operation !== "definition"))
                    throw new ConflictException("METADATA_REVISION_CONFLICT");
                const next = { revision: revision + 1 };
                const previous = document && (await this.loadVersion(document, document.draftVersion, req)).content;
                if (operation === "definition" || operation === "values") {
                    const content = this.draftOf(scope, operation, input.content, previous, policy);
                    if (!document) document = await api.create<Document>({
                        collection: METADATA_DOCUMENTS, req, depth: 0, data: { address, revision: 0 },
                    });
                    const version = await api.create<Version>({
                        collection: METADATA_VERSIONS, req, depth: 0, data: { document: document.id, content },
                    });
                    await this.protectMedia(version, req);
                    Object.assign(next, { draftVersion: version.id });
                } else if (operation === "publish") {
                    check(Number.isSafeInteger(input.version), "Expected a draft version");
                    if (document.draftVersion !== input.version) throw new ConflictException("METADATA_VERSION_CONFLICT");
                    this.assertOwner(scope, previous);
                    groupOf({ ...previous, localized: Object.fromEntries(Object.entries(previous.localized).filter(([locale]) =>
                        policy.enabledLanguages.includes(locale))) }, policy.enabledLanguages, policy.defaultLanguage, true);
                    Object.assign(next, { publishedVersion: document.draftVersion });
                } else {
                    Object.assign(next, { publishedVersion: null });
                }
                const result = await api.update<Document>({ collection: METADATA_DOCUMENTS, req, depth: 0, id: document.id, data: next });
                if (operation === "publish" || operation === "withdraw") {
                    await this.validateDependents(address, policy, req, showImpact);
                }
                await this.engine.queryTransaction(req, `
                    INSERT INTO mosaic_metadata_commands (actor, command_id, fingerprint, result) VALUES ($1, $2, $3, $4::jsonb)
                `, [actor, commandId, fingerprint, JSON.stringify(result)]);
                return result;
            });
        });
    }

    private draftOf(scope: MetadataScope, operation: "definition" | "values", raw: unknown,
        before: MetadataGroup | undefined, policy: Policy) {
        const definition = operation === "definition" ? map(raw, ["title", "public", "fields"]) :
            { title: before?.title, public: before?.public, fields: before?.fields };
        const activeTranslations = Object.fromEntries(Object.entries(before?.localized ?? {})
            .filter(([locale]) => policy.enabledLanguages.includes(locale)));
        const fields = operation === "definition" ? groupOf(definition, policy.enabledLanguages, policy.defaultLanguage).fields : before.fields;
        const retained = (bucket: Record<string, unknown> = {}) => retainMetadataValues(before?.fields ?? {}, fields, bucket);
        const values = operation === "values" ? map(raw, ["shared", "localized"]) :
            { shared: retained(before?.shared), localized: Object.fromEntries(Object.entries(activeTranslations).map(([locale, bucket]) => [locale, retained(bucket)])) };
        const group = groupOf({ ...definition, ...values }, policy.enabledLanguages, policy.defaultLanguage);
        if (before) {
            for (const [locale, literal] of Object.entries(before.localized)) {
                if (!policy.enabledLanguages.includes(locale)) group.localized[locale] = operation === "definition" ? retained(literal) : literal;
            }
        }
        this.assertOwner(scope, group);
        return group;
    }

    private async protectMedia(version: Version, req: ContentTransaction) {
        const { fields, shared, localized } = version.content;
        const buckets = [shared, ...Object.values(localized)];
        const urls = [...new Set(buckets.flatMap(bucket => Object.entries(bucket).flatMap(([key, value]) =>
            fields[key] ? mediaOf(fields[key], value) : [])))];
        if (!urls.length) return;
        const asset = this.projectionAsset(req);
        await this.media.replaceContentReferences(req, { kind: "metadata-version", key: String(version.id) }, urls);
        for (const bucket of buckets) {
            for (const [key, value] of Object.entries(bucket)) {
                if (fields[key]) await projectValue(fields[key], value, asset);
            }
        }
    }

    private async validateDependents(source: string, policy: Policy, req: ContentTransaction, showImpact: boolean) {
        await this.consumers.refresh(source, req, policy, showImpact);
        const rows = await this.engine.queryTransaction<{ consumer: string }>(req,
            `SELECT d.consumer FROM mosaic_metadata_dependencies d
            LEFT JOIN mosaic_content_reference_consumers c ON c.consumer = d.consumer
            WHERE d.source = $1 AND c.consumer IS NULL ORDER BY d.consumer`, [source]);
        await this.validateConsumers(rows, policy, req, showImpact);
    }

    private async validatePolicy(policy: Policy, req: ContentTransaction, commit: boolean) {
        await this.consumers.refresh(null, req, policy, false, commit);
        const rows = await this.engine.queryTransaction<{ consumer: string }>(req,
            `SELECT DISTINCT d.consumer FROM mosaic_metadata_dependencies d
            LEFT JOIN mosaic_content_reference_consumers c ON c.consumer = d.consumer
            WHERE c.consumer IS NULL ORDER BY d.consumer`);
        await this.validateConsumers(rows, policy, req);
    }

    private async validateConsumers(rows: { consumer: string }[], policy: Policy, req: ContentTransaction, showImpact = false) {
        for (const { consumer } of rows) {
            try {
                if (!consumer.startsWith("articles/")) continue;
                const [article] = await this.engine.queryTransaction<{ content: string; language: string }>(req,
                    "SELECT content, language FROM mosaic_articles WHERE id = $1 AND _status = 'published'", [Number(consumer.slice(9))]);
                if (article && policy.enabledLanguages.includes(article.language)) {
                    await this.resolveArticle(article.content, article.language, policy, req);
                }
            } catch (error) {
                if (!(error instanceof InvalidMetadata)) throw error;
                throw new ConflictException({ code: "METADATA_REQUIRED_BINDING", ...(showImpact && { position: consumer, message: error.message }) });
            }
        }
    }

    async checkArticle(html: string) {
        return this.guarded(async () => { articleReferences(html); });
    }

    private async projectGroup(group: MetadataGroup, language: string, policy: Policy, req: ContentTransaction, publicOnly: boolean,
        fieldKey?: string, exact = false, skipUnavailable = false) {
        const data: MetadataProjection = { values: {}, languages: {} };
        const asset = this.projectionAsset(req);
        for (const [key, field] of Object.entries(group.fields)) {
            if ((fieldKey !== undefined && key !== fieldKey) || (publicOnly && !field.public)) continue;
            const days = exact ? [language] : [...new Set([language, policy.defaultLanguage])];
            const selected = field.localized ? days.find(locale => Object.hasOwn(group.localized[locale] ?? {}, key)) : undefined;
            const bucket = field.localized ? group.localized[selected] : group.shared;
            if (!bucket || !Object.hasOwn(bucket, key)) continue;
            try {
                data.values[key] = await projectValue(field, bucket[key], asset);
            } catch (error) {
                if (!skipUnavailable || !(error instanceof InvalidMetadata)) throw error;
                continue;
            }
            if (selected) data.languages[key] = selected;
        }
        return data;
    }

    private async resolveArticle(html: string,
        language: string, policy: Policy, req: ContentTransaction): Promise<Result> {
        const { fields, values } = inlineContentValues(html);
        const result = await this.resolveContentValues(fields, values, { locale: language, policy }, req);
        for (const key of Object.keys(values)) check(Object.hasOwn(result.data, key),
            result.issues[key] ?? "Metadata cannot be used at this article position");
        return { projection: { values: result.data, languages: result.fieldLocales }, pins: result.pins };
    }

    async readPublished(scopeInput: unknown, keyInput: unknown, locale?: unknown, field?: unknown) {
        return this.guarded(async () => {
            const scope = scopeOf(scopeInput);
            const key = keyOf(keyInput);
            check(field === undefined || (typeof field === "string" && field.length <= 64), "Invalid field key");
            if (!await this.activeScope(scope)) return MISSING;
            return this.engine.transaction(async req => {
                const policy = await this.site.readContentPolicy(req);
                const language = this.locale(locale, policy);
                const doc = await this.find(addressOf(scope, key), req);
                if (!doc?.publishedVersion) return MISSING;
                const { content } = await this.loadVersion(doc, doc.publishedVersion, req);
                if (scope === "shared" && !content.public) return MISSING;
                const data = await this.projectGroup(content, language, policy, req, scope === "shared", field as string);
                if (field && !Object.hasOwn(data.values, field as string)) return MISSING;
                return { status: "ready" as const, data: field ? { [String(field)]: data.values[String(field)] } : data.values,
                    fieldLocales: field && data.languages[String(field)] ? { [String(field)]: data.languages[String(field)] } : field ? {} : data.languages };
            }, true);
        });
    }

    private async persistPreview(snapshot: PreviewSnapshot, subject: string, req: ContentTransaction) {
        const id = randomUUID();
        const expiresAt = new Date(Date.now() + PREVIEW_DURATION).toISOString();
        await this.engine.queryTransaction(req, "DELETE FROM mosaic_metadata_previews WHERE id IN (SELECT id FROM mosaic_metadata_previews WHERE expires_at <= now() LIMIT 100)");
        await this.engine.queryTransaction(req, `
            INSERT INTO mosaic_metadata_previews (id, subject, snapshot, expires_at) VALUES ($1, $2, $3::jsonb, $4)
        `, [id, subject, JSON.stringify(snapshot), expiresAt]);
        return { id, expiresAt };
    }

    private async getPreview(id: string, subject: string, req: ContentTransaction) {
            check(UUID.test(id), "Invalid preview id");
            const [row] = await this.engine.queryTransaction<{ snapshot: PreviewSnapshot }>(req, `
                    SELECT snapshot FROM mosaic_metadata_previews WHERE id = $1 AND subject = $2 AND expires_at > now()
                `, [id, subject]);
                if (!row) throw new GoneException("METADATA_PREVIEW_GONE");
                const { snapshot } = row;
                if (!await this.activeScope(snapshot.scope)) throw new ForbiddenException("METADATA_PREVIEW_REVOKED");
                const policy = await this.site.readContentPolicy(req);
                if (![snapshot.language, ...snapshot.pins.flatMap(pin => pin.languages ?? [])].every(locale => policy.enabledLanguages.includes(locale)))
                    throw new ForbiddenException("METADATA_PREVIEW_REVOKED");
                for (const pin of snapshot.pins) {
                    const doc = await this.find(pin.address, req);
                    if (!doc) throw new GoneException("METADATA_VERSION_MISSING");
                    const pinned = await this.loadVersion(doc, pin.version, req);
                    const current = doc.publishedVersion ? await this.loadVersion(doc, doc.publishedVersion, req) : pinned;
                    if (pin.address.startsWith("groups/shared/")) {
                        const group = current.content;
                        if (!group.public || pin.fields.some(field => !Object.hasOwn(group.fields, field) || !group.fields[field].public))
                            throw new ForbiddenException("METADATA_PREVIEW_REVOKED");
                    }
                }
            return snapshot;
    }

}

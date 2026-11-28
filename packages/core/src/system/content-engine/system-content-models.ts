import { BadRequestException, ConflictException, HttpException, NotFoundException, ServiceUnavailableException } from "@nestjs/common";
import { isContentReferenceValue } from "@mosaic-base/site-contract";
import { ARTICLE_COLLECTION, CATEGORY_COLLECTION, nativeArticleCollections } from "../article/article-content-model";
import { nativeI18nCollections, TRANSLATIONS } from "../i18n/i18n-content-model";
import { nativeSiteCollections, SITE_PRESENTATION } from "../site/site-content-model";
import { activationConflict, applyRecordPatch, referenceField, validateModelFields, validModelIcon } from "../managed-content/managed-content.definition";
import { ManagedContentError } from "../managed-content/managed-content.errors";
import type { ContentAuthoringValue, ContentFieldDefinition, ContentLocales, ContentModelDefinition, ContentValue } from "../managed-content/managed-content.types";
import type { ContentEngine, ContentTransaction } from "./content-engine.service";

export const ARTICLE_MODEL_KEY = "_articles";
export const TRANSLATION_MODEL_KEY = "_translation-entries";
export const CATEGORY_MODEL_KEY = "_categories";
export const SITE_MODEL_KEY = "_site-presentation";
export type ExtensionValues = Record<string, ContentAuthoringValue>;
export type ExtensionPatch = Record<string, ContentAuthoringValue | null>;
export type ExtensionInput = { extensions?: ExtensionPatch; expectedDefinitionRevision?: number };
export type ExtensionState = { definitionRevision: number; fields: ContentFieldDefinition[] };
type ExtensionDefinition = { fields: ContentFieldDefinition[]; icon?: string | null };
type ExtensionRow = { revision: string; candidateRevision: string; active: ExtensionDefinition; candidate: ExtensionDefinition | null };

const locked = (fields: { name: string }[]) => ["id", ...fields.map(field => field.name)];
const articleCollections = nativeArticleCollections();
const models = [
    { key: ARTICLE_MODEL_KEY, label: { "en-US": "Articles", "zh-CN": "文章" }, href: "/articles", icon: "file-text", resource: "platform:content", allowPublic: true,
        lockedFields: locked(articleCollections.find(row => row.slug === ARTICLE_COLLECTION).fields) },
    { key: TRANSLATION_MODEL_KEY, label: { "en-US": "Translation entries", "zh-CN": "翻译词条" }, href: "/i18n", icon: "languages", resource: "platform:i18n", allowPublic: false,
        lockedFields: [...locked(nativeI18nCollections().find(row => row.slug === TRANSLATIONS).fields), "key"] },
    { key: CATEGORY_MODEL_KEY, label: { "en-US": "Categories", "zh-CN": "文章分类" }, href: "/categories", icon: "tags", resource: "platform:content", allowPublic: true,
        lockedFields: locked(articleCollections.find(row => row.slug === CATEGORY_COLLECTION).fields) },
    { key: SITE_MODEL_KEY, label: { "en-US": "Site presentation", "zh-CN": "站点展示" }, href: "/site", icon: "globe", resource: "platform:document", allowPublic: true,
        lockedFields: locked(nativeSiteCollections().find(row => row.slug === SITE_PRESENTATION).fields) },
];

const empty: ExtensionState = { definitionRevision: 0, fields: [] };
const match = "owner_kind = 'system' AND owner_key = 'mosaic' AND model_key = $1";

export function systemModelOf(key: string) {
    const model = models.find(item => item.key === key);
    if (!model) throw new NotFoundException("CONTENT_MODEL_NOT_FOUND");
    return model;
}

function definition(fields: ContentFieldDefinition[]): ContentModelDefinition {
    return { kind: "multiple", modelKey: "", label: {}, menu: { group: "general", groupLabel: {}, order: 100 }, listColumns: [], fields };
}

function asHttp(error: unknown): never {
    if (!(error instanceof ManagedContentError)) throw error;
    throw new HttpException({ failureCode: error.failureCode, message: error.message, fields: error.fields, details: error.details }, error.status);
}

async function rows(engine: ContentEngine, req: ContentTransaction, key?: string, lock?: "share" | "update") {
    const where = key ? match : "owner_kind = 'system' AND owner_key = 'mosaic'";
    return engine.queryTransaction<ExtensionRow & { key: string }>(req, `SELECT model_key AS key,
        definition_revision AS revision, candidate_revision AS "candidateRevision", active, candidate
        FROM managed_models WHERE ${where}${lock === "share" ? " FOR SHARE" : lock === "update" ? " FOR UPDATE" : ""}`, key ? [key] : []);
}

function requiredRow(row: ExtensionRow | undefined) {
    if (!row) throw new ServiceUnavailableException("SYSTEM_CONTENT_MODEL_NOT_INITIALIZED");
    return row;
}

export async function systemExtensionFields(engine: ContentEngine | undefined, key: string, req?: ContentTransaction, lock = false): Promise<ExtensionState> {
    if (!engine?.supportsTransactions) return empty;
    if (!req) return engine.transaction(tx => systemExtensionFields(engine, key, tx, lock));
    const row = requiredRow((await rows(engine, req, key, lock ? "share" : undefined))[0]);
    return { definitionRevision: Number(row.revision), fields: row.active.fields };
}

export function applySystemExtensions(state: ExtensionState, input: ExtensionInput, current?: ExtensionValues | null): ExtensionValues | null {
    if (input.extensions === undefined) return current ?? null;
    if (!Number.isSafeInteger(input.expectedDefinitionRevision) || input.expectedDefinitionRevision < 1) {
        throw new BadRequestException("CONTENT_DEFINITION_REVISION_REQUIRED");
    }
    if (input.expectedDefinitionRevision !== state.definitionRevision) {
        throw new ConflictException({ failureCode: "CONTENT_REVISION_CONFLICT", message: "CONTENT_REVISION_CONFLICT", definitionRevision: state.definitionRevision });
    }
    if (!input.extensions || typeof input.extensions !== "object" || Array.isArray(input.extensions)) {
        throw new BadRequestException("CONTENT_EXTENSIONS_INVALID");
    }
    try {
        const { content } = applyRecordPatch({
            definition: definition(state.fields), current: { shared: current ?? {}, localized: {} },
            patch: { shared: input.extensions }, locales: { defaultLanguage: "", enabledLanguages: [] }, allowReferences: true,
        });
        return Object.keys(content.shared).length ? content.shared : null;
    } catch (error) { return asHttp(error); }
}

export function systemExtensionReferenceFields(state: ExtensionState, publicOnly = true) {
    return Object.fromEntries(state.fields.filter(field => !publicOnly || field.public).map(field => [field.key, referenceField(field, true)]));
}

export function publicSystemExtensions(state: ExtensionState, values?: ExtensionValues | null): Record<string, ContentValue> | undefined {
    if (!values) return undefined;
    const entries = state.fields.filter(field => field.public && Object.hasOwn(values, field.key) && !isContentReferenceValue(values[field.key]))
        .map(field => [field.key, values[field.key] as ContentValue] as const);
    return entries.length ? Object.fromEntries(entries) : undefined;
}

function view(model: ReturnType<typeof systemModelOf>, row: ExtensionRow) {
    const { resource, ...metadata } = model;
    return { ...metadata, defaultIcon: model.icon, icon: row.active.icon ?? model.icon, canExtend: true, definitionRevision: Number(row.revision),
        candidateRevision: Number(row.candidateRevision), fields: row.active.fields, candidate: row.candidate?.fields ?? null,
        candidateIcon: row.candidate?.icon ?? null };
}

export async function listSystemModels(engine: ContentEngine) {
    if (!engine.supportsTransactions) return [];
    const stored = await engine.transaction(req => rows(engine, req));
    return models.map(model => view(model, requiredRow(stored.find(row => row.key === model.key))));
}

export async function systemModelNavigation(engine: ContentEngine) {
    return (await listSystemModels(engine)).map(({ href, icon }) => ({ href, icon }));
}

function expectedCandidate(input: unknown): number {
    if (!Number.isSafeInteger(input) || (input as number) < 0) throw new BadRequestException("CONTENT_CANDIDATE_REVISION_REQUIRED");
    return input as number;
}

export async function changeSystemModel(engine: ContentEngine, key: string, input: { expectedCandidateRevision?: number; fields?: unknown; icon?: unknown },
    operation: "candidate" | "activate", locales: () => Promise<ContentLocales>) {
    const model = systemModelOf(key);
    if (!engine.supportsTransactions) throw new NotFoundException("CONTENT_MODEL_NOT_EXTENSIBLE");
    if (!input || typeof input !== "object" || Array.isArray(input) || Object.keys(input).some(key =>
        key !== "expectedCandidateRevision" && (operation !== "candidate" || (key !== "fields" && key !== "icon")))) {
        throw new BadRequestException("CONTENT_DEFINITION_INVALID");
    }
    const supplied = expectedCandidate(input?.expectedCandidateRevision);
    let fields: ContentFieldDefinition[];
    if (operation === "candidate") {
        if (input.icon !== undefined && input.icon !== null && !validModelIcon(input.icon)) throw new BadRequestException("CONTENT_MODEL_ICON_INVALID");
        try { fields = validateModelFields(input?.fields, await locales(), true); }
        catch (error) { return asHttp(error); }
        for (const field of fields) {
            if (model.lockedFields.includes(field.key) || ["constructor", "prototype", "createdAt", "updatedAt", "status"].includes(field.key)
                || field.required || field.localized || field.filterable || (!model.allowPublic && field.public)) {
                throw new BadRequestException({ failureCode: "CONTENT_DEFINITION_INVALID", message: `Unsupported extension field: ${field.key}` });
            }
        }
    }
    return engine.transaction(async req => {
        const row = requiredRow((await rows(engine, req, key, "update"))[0]);
        if (Number(row.candidateRevision) !== supplied) throw new ConflictException({ failureCode: "CONTENT_CANDIDATE_MODIFIED", message: "CONTENT_CANDIDATE_MODIFIED" });
        if (operation === "candidate") {
            const icon = input.icon === undefined ? (row.candidate ?? row.active).icon : input.icon as string | null;
            await engine.queryTransaction(req, `UPDATE managed_models SET candidate = $2::jsonb,
                candidate_revision = candidate_revision + 1, updated_at = now() WHERE ${match}`, [key, JSON.stringify({ fields, icon })]);
        } else {
            if (!row.candidate) throw new BadRequestException("CONTENT_CANDIDATE_REQUIRED");
            const incompatible = activationConflict(definition(row.active.fields), definition(row.candidate.fields));
            if (incompatible) asHttp(incompatible);
            await engine.queryTransaction(req, `UPDATE managed_models SET active = candidate, candidate = NULL,
                definition_revision = definition_revision + 1, candidate_revision = candidate_revision + 1, updated_at = now() WHERE ${match}`, [key]);
        }
        return view(model, requiredRow((await rows(engine, req, key))[0]));
    });
}

import { canonicalLanguageTag, defaultSiteConfig, parseSiteConfig } from "@mosaic-base/site-contract";
import type { ManagedSiteConfig, SiteEditBaseline, SiteWriteInput, SiteLanguageImpactPreview } from "./contracts";
import { parseExtensionInput, type EditableExtensionValue } from "./content-models-contract";
import { isContentReference, readMetadataReferences, type MetadataReferences } from "./content-references";

const record = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid site management response");
  return value as Record<string, unknown>;
};
const revision = (value: unknown): number => {
  if (!Number.isSafeInteger(value) || Number(value) < 0 || Number(value) >= 2147483647) throw new Error("Invalid site revision");
  return Number(value);
};
export function parseManagedSite(value: unknown): ManagedSiteConfig {
  const data = record(value);
  const baseline = data.presentationRevision !== undefined || data.policyRevision !== undefined
    ? { presentationRevision: revision(data.presentationRevision), policyRevision: revision(data.policyRevision) }
    : {};
  const extensions = data.extensions === undefined ? undefined : record(data.extensions);
  const metadataReferences = readMetadataReferences(data.metadataReferences);
  if (extensions && Object.values(extensions).some(value => !["string", "number", "boolean"].includes(typeof value) && !isContentReference(value))) throw new Error("Invalid site extensions");
  return { config: parseSiteConfig(data.config), revision: revision(data.revision), ...baseline,
    ...(extensions && { extensions: extensions as Record<string, EditableExtensionValue> }), ...(metadataReferences && { metadataReferences }) };
}
export function siteEditBaseline(site: ManagedSiteConfig): SiteEditBaseline {
  if (site.presentationRevision !== undefined && site.policyRevision !== undefined) {
    return { expectedPresentationRevision: site.presentationRevision, expectedPolicyRevision: site.policyRevision };
  }
  return { expectedRevision: site.revision };
}

export function parseSiteDraftConfig(value: unknown, references?: MetadataReferences) {
  if (!references) return parseSiteConfig(value);
  const config = record(value);
  const copy = Object.fromEntries(Object.entries(record(config.copy)).map(([tag, raw]) => {
    const locale = canonicalLanguageTag(tag);
    if (!locale || !Object.hasOwn(references, `copy.${locale}.name`)) return [tag, raw];
    const content = record(raw);
    const name = content.name;
    if (name !== undefined && (typeof name !== "string" || name.trim())) return [tag, content];
    return [tag, { ...content, name: defaultSiteConfig().copy["en-US"].name }];
  }));
  return parseSiteConfig({ ...config, copy });
}

export function parseSiteWrite(value: unknown, preview = false): SiteWriteInput {
  const data = record(value);
  const paired = data.expectedPresentationRevision !== undefined || data.expectedPolicyRevision !== undefined;
  const baselines = paired ? ["expectedPresentationRevision", "expectedPolicyRevision"] : ["expectedRevision"];
  if (Object.keys(data).some(key => !["config", ...baselines, ...(paired ? ["extensions", "expectedDefinitionRevision", "metadataReferences"] : []), ...(preview ? [] : ["confirmation"])].includes(key))) throw new Error("Invalid site fields");
  if (data.confirmation !== undefined && (typeof data.confirmation !== "string" || !data.confirmation || data.confirmation.length > 2048)) throw new Error("Invalid confirmation");
  const baseline = paired
    ? { expectedPresentationRevision: revision(data.expectedPresentationRevision), expectedPolicyRevision: revision(data.expectedPolicyRevision) }
    : { expectedRevision: revision(data.expectedRevision) };
  const metadataReferences = readMetadataReferences(data.metadataReferences);
  return { config: parseSiteDraftConfig(data.config, metadataReferences), ...baseline, ...parseExtensionInput(data),
    ...(metadataReferences && { metadataReferences }), ...(data.confirmation === undefined ? {} : { confirmation: data.confirmation as string }) };
}
export function parseSiteImpact(value: unknown): SiteLanguageImpactPreview {
  const data = record(value), impact = record(data.impact), language = record(impact.defaultLanguage);
  const strings = (value: unknown): value is string[] => Array.isArray(value) && value.every(item => typeof item === "string");
  const count = (value: unknown) => Number.isSafeInteger(value) && Number(value) >= 0;
  if (![data.inputDigest, data.impactDigest].every(value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value)) || typeof data.confirmation !== "string" || !data.confirmation || data.confirmation.length > 2048 ||
    !strings(impact.disabledLanguages) || !strings(impact.removedCopyLanguages) || typeof language.before !== "string" || typeof language.after !== "string" ||
    typeof impact.requiresConfirmation !== "boolean" || !count(impact.affectedArticles) || !Array.isArray(impact.affectedLanguages) || impact.affectedLanguages.some(item => {
      const row = record(item); return typeof row.language !== "string" || !count(row.publishedArticles);
    })) throw new Error("Invalid site language impact");
  return { expectedRevision: revision(data.expectedRevision), inputDigest: data.inputDigest as string, impactDigest: data.impactDigest as string, confirmation: data.confirmation, impact: impact as unknown as SiteLanguageImpactPreview["impact"] };
}

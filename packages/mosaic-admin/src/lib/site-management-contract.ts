import { parseSiteConfig } from "@mosaic-base/site-contract";
import type { ManagedSiteConfig, SiteWriteInput, SiteLanguageImpactPreview } from "./contracts";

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
  return { config: parseSiteConfig(data.config), revision: revision(data.revision) };
}
export function parseSiteWrite(value: unknown, preview = false): SiteWriteInput {
  const data = record(value);
  if (Object.keys(data).some(key => !["config", "expectedRevision", ...(preview ? [] : ["confirmation"])].includes(key))) throw new Error("Invalid site fields");
  if (data.confirmation !== undefined && (typeof data.confirmation !== "string" || !data.confirmation || data.confirmation.length > 2048)) throw new Error("Invalid confirmation");
  return { config: parseSiteConfig(data.config), expectedRevision: revision(data.expectedRevision), ...(data.confirmation === undefined ? {} : { confirmation: data.confirmation as string }) };
}
export function parseSiteImpact(value: unknown): SiteLanguageImpactPreview {
  const data = record(value), impact = record(data.impact), language = record(impact.defaultLanguage);
  const strings = (value: unknown): value is string[] => Array.isArray(value) && value.every(item => typeof item === "string");
  const count = (value: unknown) => Number.isSafeInteger(value) && Number(value) >= 0;
  if (![data.inputDigest, data.impactDigest].every(value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value)) || typeof data.confirmation !== "string" || !data.confirmation || data.confirmation.length > 2048 ||
    !strings(impact.disabledLanguages) || !strings(impact.removedCopyLanguages) || typeof language.before !== "string" || typeof language.after !== "string" ||
    typeof impact.requiresConfirmation !== "boolean" || !count(impact.affectedArticles) || !Array.isArray(impact.affectedLanguages) || impact.affectedLanguages.some(item => {
      const row = record(item); return typeof row.language !== "string" || !count(row.publishedArticles) || typeof row.pathPrefix !== "string";
    })) throw new Error("Invalid site language impact");
  return { expectedRevision: revision(data.expectedRevision), inputDigest: data.inputDigest as string, impactDigest: data.impactDigest as string, confirmation: data.confirmation, impact: impact as unknown as SiteLanguageImpactPreview["impact"] };
}

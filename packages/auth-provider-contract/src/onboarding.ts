import type { ProviderMethod } from "./service-protocol";
import type { ProviderInspectionAdapter } from './inspection';
import { assertSettingsDescriptor, type ProviderSettingsDescriptor, type ProviderSettingsSnapshot, type ProviderSettingsChange } from "./settings";
import type { ProviderInspectionContext } from './inspection';
/**
 * Framework-neutral onboarding contract. Provider adapters implement this
 * contract in the monorepo first; a stable adapter can later be extracted
 * into its own package without changing the API/UI behavior.
 */
export type OnboardingProviderKind = string;
export type OnboardingFieldType = "string" | "url" | "secret" | "select" | "number" | "boolean";
export type ProviderUiTranslations = Record<string, { label?: string; help?: string; name?: string; displayName?: string }>;

export interface OnboardingFieldDefinition {
  key: string;
  label: string;
  i18n?: ProviderUiTranslations;
  type: OnboardingFieldType;
  required?: boolean;
  public?: boolean;
  help?: string;
  /** A concrete non-secret example; unlike help, this is safe as input placeholder text. */
  placeholder?: string;
  pattern?: string;
  options?: Array<{ value: string; label: string }>;
  defaultValue?: string | number | boolean;
  advanced?: boolean;
  readOnly?: boolean;
  disabled?: boolean;
  multiline?: boolean;
}

export interface OnboardingValidationError {
  field: string;
  message: string;
}

export interface OnboardingValidationResult {
  valid: boolean;
  errors: OnboardingValidationError[];
}

export interface OnboardingNormalizedConfig {
  publicConfig: Record<string, unknown>;
  runtimeSecret?: Record<string, string>;
}

export interface OnboardingDiscoverySnapshot {
  scope?: Record<string, string | null>;
  providerKind: OnboardingProviderKind;
  discoveredAt: string;
  expiresAt: string;
  resources: Array<Record<string, unknown>>;
  redacted: boolean;
  complete?: boolean;
  methods?: ProviderMethod[];
  warnings?: string[];
  applications?: Array<{ clientId: string; name: string; appType?: string }>;
}

export interface OnboardingPlanAction {
  action: "create" | "update" | "reuse" | "bind" | "external-write" | "warning";
  resource: string;
  key: string;
  summary: string;
  highImpact?: boolean;
}

export interface OnboardingPlan {
  runId: string;
  version: number;
  providerKind: OnboardingProviderKind;
  mode: "manual" | "managed";
  expiresAt: string;
  actions: OnboardingPlanAction[];
  publicPreview: Record<string, unknown>;
  permissionSummary: string[];
  configFingerprint: string;
}

export interface OnboardingVerifyResult {
  ok: boolean;
  checkedAt: string;
  configFingerprint: string;
  summary: string;
  errorCode?: string;
}

export interface OnboardingAdapterManifest {
  admin?: { panelKey: string };
  runtimePublicFields?: string[];
  identityFields?: string[];
  settings?: ProviderSettingsDescriptor;
  displayName?: string;
  i18n?: ProviderUiTranslations;
  sourceKind?: "integration" | "direct" | "local";
  sourcePublicFields?: OnboardingFieldDefinition[];
  providerKind: OnboardingProviderKind;
  driverKey: string;
  contractVersion: string;
  capabilities: Array<"manual" | "managed" | "discover" | "verify" | "external-write">;
  minimumProvisioningScopes?: string[];
  /** Credential fields identifying the immutable upstream management scope (not secret values). */
  managementIdentityFields?: string[];
  runtimeMethods?: Record<string, { driverKey: string; methodKind: string; mode: "redirect" | "form" | "custom-ui" }>;
  /** Deployed adapter may describe dynamic method names, only within these fixed execution protocols. */
  contactProofSources?: { email?: string[]; phone?: string[] };
  identityEvidenceCapability?: { protocol: "optimus-oidc-evidence/v1"; sources: { email?: string; phone?: string } };
  runtimeMethodFamilies?: Array<{ driverKey: string; mode: "redirect" | "form" | "custom-ui" }>;
  manualPublicFields: OnboardingFieldDefinition[];
  runtimeSecretFields: OnboardingFieldDefinition[];
  provisioningCredentialFields: OnboardingFieldDefinition[];
}

export interface OnboardingAdapter extends Partial<ProviderInspectionAdapter> {
  readonly manifest: OnboardingAdapterManifest;
  validateManual(input: Record<string, unknown>): OnboardingValidationResult;
  normalizeManual(input: Record<string, unknown>): OnboardingNormalizedConfig;
  normalizeSource?(input: Record<string, unknown>): OnboardingNormalizedConfig;
  validateRuntimeSecret?(input: Record<string, string>): void;
  readSettings?(context: ProviderInspectionContext): Promise<ProviderSettingsSnapshot>;
  updateSettings?(context: ProviderInspectionContext, change: ProviderSettingsChange): Promise<ProviderSettingsSnapshot>;
  /** Optional management execution; discovery permission does not grant identity proof trust. */
  discover?(credentials: Record<string, string>, context: { publicConfig: Record<string, unknown> }): Promise<OnboardingDiscoverySnapshot>;
}

export function validateFields(
  definitions: OnboardingFieldDefinition[],
  input: Record<string, unknown>,
): OnboardingValidationResult {
  const errors: OnboardingValidationError[] = [];
  for (const field of definitions) {
    const value = input[field.key];
    const missing = value === undefined || value === null || value === "";
    if (field.required && missing) {
      errors.push({ field: field.key, message: `${field.label} is required` });
      continue;
    }
    if (missing) continue;
    if (field.type === "boolean") {
      if (typeof value !== "boolean") errors.push({ field: field.key, message: `${field.label} must be boolean` });
      continue;
    }
    if (field.type === "number") {
      if (typeof value !== "number" || !Number.isFinite(value)) errors.push({ field: field.key, message: `${field.label} must be a number` });
      continue;
    }
    if (typeof value !== "string") {
      errors.push({ field: field.key, message: `${field.label} must be a string` });
      continue;
    }
    if (field.type === "url") {
      try {
        const parsed = new URL(value);
        if (!/^https?:$/.test(parsed.protocol)) throw new Error("unsupported protocol");
      } catch {
        errors.push({ field: field.key, message: `${field.label} must be an HTTP(S) URL` });
      }
    }
    if (field.pattern && !new RegExp(field.pattern).test(value)) {
      errors.push({ field: field.key, message: `${field.label} has an invalid format` });
    }
    if (field.options && !field.options.some((option) => option.value === value)) {
      errors.push({ field: field.key, message: `${field.label} is not supported` });
    }
  }
  return { valid: errors.length === 0, errors };
}

export class OnboardingAdapterRegistry {
  private readonly adapters = new Map<string, OnboardingAdapter>();

  constructor(private readonly allowlist: string[] = []) {}

  register(adapter: OnboardingAdapter): void {
    const manifest = adapter.manifest;
    if (!/^[a-z][a-z0-9-]{0,63}$/.test(manifest.providerKind)) {
      throw new Error(`Invalid onboarding provider kind: ${manifest.providerKind}`);
    }
    if (!/^\d+\.\d+\.\d+$/.test(manifest.contractVersion)) {
      throw new Error(`Invalid onboarding contract version for ${manifest.providerKind}`);
    }
    if (this.allowlist.length && !this.allowlist.includes(manifest.providerKind)) {
      throw new Error(`Onboarding provider is not allowlisted: ${manifest.providerKind}`);
    }
    if (this.adapters.has(manifest.providerKind)) {
      throw new Error(`Duplicate onboarding provider kind: ${manifest.providerKind}`);
    }
    if (manifest.settings) assertSettingsDescriptor(manifest.settings);
    for (const family of manifest.runtimeMethodFamilies || []) {
      if (!/^[a-z][a-z0-9-]{0,63}$/.test(family.driverKey) || !['redirect', 'form', 'custom-ui'].includes(family.mode)) throw new Error('Invalid runtime method family');
    }
    this.adapters.set(manifest.providerKind, adapter);
  }

  get(providerKind: string): OnboardingAdapter {
    const adapter = this.adapters.get(providerKind);
    if (!adapter) throw new Error(`Unknown onboarding provider: ${providerKind}`);
    return adapter;
  }

  list(): OnboardingAdapterManifest[] {
    return Array.from(this.adapters.values()).map((adapter) => adapter.manifest);
  }
}

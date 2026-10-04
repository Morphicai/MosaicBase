import type { AuthProviderConnection, AuthProviderDriver } from "./index";
import type {
  OnboardingAdapterManifest,
  OnboardingDiscoverySnapshot,
  OnboardingNormalizedConfig,
  OnboardingValidationResult,
  OnboardingAdapter,
} from "./onboarding";
import type { ProviderMethod } from "./service-protocol";
import { assertSettingsDescriptor, type ProviderSettingsSnapshot, type ProviderSettingsChange, type ProviderSettingsPreview } from "./settings";

/** Management capabilities are declared by a Provider Extension manifest. */
export type ManagementCapability =
  | "oauth2"
  | "pat"
  | "m2m-client-credentials"
  | "runtime-probe"
  | "managed-discovery"
  | "token-refresh"
  | "token-revoke";

export type ManagementStatus =
  | "disconnected"
  | "authorized"
  | "scope_insufficient"
  | "syncing"
  | "degraded"
  | "reauthorization_required";

export interface ProviderExtensionManifest extends OnboardingAdapterManifest {
  /** Management methods available for this provider instance. */
  managementCapabilities?: ManagementCapability[];
}

export interface ProviderConfigAdapter extends OnboardingAdapter {}

export interface ManagementAuthorizeInput {
  redirectUri: string;
  state: string;
  codeChallenge?: string;
  codeChallengeMethod?: "S256";
  requestedScope?: readonly string[];
  providerScope?: Record<string, string | null>;
}

export interface ManagementAuthorizeResult {
  authorizationUrl: string;
  providerKind: string;
  expiresAt: string;
}

export interface ManagementCallbackInput {
  code: string;
  state: string;
  redirectUri: string;
  codeVerifier?: string;
}

/** Raw grant exists only inside the server-side management flow. */
export interface ManagementTokenSet {
  accessToken: string;
  refreshToken?: string;
  tokenType?: string;
  expiresAt?: string;
  scopes?: string[];
  providerScope?: Record<string, string | null>;
}

/** Persisted management state never exposes token material to Controllers or SDKs. */
export interface ManagementGrantMetadata {
  providerKind: string;
  credentialRef: string;
  scopes: string[];
  providerScope: Record<string, string | null>;
  status: ManagementStatus;
  accessTokenExpiresAt?: string;
  checkedAt?: string;
}

export interface ManagementContext {
  providerKind: string;
  integrationKey: string;
  publicConfig: Record<string, unknown>;
  providerScope?: Record<string, string | null>;
  signal?: AbortSignal;
}

export interface ManagementResource {
  key: string;
  displayName: string;
  scope: Record<string, string | null>;
  metadata?: Record<string, string>;
}

export interface ProviderManagementAdapter {
  readonly providerKind: string;
  readonly capabilities: readonly ManagementCapability[];
  authenticate?(credentials: Record<string, string>): Promise<ManagementTokenSet>;
  authorize?(input: ManagementAuthorizeInput): ManagementAuthorizeResult | Promise<ManagementAuthorizeResult>;
  exchangeCallback?(input: ManagementCallbackInput): Promise<ManagementTokenSet>;
  refresh?(token: ManagementTokenSet): Promise<ManagementTokenSet>;
  revoke?(token: ManagementTokenSet): Promise<void>;
  listResources?(token: ManagementTokenSet, context?: ManagementContext): Promise<ManagementResource[]>;
  discover?(
    token: ManagementTokenSet,
    context: ManagementContext,
  ): Promise<OnboardingDiscoverySnapshot>;
  readSettings?(token: ManagementTokenSet, context: ManagementContext): Promise<ProviderSettingsSnapshot>;
  validateSettingsChange?(context: ManagementContext, current: ProviderSettingsSnapshot, change: ProviderSettingsChange): ProviderSettingsPreview;
  updateSettings?(token: ManagementTokenSet, context: ManagementContext, current: ProviderSettingsSnapshot, change: ProviderSettingsChange): Promise<void>;
  /** Server-only credential preparation; Core stores the result, never the UI. */
  prepareRuntimeCredential?(token: ManagementTokenSet, context: ManagementContext): Promise<Record<string, string>>;
  dashboardUrl?(context: ManagementContext): string | null;
}

export interface ProviderProbeInput {
  providerKind: string;
  connection: AuthProviderConnection;
  context: {
    integrationKey?: string;
    realmKey?: string;
    signal?: AbortSignal;
  };
}

export interface ProviderProbeCapabilities {
  signIn: boolean;
  signUp: boolean;
  recovery: boolean;
  emailDelivery?: boolean;
}

export interface ProviderProbeResult {
  status: "ready" | "disabled" | "unknown";
  capabilities: ProviderProbeCapabilities;
  checkedAt: string;
  validUntil: string;
  configFingerprint?: string;
  reasonCode?: string;
  methods?: ProviderMethod[];
}

export interface ProviderProbeAdapter {
  readonly providerKind: string;
  probe(input: ProviderProbeInput): Promise<ProviderProbeResult>;
}

export interface ProviderConformanceClaims {
  /** Config/inspection-only registrations do not claim to test an absent Runtime. */
  runtime?: {
    success: true;
    expired: true;
    replay: true;
    sensitiveOutputRejected: true;
  };
  management?: {
    scopeFailure: true;
    callbackReplay: true;
    redactedDiscovery: true;
  };
  probe?: {
    ready: true;
    disabled: true;
    unknown: true;
    redactedResult: true;
  };
}

export interface ProviderExtension {
  readonly manifest: ProviderExtensionManifest;
  readonly config?: ProviderConfigAdapter;
  readonly runtime?: AuthProviderDriver;
  readonly runtimes?: readonly AuthProviderDriver[];
  readonly management?: ProviderManagementAdapter;
  readonly probe?: ProviderProbeAdapter;
  readonly conformance: ProviderConformanceClaims;
}

/** Deployment-time registry for complete extensions; it never loads code by key. */
export class ProviderExtensionRegistry {
  private readonly extensions = new Map<string, ProviderExtension>();

  constructor(private readonly allowlist: readonly string[] = []) {}

  register(extension: ProviderExtension): void {
    assertProviderExtension(extension);
    const key = extension.manifest.providerKind;
    if (this.allowlist.length > 0 && !this.allowlist.includes(key)) {
      throw new Error(`Provider Extension is not allowlisted: ${key}`);
    }
    if (this.extensions.has(key)) {
      throw new Error(`Provider Extension is registered twice: ${key}`);
    }
    this.extensions.set(key, extension);
  }

  get(providerKind: string): ProviderExtension {
    const extension = this.extensions.get(providerKind);
    if (!extension) throw new Error(`Unknown Provider Extension: ${providerKind}`);
    return extension;
  }

  has(providerKind: string): boolean {
    return this.extensions.has(providerKind);
  }

  list(): ProviderExtensionManifest[] {
    return Array.from(this.extensions.values()).map(extension => extension.manifest);
  }
}

export function assertProviderExtension(extension: ProviderExtension): void {
  const manifest = extension?.manifest;
  if (!manifest || !/^[a-z][a-z0-9-]{0,63}$/.test(manifest.providerKind)) {
    throw new Error("Provider Extension manifest has an invalid providerKind");
  }
  if (!/^\d+\.\d+\.\d+$/.test(manifest.contractVersion)) {
    throw new Error(`Provider Extension ${manifest.providerKind} has an invalid contractVersion`);
  }
  if (!extension.runtime && !extension.runtimes?.length && !extension.management && !extension.probe && !extension.config?.inspect) {
    throw new Error(`Provider Extension ${manifest.providerKind} has no executable capability`);
  }
  if (extension.runtime && extension.runtime.driverKey !== manifest.driverKey) {
    throw new Error(`Provider Extension ${manifest.providerKind} runtime driver does not match its manifest`);
  }
  const declared = new Set([manifest.driverKey, ...Object.values(manifest.runtimeMethods || {}).map(method => method.driverKey)]);
  for (const runtime of extension.runtimes || []) if (!declared.has(runtime.driverKey)) throw new Error('Provider runtime driver does not match its manifest');
  if (extension.config && extension.config.manifest.providerKind !== manifest.providerKind) throw new Error('Provider config adapter does not match its manifest');
  if (extension.management && extension.management.providerKind !== manifest.providerKind) {
    throw new Error(`Provider Extension ${manifest.providerKind} management adapter does not match its manifest`);
  }
  if (extension.probe && extension.probe.providerKind !== manifest.providerKind) {
    throw new Error(`Provider Extension ${manifest.providerKind} probe adapter does not match its manifest`);
  }
  if (extension.management && !manifest.managementCapabilities?.length) {
    throw new Error(`Provider Extension ${manifest.providerKind} must declare managementCapabilities`);
  }
  if (manifest.settings) {
    assertSettingsDescriptor(manifest.settings);
    const serviceSettings = extension.config?.readSettings && extension.config?.updateSettings;
    const managementSettings = extension.management?.readSettings && extension.management.validateSettingsChange && extension.management.updateSettings;
    if (!serviceSettings && !managementSettings) throw new Error("Provider settings require a complete management adapter");
  }
}

export function assertProviderProbeResult(result: ProviderProbeResult): void {
  if (!result || !["ready", "disabled", "unknown"].includes(result.status)) {
    throw new Error("Provider Probe result has an invalid status");
  }
  if (!result.capabilities || typeof result.capabilities.signIn !== "boolean" ||
      typeof result.capabilities.signUp !== "boolean" || typeof result.capabilities.recovery !== "boolean") {
    throw new Error("Provider Probe result has invalid capabilities");
  }
  if (!Number.isFinite(Date.parse(result.checkedAt)) || !Number.isFinite(Date.parse(result.validUntil))) {
    throw new Error("Provider Probe result has invalid timestamps");
  }
  if (result.status === "unknown" && !result.reasonCode) {
    throw new Error("Unknown Provider Probe result requires a reasonCode");
  }
}

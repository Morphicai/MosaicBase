/**
 * Public, framework-neutral contract for Optimus' built-in password Provider.
 *
 * It deliberately describes only user-visible policy. Password hashing,
 * rate limits, anti-enumeration responses and transaction TTL stay server
 * security baselines and cannot be supplied through this object.
 */
export const LOCAL_PASSWORD_DRIVER_KEY = "local-password";
export const LOCAL_PASSWORD_CONNECTION_KEY = "username-password";
export const LOCAL_PASSWORD_POLICY_VERSION = 1 as const;

export type LocalPasswordIdentifierKind = "username" | "email" | "phone";

export interface LocalPasswordSecurityBaseline {
  readonly minimumPasswordLength: number;
  readonly maximumPasswordLength: number;
  readonly supportedIdentifierKinds: readonly LocalPasswordIdentifierKind[];
}

/** Immutable server-side floor. Connection policy can only be stricter. */
export const LOCAL_PASSWORD_SECURITY_BASELINE: LocalPasswordSecurityBaseline = Object.freeze({
  minimumPasswordLength: 8,
  maximumPasswordLength: 128,
  supportedIdentifierKinds: Object.freeze(["username", "email", "phone"] as const),
});

/** Safe subset that may be persisted in a Connection's public configuration. */
export interface LocalPasswordPolicy {
  version: typeof LOCAL_PASSWORD_POLICY_VERSION;
  loginIdentifiers: LocalPasswordIdentifierKind[];
  registrationEnabled: boolean;
  password: {
    minimumLength: number;
    maximumLength: number;
  };
  /** Disabled until a separately configured, verified delivery channel exists. */
  recoveryEnabled: boolean;
  /** A future verified-contact flow may enable this; it never trusts a raw claim. */
  requireVerifiedIdentifier: boolean;
}

export interface LocalPasswordPolicyValidationError {
  field: string;
  message: string;
}

export interface LocalPasswordPolicyValidationResult {
  valid: boolean;
  errors: LocalPasswordPolicyValidationError[];
  policy?: LocalPasswordPolicy;
}

export interface NativeCredentialRequestDescriptor {
  kind: "credential-request";
  providerKind: "username-password";
  connectionKey: string;
  identifierKinds: LocalPasswordIdentifierKind[];
  password: {
    minimumLength: number;
    maximumLength: number;
  };
  registrationEnabled: boolean;
  recoveryEnabled: boolean;
  requireVerifiedIdentifier: boolean;
}

export const DEFAULT_LOCAL_PASSWORD_POLICY: LocalPasswordPolicy = Object.freeze({
  version: LOCAL_PASSWORD_POLICY_VERSION,
  // Preserve the old login ergonomics while new Connection Policies may be stricter.
  loginIdentifiers: ["username", "email", "phone"] as LocalPasswordIdentifierKind[],
  registrationEnabled: true,
  password: { minimumLength: LOCAL_PASSWORD_SECURITY_BASELINE.minimumPasswordLength, maximumLength: LOCAL_PASSWORD_SECURITY_BASELINE.maximumPasswordLength },
  recoveryEnabled: false,
  requireVerifiedIdentifier: false,
});

/**
 * Validates and copies the safe, serializable Policy. Unknown keys are
 * rejected: accepting them would silently turn a public Connection config
 * into a backdoor for hash/rate-limit/security toggles.
 */
export function validateLocalPasswordPolicy(input: unknown): LocalPasswordPolicyValidationResult {
  if (!isRecord(input)) return invalid("policy", "Local password policy must be an object");
  const errors: LocalPasswordPolicyValidationError[] = [];
  const allowed = new Set(["version", "loginIdentifiers", "registrationEnabled", "password", "recoveryEnabled", "requireVerifiedIdentifier"]);
  for (const key of Object.keys(input)) {
    if (!allowed.has(key)) errors.push({ field: key, message: `Unsupported local password policy field: ${key}` });
  }

  const version = input.version;
  if (version !== LOCAL_PASSWORD_POLICY_VERSION) {
    errors.push({ field: "version", message: `Local password policy version must be ${LOCAL_PASSWORD_POLICY_VERSION}` });
  }

  const loginIdentifiers = input.loginIdentifiers;
  const identifiers = Array.isArray(loginIdentifiers) ? loginIdentifiers : [];
  if (!Array.isArray(loginIdentifiers) || identifiers.length === 0) {
    errors.push({ field: "loginIdentifiers", message: "At least one login identifier is required" });
  }
  const acceptedIdentifiers: LocalPasswordIdentifierKind[] = [];
  for (const kind of identifiers) {
    if (!LOCAL_PASSWORD_SECURITY_BASELINE.supportedIdentifierKinds.includes(kind as LocalPasswordIdentifierKind)) {
      errors.push({ field: "loginIdentifiers", message: `Unsupported login identifier: ${String(kind)}` });
      continue;
    }
    if (!acceptedIdentifiers.includes(kind as LocalPasswordIdentifierKind)) acceptedIdentifiers.push(kind as LocalPasswordIdentifierKind);
  }

  const registrationEnabled = input.registrationEnabled;
  if (typeof registrationEnabled !== "boolean") errors.push({ field: "registrationEnabled", message: "registrationEnabled must be boolean" });
  const recoveryEnabled = input.recoveryEnabled;
  if (typeof recoveryEnabled !== "boolean") errors.push({ field: "recoveryEnabled", message: "recoveryEnabled must be boolean" });
  const requireVerifiedIdentifier = input.requireVerifiedIdentifier;
  if (typeof requireVerifiedIdentifier !== "boolean") errors.push({ field: "requireVerifiedIdentifier", message: "requireVerifiedIdentifier must be boolean" });

  const password = input.password;
  const minimumLength = isRecord(password) ? password.minimumLength : undefined;
  const maximumLength = isRecord(password) ? password.maximumLength : undefined;
  if (!isRecord(password) || Object.keys(password).some((key) => key !== "minimumLength" && key !== "maximumLength")) {
    errors.push({ field: "password", message: "password must contain only minimumLength and maximumLength" });
  }
  if (!isInteger(minimumLength) || minimumLength < LOCAL_PASSWORD_SECURITY_BASELINE.minimumPasswordLength) {
    errors.push({ field: "password.minimumLength", message: `minimumLength must be at least ${LOCAL_PASSWORD_SECURITY_BASELINE.minimumPasswordLength}` });
  }
  if (!isInteger(maximumLength) || maximumLength > LOCAL_PASSWORD_SECURITY_BASELINE.maximumPasswordLength) {
    errors.push({ field: "password.maximumLength", message: `maximumLength must be at most ${LOCAL_PASSWORD_SECURITY_BASELINE.maximumPasswordLength}` });
  }
  if (isInteger(minimumLength) && isInteger(maximumLength) && minimumLength > maximumLength) {
    errors.push({ field: "password", message: "minimumLength must not exceed maximumLength" });
  }

  if (errors.length > 0) return { valid: false, errors };
  return {
    valid: true,
    errors: [],
    policy: {
      version: LOCAL_PASSWORD_POLICY_VERSION,
      loginIdentifiers: acceptedIdentifiers,
      registrationEnabled: registrationEnabled as boolean,
      password: { minimumLength: minimumLength as number, maximumLength: maximumLength as number },
      recoveryEnabled: recoveryEnabled as boolean,
      requireVerifiedIdentifier: requireVerifiedIdentifier as boolean,
    },
  };
}

/** Throws on invalid input and returns a safe copy suitable for public API output. */
export function parseLocalPasswordPolicy(input: unknown): LocalPasswordPolicy {
  const result = validateLocalPasswordPolicy(input);
  if (!result.valid || !result.policy) throw new Error(result.errors.map((error) => `${error.field}: ${error.message}`).join("; "));
  return result.policy;
}

export function toNativeCredentialRequestDescriptor(connectionKey: string, policy: LocalPasswordPolicy): NativeCredentialRequestDescriptor {
  if (!connectionKey || connectionKey.length > 64) throw new Error("Local password connection key is invalid");
  // Parse again to prevent a hand-constructed object from bypassing the baseline.
  const safe = parseLocalPasswordPolicy(policy);
  return {
    kind: "credential-request",
    providerKind: "username-password",
    connectionKey,
    identifierKinds: [...safe.loginIdentifiers],
    password: { ...safe.password },
    registrationEnabled: safe.registrationEnabled,
    recoveryEnabled: safe.recoveryEnabled,
    requireVerifiedIdentifier: safe.requireVerifiedIdentifier,
  };
}

function invalid(field: string, message: string): LocalPasswordPolicyValidationResult {
  return { valid: false, errors: [{ field, message }] };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function isInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value);
}

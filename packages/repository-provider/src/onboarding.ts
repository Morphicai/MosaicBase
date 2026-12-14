import type { RepositoryProviderKind } from "./contracts";

export const REPOSITORY_ONBOARDING_FLOW_VERSION = 1 as const;
export const REPOSITORY_ONBOARDING_STAGES = [
    "WAITING_EXTERNAL_AUTHORIZATION",
    "CREDENTIAL_STORED",
    "IDENTITY_VERIFIED",
    "SCOPE_CONFIGURED",
] as const;
export type RepositoryOnboardingStage = typeof REPOSITORY_ONBOARDING_STAGES[number];
export type RepositoryOnboardingStrategy = "github-app-manifest" | "access-token";

export interface RepositoryOnboardingCapabilities {
    credentialEnrollment: boolean;
    namespaces: boolean;
    namespaceKinds: string[];
    readOnlyDeployKeys: true;
    webhook: "optional" | "unsupported";
}

export interface RepositoryOnboardingInstanceConstraints {
    requiresHttps: boolean;
    allowsSelfHosted: boolean;
    allowsPrivateNetwork: boolean;
    externalCallbackAvailable: boolean;
}

export interface RepositoryOnboardingDescriptor {
    kind: RepositoryProviderKind;
    displayName: string;
    strategy: RepositoryOnboardingStrategy;
    /** Closed JSON Schema for { provider, strategy, options }. */
    optionsSchema: Record<string, unknown>;
    capabilities: RepositoryOnboardingCapabilities;
    skippedStages: RepositoryOnboardingStage[];
    instanceConstraints: RepositoryOnboardingInstanceConstraints;
}

export type GitHubOnboardingOptions = {
    name: string;
    baseUrl: "https://github.com";
    organization: string;
    webhookEnabled: boolean;
    operatorIds: string[];
};
export type TokenOnboardingOptions = { name: string; baseUrl: string; operatorIds: string[] };
export type RepositoryOnboardingSelection =
    | { provider: "github"; strategy: "github-app-manifest"; options: GitHubOnboardingOptions }
    | { provider: "gitea" | "gitlab"; strategy: "access-token"; options: TokenOnboardingOptions };

const name = { type: "string", pattern: "^[a-z0-9][a-z0-9-]{0,62}$" } as const;
const operatorIds = {
    type: "array", maxItems: 100, uniqueItems: true,
    items: { type: "string", pattern: "^[a-zA-Z0-9_-]{1,64}$" },
} as const;
const baseUrl = { type: "string", minLength: 8, maxLength: 255 } as const;
const closedObject = (properties: Record<string, unknown>, required: string[]) => ({
    type: "object", additionalProperties: false, properties, required,
});

function descriptor(
    kind: RepositoryProviderKind,
    displayName: string,
    strategy: RepositoryOnboardingStrategy,
    options: Record<string, unknown>,
    capabilities: RepositoryOnboardingCapabilities,
    instanceConstraints: RepositoryOnboardingInstanceConstraints,
): RepositoryOnboardingDescriptor {
    return {
        kind, displayName, strategy, capabilities, skippedStages: [], instanceConstraints,
        optionsSchema: closedObject({
            provider: { const: kind }, strategy: { const: strategy }, options,
        }, ["provider", "strategy", "options"]),
    };
}

const tokenOptions = closedObject({ name, baseUrl, operatorIds }, ["name", "baseUrl", "operatorIds"]);
const githubOptions = closedObject({
    name,
    baseUrl: { const: "https://github.com" },
    organization: { type: "string", pattern: "^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,37}[a-zA-Z0-9])?$" },
    webhookEnabled: { type: "boolean" },
    operatorIds,
}, ["name", "baseUrl", "organization", "webhookEnabled", "operatorIds"]);

/** The support catalog is static: configured connections never add or remove entries. */
export const REPOSITORY_ONBOARDING_DESCRIPTORS: readonly RepositoryOnboardingDescriptor[] = [
    descriptor("github", "GitHub.com organization", "github-app-manifest", githubOptions, {
        credentialEnrollment: true, namespaces: true, namespaceKinds: ["organization"], readOnlyDeployKeys: true, webhook: "optional",
    }, { requiresHttps: true, allowsSelfHosted: false, allowsPrivateNetwork: false, externalCallbackAvailable: true }),
    descriptor("gitea", "Gitea", "access-token", tokenOptions, {
        credentialEnrollment: true, namespaces: true, namespaceKinds: ["user", "organization"], readOnlyDeployKeys: true, webhook: "unsupported",
    }, { requiresHttps: true, allowsSelfHosted: true, allowsPrivateNetwork: false, externalCallbackAvailable: false }),
    descriptor("gitlab", "GitLab", "access-token", tokenOptions, {
        credentialEnrollment: true, namespaces: true, namespaceKinds: ["user", "group", "subgroup"], readOnlyDeployKeys: true, webhook: "unsupported",
    }, { requiresHttps: true, allowsSelfHosted: true, allowsPrivateNetwork: false, externalCallbackAvailable: false }),
];

export function repositoryOnboardingDescriptor(kind: RepositoryProviderKind): RepositoryOnboardingDescriptor {
    const found = REPOSITORY_ONBOARDING_DESCRIPTORS.find(item => item.kind === kind);
    if (!found) throw new RepositoryOnboardingInputError("SETUP_CAPABILITY_UNSUPPORTED");
    return cloneDescriptor(found);
}

export class RepositoryOnboardingInputError extends Error {
    constructor(readonly code: "SETUP_INPUT_INVALID" | "SETUP_CAPABILITY_UNSUPPORTED") {
        super(code);
        this.name = "RepositoryOnboardingInputError";
    }
}

/** Runtime validation uses the same per-provider option definitions as the published schemas. */
export function assertRepositoryOnboardingSelection(value: unknown): asserts value is RepositoryOnboardingSelection {
    const selection = object(value);
    const provider = selection.provider;
    const descriptor = REPOSITORY_ONBOARDING_DESCRIPTORS.find(item => item.kind === provider);
    if (!descriptor) throw new RepositoryOnboardingInputError("SETUP_CAPABILITY_UNSUPPORTED");
    exactKeys(selection, ["provider", "strategy", "options"]);
    if (selection.strategy !== descriptor.strategy) throw new RepositoryOnboardingInputError("SETUP_CAPABILITY_UNSUPPORTED");
    const options = object(selection.options);
    if (descriptor.kind === "github") {
        exactKeys(options, ["name", "baseUrl", "organization", "webhookEnabled", "operatorIds"]);
        stringMatching(options.name, name.pattern);
        if (options.baseUrl !== "https://github.com") invalid();
        stringMatching(options.organization, (githubOptions.properties.organization as { pattern: string }).pattern);
        if (typeof options.webhookEnabled !== "boolean") invalid();
    } else {
        exactKeys(options, ["name", "baseUrl", "operatorIds"]);
        stringMatching(options.name, name.pattern);
        if (typeof options.baseUrl !== "string" || options.baseUrl.length < 8 || options.baseUrl.length > 255) invalid();
    }
    assertOperatorIds(options.operatorIds);
}

function object(value: unknown): Record<string, unknown> {
    if (!value || typeof value !== "object" || Array.isArray(value)) invalid();
    return value as Record<string, unknown>;
}
function exactKeys(value: Record<string, unknown>, allowed: string[]): void {
    const keys = Object.keys(value);
    if (keys.length !== allowed.length || keys.some(key => !allowed.includes(key))) invalid();
}
function stringMatching(value: unknown, pattern: string): void {
    if (typeof value !== "string" || !new RegExp(pattern).test(value)) invalid();
}
function assertOperatorIds(value: unknown): void {
    if (!Array.isArray(value) || value.length > 100 || new Set(value).size !== value.length ||
        value.some(item => typeof item !== "string" || !/^[a-zA-Z0-9_-]{1,64}$/.test(item))) invalid();
}
function invalid(): never { throw new RepositoryOnboardingInputError("SETUP_INPUT_INVALID"); }
function cloneDescriptor(value: RepositoryOnboardingDescriptor): RepositoryOnboardingDescriptor {
    return JSON.parse(JSON.stringify(value)) as RepositoryOnboardingDescriptor;
}

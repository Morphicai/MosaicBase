import { BadRequestException } from "@nestjs/common";

export interface AuthDomainLinkPolicy {
    version: 1;
    trustedEmailSources: string[];
    autoLinkEmailSources: string[];
    trustedPhoneSources: string[];
    unverifiedEmailAction: "pending" | "independent";
}

export const DEFAULT_AUTH_DOMAIN_LINK_POLICY: AuthDomainLinkPolicy = {
    version: 1,
    trustedEmailSources: ["google-id-token"],
    autoLinkEmailSources: [],
    trustedPhoneSources: [],
    unverifiedEmailAction: "pending",
};

/** A Domain policy is the minimum proof boundary shared by all its Realms. */
export function parseAuthDomainLinkPolicy(input: unknown): AuthDomainLinkPolicy {
    if (input == null) return { ...DEFAULT_AUTH_DOMAIN_LINK_POLICY };
    if (!input || typeof input !== "object" || Array.isArray(input)) throw invalidPolicy();
    const value = input as Record<string, unknown>;
    if (value.version !== 1 || !["pending", "independent"].includes(String(value.unverifiedEmailAction))) throw invalidPolicy();
    const trustedEmailSources = parseSources(value.trustedEmailSources);
    const autoLinkEmailSources = parseSources(value.autoLinkEmailSources);
    const trustedPhoneSources = parseSources(value.trustedPhoneSources ?? []);
    if (autoLinkEmailSources.some((source) => !trustedEmailSources.includes(source))) throw invalidPolicy();
    return { version: 1, trustedEmailSources, autoLinkEmailSources, trustedPhoneSources, unverifiedEmailAction: value.unverifiedEmailAction as "pending" | "independent" };
}

function parseSources(value: unknown): string[] {
    if (!Array.isArray(value) || value.length > 16 || !value.every((item) => typeof item === "string" && /^[a-z][a-z0-9-]{0,63}$/.test(item))) throw invalidPolicy();
    if (new Set(value).size !== value.length) throw invalidPolicy();
    return [...value];
}

function invalidPolicy(): BadRequestException {
    return new BadRequestException("Identity Domain link policy is invalid");
}

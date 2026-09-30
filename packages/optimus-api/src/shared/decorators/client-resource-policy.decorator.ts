import { SetMetadata } from "@nestjs/common";

export const CLIENT_RESOURCE_POLICY_KEY = "client_resource_policy";

export interface ClientResourcePolicy {
    /** "*" explicitly accepts any enabled scope after session verification. */
    realmKeys: string[];
    identityDomainKeys: string[];
    minimumStrength: 1 | 2;
}

/** Each protected C-end resource names the sessions it accepts. */
export const RequireClientResource = (policy: ClientResourcePolicy) => SetMetadata(CLIENT_RESOURCE_POLICY_KEY, policy);

export function allowsClientResource(
    session: { realm: string; identityDomainKey: string; authStrength: number },
    policy: ClientResourcePolicy,
): boolean {
    return policy.realmKeys.length > 0 && policy.identityDomainKeys.length > 0 &&
        (policy.realmKeys.includes("*") || policy.realmKeys.includes(session.realm)) &&
        (policy.identityDomainKeys.includes("*") || policy.identityDomainKeys.includes(session.identityDomainKey)) &&
        session.authStrength >= policy.minimumStrength;
}

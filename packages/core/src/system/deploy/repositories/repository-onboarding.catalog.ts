import { Injectable, Optional } from "@nestjs/common";
import { createHash } from "node:crypto";
import { REPOSITORY_ONBOARDING_FLOW_VERSION } from "@mosaic-base/repository-provider";
import { DeployDriverRegistry } from "../contract/driver-registry";
import { RepositoryOnboardingRegistry } from "../repositories/repository-onboarding.registry";

export interface OnboardingInstancePolicy {
    requiresHttps: boolean;
    allowsSelfHosted: boolean;
    allowsPrivateNetwork: boolean;
    externalCallbackAvailable: boolean;
}

export const DEFAULT_ONBOARDING_INSTANCE_POLICY: OnboardingInstancePolicy = {
    requiresHttps: true,
    allowsSelfHosted: true,
    allowsPrivateNetwork: false,
    externalCallbackAvailable: true,
};

/** This service intentionally has no connection or Target repository dependency. */
@Injectable()
export class RepositoryOnboardingCatalog {
    constructor(
        private readonly repositories: RepositoryOnboardingRegistry,
        private readonly drivers: DeployDriverRegistry,
        @Optional() private readonly instancePolicy: OnboardingInstancePolicy = DEFAULT_ONBOARDING_INSTANCE_POLICY,
    ) {}

    get() {
        const providers = this.repositories.list().map(descriptor => ({
            ...descriptor,
            instanceConstraints: this.constraints(descriptor.instanceConstraints),
        }));
        const targetDrivers = this.drivers.listProductionDescriptors().map(descriptor => ({
            ...descriptor,
            instanceConstraints: this.constraints(descriptor.instanceConstraints),
        }));
        const support = { providers, targetDrivers, instancePolicy: { ...this.instancePolicy } };
        return {
            flowVersion: REPOSITORY_ONBOARDING_FLOW_VERSION,
            catalogRevision: catalogRevision(support),
            ...support,
        };
    }

    private constraints<T extends OnboardingInstancePolicy>(constraints: T): T {
        return {
            ...constraints,
            requiresHttps: constraints.requiresHttps || this.instancePolicy.requiresHttps,
            allowsSelfHosted: constraints.allowsSelfHosted && this.instancePolicy.allowsSelfHosted,
            allowsPrivateNetwork: constraints.allowsPrivateNetwork && this.instancePolicy.allowsPrivateNetwork,
            externalCallbackAvailable: constraints.externalCallbackAvailable && this.instancePolicy.externalCallbackAvailable,
        };
    }
}

export function catalogRevision(value: unknown): string {
    return createHash("sha256").update(stable(value)).digest("hex");
}

function stable(value: unknown): string {
    if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
    if (value && typeof value === "object") {
        const record = value as Record<string, unknown>;
        return `{${Object.keys(record).sort().map(key => `${JSON.stringify(key)}:${stable(record[key])}`).join(",")}}`;
    }
    return JSON.stringify(value);
}

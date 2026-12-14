import Ajv, { ValidateFunction } from "ajv";
import type { SupplierCapabilities } from "./supplier-contract";

export type TargetDriverExposure = "production" | "test-only";
export type TargetAuthenticationStrategy = "access-token";

export interface TargetDriverInstanceConstraints {
    requiresHttps: boolean;
    allowsSelfHosted: boolean;
    allowsPrivateNetwork: boolean;
    externalCallbackAvailable: boolean;
}

export interface TargetDriverDescriptor {
    driverKey: string;
    displayName: string;
    exposure: TargetDriverExposure;
    strategy: TargetAuthenticationStrategy;
    capabilities: SupplierCapabilities;
    /** Closed JSON Schema for { driverKey, strategy, options }. */
    optionsSchema: Record<string, unknown>;
    instanceConstraints: TargetDriverInstanceConstraints;
}

const validator = new Ajv({ strict: false });
const schemas = new Map<string, ValidateFunction>();

export function acceptsTargetSelection(descriptor: TargetDriverDescriptor, selection: unknown): boolean {
    const key = JSON.stringify(descriptor.optionsSchema);
    let validate = schemas.get(key);
    if (!validate) {
        validate = validator.compile(descriptor.optionsSchema);
        schemas.set(key, validate);
    }
    return validate(selection) === true;
}

import type { TargetDriverDescriptor } from "../contract/target-driver-descriptor";

export const COOLIFY_TARGET_DRIVER_DESCRIPTOR: TargetDriverDescriptor = {
    driverKey: "coolify-api",
    displayName: "Coolify API",
    exposure: "production",
    strategy: "access-token",
    capabilities: {
        envInjection: true,
        healthCheck: true,
        rollback: true,
        failureSummary: true,
        persistentVolumes: true,
        gitDeployKey: true,
        prebuiltImage: true,
        managedCloud: false,
    },
    optionsSchema: {
        type: "object", additionalProperties: false,
        properties: {
            driverKey: { const: "coolify-api" },
            strategy: { const: "access-token" },
            options: {
                type: "object", additionalProperties: false,
                properties: {
                    name: { type: "string", pattern: "^[a-z0-9][a-z0-9-]{0,62}$" },
                    baseUrl: { type: "string", minLength: 8, maxLength: 255 },
                    projectUuid: { type: "string", pattern: "^[A-Za-z0-9_-]{1,64}$" },
                    serverUuid: { type: "string", pattern: "^[A-Za-z0-9_-]{1,64}$" },
                    cloudConfirmed: { type: "boolean" },
                },
                required: ["name", "baseUrl", "projectUuid", "serverUuid", "cloudConfirmed"],
            },
        },
        required: ["driverKey", "strategy", "options"],
    },
    instanceConstraints: {
        requiresHttps: true,
        allowsSelfHosted: true,
        allowsPrivateNetwork: false,
        externalCallbackAvailable: false,
    },
};

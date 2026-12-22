import { defineApp } from "@mosaic-base/app-runtime";

export default defineApp({
    appKey: "commerce-mock",
    name: "Commerce Mock",
    description: "Persistent simulated transactions for Commerce development and acceptance.",
    healthPath: "/health",
    entries: [
        { id: "payment-control", type: "internalApi", scope: "commerce-provider-mock", basePath: "/internal" },
        { id: "checkout", type: "publicApi", scope: "commerce-provider-mock", basePath: "/public" },
    ],
    requests: [
        { code: "auth:introspect", reason: "Verify the Commerce caller and the original buyer." },
        { code: "commerce:provider-events", reason: "Notify Commerce about the mock transactions for this service." },
    ],
    sdkPackages: [{ name: "sdk", exports: {
        payment: { source: "./payment-sdk.mjs", major: 1, targets: ["node", "browser"],
            description: "Mock payment operations and checkout", usage: "Bind an authorized Commerce connection before calling payment operations." },
    } }],
});

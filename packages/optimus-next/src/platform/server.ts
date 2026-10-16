import { BaseHttpService, createOptimusClient } from "@mosaic-base/client-sdk";

/** App-owned public integration. No request identity enters this shared client. */
const apiBaseUrl =
    (
        process.env.OPTIMUS_GATEWAY_URL ||
        process.env.OPTIMUS_API_URL ||
        "http://localhost:8084"
    )
        .replace(/\/api\/?$/, "")
        .replace(/\/$/, "") + "/api";

export const mosaicPublicClient = createOptimusClient({
    appId: "mosaic-portal",
    http: new BaseHttpService({
        baseURL: apiBaseUrl,
        timeout: 8000,
        withCredentials: false,
    }),
    i18n: { cacheTtlMs: 0 },
});

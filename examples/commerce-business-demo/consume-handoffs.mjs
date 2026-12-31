import { readFileSync } from "node:fs";
import { CommerceServiceSdk } from "../../packages/commerce-server-sdk/dist/index.js";
import { MosaicServerSdk, MosaicServiceClient } from "../../packages/server-sdk/dist/index.js";
import { openHandoffConsumer } from "./handoff-consumer.mjs";

const {
    COMMERCE_HANDOFF_GATEWAY: gatewayUrl,
    COMMERCE_HANDOFF_APP: appKey,
    COMMERCE_HANDOFF_SERVICE: serviceKey,
    COMMERCE_HANDOFF_ENVIRONMENT: environment,
    COMMERCE_HANDOFF_DB: filename,
    COMMERCE_HANDOFF_SECRET_FILE: secretFile,
} = process.env;
const stream = process.argv[2] ?? "both";
if (!gatewayUrl || !appKey || !serviceKey || !environment || !filename || !secretFile ||
    !["both", "refunds", "fulfillments", "receipts"].includes(stream)) {
    throw new Error("Configure the Commerce handoff environment and select both, refunds, fulfillments, or receipts");
}

const url = new URL(gatewayUrl);
if (!["http:", "https:"].includes(url.protocol) || url.href !== url.origin + "/") {
    throw new Error("Commerce gateway URL must be an HTTP(S) origin");
}
const serviceIdentitySecret = readFileSync(secretFile, "utf8").trim();
if (!serviceIdentitySecret) throw new Error("Commerce handoff secret file is empty");
const sdk = new MosaicServerSdk({ baseUrl: url.origin + "/api", serviceKey, serviceIdentitySecret });
const commerce = new CommerceServiceSdk(new MosaicServiceClient({ gatewayUrl: url.origin, sdk }), appKey);
process.umask(0o077);
const consumer = openHandoffConsumer({ filename, commerce, appKey, serviceKey, environment });

async function poll(name, work) {
    try {
        console.log(name, await work());
    } catch (error) {
        console.error(name, "could not finish", error.status ?? error.name);
        process.exitCode = 1;
    }
}

try {
    if (stream === "both" || stream === "refunds") await poll("refund changes", consumer.consumeRefunds);
    if (stream === "both" || stream === "fulfillments") await poll("fulfillment tasks", consumer.consumeFulfillments);
    if (stream !== "refunds") await poll("receipts", consumer.reportPending);
} finally {
    consumer.close();
}

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createHmac } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ConfigService } from "@nestjs/config";
import { PaddlePaymentProvider } from "./paddle-payment.provider";

describe("Paddle sandbox credential file", () => {
    const sellerId = "slr_" + "a".repeat(26);
    const connection = { appKey: "demo", connectionId: "paddle-sandbox", providerCode: "paddle", mode: "sandbox" as const, accountId: sellerId };
    const apiKeyEnv = "COMMERCE_PADDLE_SANDBOX_API_KEY";
    const originalFetch = globalThis.fetch;
    let directory: string;
    let file: string;

    beforeEach(() => {
        directory = mkdtempSync(join(tmpdir(), "mosaic-paddle-"));
        file = join(directory, "key");
    });

    afterEach(() => {
        globalThis.fetch = originalFetch;
        rmSync(directory, { recursive: true, force: true });
    });

    function configuration(mode: "sandbox" | "live" = "sandbox") {
        return new ConfigService({ COMMERCE_PADDLE_CONNECTIONS: JSON.stringify([{ ...connection, mode, sellerId, apiKeyEnv }]),
            [apiKeyEnv + "_FILE"]: file, [apiKeyEnv]: "fixture-legacy-env" });
    }

    it("reads the mounted key on each operation and stops using an unavailable file", async () => {
        const fetcher = jest.fn(async (_url: RequestInfo | URL, _options?: RequestInit) => ({ ok: true, json: async () => ({
            data: { api: { environment: "sandbox" }, caller: { auth_type: "api_key", account: { id: sellerId } } },
        }) } as Response));
        globalThis.fetch = fetcher;
        const provider = new PaddlePaymentProvider(configuration());
        writeFileSync(file, "fixture-first", { mode: 0o600 });
        await expect(provider.inspectConnection(connection)).resolves.toEqual({ accountId: sellerId });
        writeFileSync(file, "fixture-rotated", { mode: 0o600 });
        await expect(provider.inspectConnection(connection)).resolves.toEqual({ accountId: sellerId });
        expect(fetcher.mock.calls.map(([, request]) => (request?.headers as Record<string, string>).Authorization))
            .toEqual(["Bearer fixture-first", "Bearer fixture-rotated"]);
        rmSync(file);
        await expect(provider.inspectConnection(connection)).rejects.toThrow("Paddle API key file unavailable");
        expect(fetcher).toHaveBeenCalledTimes(2);
    });

    it("rejects the dedicated sandbox key for a live connection", () => {
        expect(() => new PaddlePaymentProvider(configuration("live"))).toThrow("Invalid Paddle deployment connection configuration");
    });

    it("accepts only a fresh signature for the exact body and configured connection", () => {
        const webhookSecretEnv = "COMMERCE_PADDLE_SANDBOX_WEBHOOK_SECRET";
        const secret = "fixture-webhook-secret";
        const provider = new PaddlePaymentProvider(new ConfigService({
            COMMERCE_PADDLE_CONNECTIONS: JSON.stringify([{ ...connection, sellerId, apiKeyEnv, webhookSecretEnv }]),
            [webhookSecretEnv]: secret,
        }));
        const body = Buffer.from('{"event_type":"transaction.completed"}');
        const now = Math.floor(Date.now() / 1000);
        const header = (timestamp: number) => {
            const hmac = createHmac("sha256", secret).update(timestamp + ":").update(body).digest("hex");
            return `ts=${timestamp};h1=${hmac}`;
        };
        expect(provider.readNotification(connection, body, header(now))).toEqual({ event_type: "transaction.completed" });
        expect(provider.readNotification(connection, Buffer.concat([body, Buffer.from(" ")]), header(now))).toBeNull();
        expect(provider.readNotification(connection, body, header(now - 60))).toBeNull();
        expect(provider.readNotification({ ...connection, appKey: "another-app" }, body, header(now))).toBeNull();
        expect(provider.readNotification({ ...connection, accountId: "slr_" + "b".repeat(26) }, body, header(now))).toBeNull();
    });
});

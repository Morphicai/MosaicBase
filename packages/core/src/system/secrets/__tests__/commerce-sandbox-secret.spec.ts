import { mkdir, mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CommerceSandboxSecretService } from "../commerce-sandbox-secret.service";
import type { SecretsService } from "../secrets.service";

describe("Commerce sandbox secret delivery", () => {
    const baseline = process.env;
    const resolve = jest.fn();
    const service = new CommerceSandboxSecretService({ resolve } as unknown as SecretsService);
    let root: string;
    let output: string;

    beforeEach(async () => {
        root = await mkdtemp(join(tmpdir(), "commerce-secrets-"));
        await mkdir(join(root, "order-service"));
        output = join(root, "order-service", "paddle-sandbox-api-key");
        process.env = { ...baseline, MOSAIC_COMMERCE_IDENTITY: "true", MOSAIC_BOOTSTRAP_IDENTITY_DIR: root,
            MOSAIC_COMMERCE_PADDLE_SANDBOX_KEY_REF: "commerce/paddleSandbox" };
        resolve.mockReset();
    });

    afterEach(async () => {
        process.env = baseline;
        await rm(root, { recursive: true, force: true });
    });

    it("exports only the active sandbox key and replaces it on restart after rotation", async () => {
        resolve.mockResolvedValueOnce("fixture-first").mockResolvedValueOnce("fixture-rotated");
        await service.onApplicationBootstrap();
        expect(resolve).toHaveBeenCalledWith("commerce/paddleSandbox", "sandbox", "commerce:sandbox");
        expect(await readFile(output, "utf8")).toBe("fixture-first");
        expect((await stat(output)).mode & 0o777).toBe(0o600);
        await service.onApplicationBootstrap();
        expect(await readFile(output, "utf8")).toBe("fixture-rotated");
    });

    it("clears a previously projected key when the sandbox value is no longer available", async () => {
        resolve.mockResolvedValueOnce("fixture-first").mockRejectedValueOnce(new Error("fixture missing"));
        await service.onApplicationBootstrap();
        await service.onApplicationBootstrap();
        await expect(stat(output)).rejects.toMatchObject({ code: "ENOENT" });
    });

    it("projects the sandbox webhook secret separately and clears it when its reference is removed", async () => {
        const webhook = join(root, "order-service", "paddle-sandbox-webhook-secret");
        process.env.MOSAIC_COMMERCE_PADDLE_SANDBOX_WEBHOOK_SECRET_REF = "commerce/paddleWebhook";
        resolve.mockResolvedValueOnce("fixture-key").mockResolvedValueOnce("fixture-webhook");
        await service.onApplicationBootstrap();
        expect(resolve).toHaveBeenCalledWith("commerce/paddleWebhook", "sandbox", "commerce:sandbox");
        expect(await readFile(webhook, "utf8")).toBe("fixture-webhook");
        expect((await stat(webhook)).mode & 0o777).toBe(0o600);

        delete process.env.MOSAIC_COMMERCE_PADDLE_SANDBOX_WEBHOOK_SECRET_REF;
        resolve.mockResolvedValueOnce("fixture-key");
        await service.onApplicationBootstrap();
        await expect(stat(webhook)).rejects.toMatchObject({ code: "ENOENT" });
        expect(await readFile(output, "utf8")).toBe("fixture-key");
    });

    it("leaves other platform installations outside the projection", async () => {
        process.env.MOSAIC_COMMERCE_IDENTITY = "false";
        await service.onApplicationBootstrap();
        expect(resolve).not.toHaveBeenCalled();
        await expect(stat(output)).rejects.toMatchObject({ code: "ENOENT" });
    });
});

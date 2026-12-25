import { Injectable, Logger, OnApplicationBootstrap } from "@nestjs/common";
import { mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { SECRET_GROUP_PATTERN, SECRET_KEY_PATTERN, SecretsService } from "./secrets.service";

@Injectable()
export class CommerceSandboxSecretService implements OnApplicationBootstrap {
    private readonly logger = new Logger(CommerceSandboxSecretService.name);

    constructor(private readonly secrets: SecretsService) {}

    async onApplicationBootstrap(): Promise<void> {
        if (process.env.MOSAIC_COMMERCE_IDENTITY !== "true") return;
        const identityRoot = process.env.MOSAIC_BOOTSTRAP_IDENTITY_DIR;
        if (!identityRoot) return;
        const directory = join(identityRoot, "order-service");
        await this.project(directory, "paddle-sandbox-api-key", process.env.MOSAIC_COMMERCE_PADDLE_SANDBOX_KEY_REF);
        await this.project(directory, "paddle-sandbox-webhook-secret", process.env.MOSAIC_COMMERCE_PADDLE_SANDBOX_WEBHOOK_SECRET_REF);
    }

    private async project(directory: string, filename: string, ref?: string): Promise<void> {
        const destination = join(directory, filename);
        try {
            if (!ref) {
                await rm(destination, { force: true });
                return;
            }
            const [group, key, extra] = ref.split("/");
            if (extra !== undefined || !group || !key || !SECRET_GROUP_PATTERN.test(group) || !SECRET_KEY_PATTERN.test(key)) {
                throw new Error("Invalid Commerce sandbox secret reference");
            }
            const value = await this.secrets.resolve(ref, "sandbox", "commerce:sandbox");
            const staging = await mkdtemp(join(directory, ".paddle-key-"));
            try {
                const pending = join(staging, filename);
                await writeFile(pending, value, { mode: 0o600, flag: "wx" });
                await rename(pending, destination);
            } finally {
                await rm(staging, { recursive: true, force: true });
            }
        } catch {
            // A removed, invalid or inaccessible reference must not keep an earlier key active.
            await rm(destination, { force: true }).catch(() => {
                this.logger.error("Could not clear the Commerce sandbox credential file");
            });
            this.logger.warn("Commerce sandbox credential unavailable. Check the Admin secret and release configuration.");
        }
    }
}

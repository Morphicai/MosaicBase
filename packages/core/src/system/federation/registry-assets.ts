import type { Express, Request } from "express";
import { CapabilityArtifacts } from "./capability-artifacts";
import { DIGEST, FILE, OFFICIAL, Target } from "./capability-registry.contract";
import { CapabilityRegistry } from "./capability-registry.service";
import type { MfPublishedAsset } from "./capability-registry.entity";

export type PrivateAssetAccess = (request: Request, asset: MfPublishedAsset) => Promise<boolean>;

export function mountRegistryAssets(app: Express, registry: CapabilityRegistry, artifacts: CapabilityArtifacts, privateAccess?: PrivateAssetAccess) {
    for (const target of ["browser", "node"] as Target[]) {
        app.use(`/_mosaic/mf/asset/${target}`, async (req, res) => {
            const [, digest, ...segments] = req.path.split("/");
            const name = segments.join("/");
            const missing = () => res.status(404).set("Cache-Control", "no-store").end();
            if (!["GET", "HEAD"].includes(req.method) || !DIGEST.test(digest || "") || !FILE.test(name)) return missing();
            try {
                const asset = await registry.published(target, digest);
                if (!asset || (target === "node" && !Object.hasOwn(OFFICIAL, asset.producer) && !await privateAccess?.(req, asset))) return missing();
                res.set("X-Content-Type-Options", "nosniff");
                res.sendFile(name, {
                    root: artifacts.directory(target, digest),
                    dotfiles: "deny",
                    cacheControl: false,
                    headers: { "Cache-Control": target === "browser" ? "public, max-age=31536000, immutable" : "no-store" },
                }, error => { if (error && !res.headersSent) missing(); });
            } catch {
                if (!res.headersSent) res.status(503).set("Cache-Control", "no-store").end();
            }
        });
    }
}

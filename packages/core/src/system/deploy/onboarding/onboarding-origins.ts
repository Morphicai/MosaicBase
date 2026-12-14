import type { ConfigService } from "@nestjs/config";
import { OnboardingError } from "./onboarding-flow.service";

export function onboardingOrigins(config: ConfigService, issuer: string) {
    const configured = config.get<string>("MOSAIC_ADMIN_PUBLIC_URL") || config.get<string>("SITE_DOMAIN")
        || config.get<string>("MOSAIC_ADMIN_BASE_URL") || (process.env.NODE_ENV !== "production" ? "http://localhost:8090" : "");
    try {
        const admin = new URL(configured);
        const platform = new URL(issuer);
        for (const url of [admin, platform]) {
            if (url.username || url.password || url.search || url.hash || url.protocol !== "https:" &&
                !(process.env.NODE_ENV !== "production" && url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)))
                throw new Error();
        }
        const prefix = (config.get<string>("app.prefix") ?? "api").replace(/^\/+|\/+$/g, "");
        return { api: platform.origin + "/" + prefix, returnOrigin: admin.origin };
    } catch {
        throw new OnboardingError("SETUP_CAPABILITY_UNSUPPORTED");
    }
}

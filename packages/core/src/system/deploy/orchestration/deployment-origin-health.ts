import { serviceCheck } from "../../service-ops/service-check";

export const ORIGIN_HEALTH_FAILURES = ["DEPLOYMENT_ORIGIN_DNS_FAILED", "DEPLOYMENT_ORIGIN_UNREACHABLE",
    "DEPLOYMENT_ORIGIN_HEALTH_FAILED", "DEPLOYMENT_ORIGIN_REDIRECTED"] as const;

export async function deploymentOriginHealth(origin: string, path: string): Promise<(typeof ORIGIN_HEALTH_FAILURES)[number] | null> {
    try {
        const url = new URL(path, origin);
        if (!path.startsWith("/") || path.startsWith("//") || /[\\\u0000-\u0020\u007f]/.test(path) || url.origin !== origin)
            return "DEPLOYMENT_ORIGIN_HEALTH_FAILED";
        const result = await serviceCheck(url.href, { timeoutMs: 4000 });
        return result.ok ? null : "DEPLOYMENT_ORIGIN_HEALTH_FAILED";
    } catch (error) {
        const cause = error?.cause;
        if (["ENOTFOUND", "EAI_AGAIN", "ENODATA"].includes(cause?.code)) return "DEPLOYMENT_ORIGIN_DNS_FAILED";
        if (cause?.message === "unexpected redirect") return "DEPLOYMENT_ORIGIN_REDIRECTED";
        return "DEPLOYMENT_ORIGIN_UNREACHABLE";
    }
}

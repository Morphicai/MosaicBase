import { BadRequestException, ServiceUnavailableException } from "@nestjs/common";
import { isAbsolute, resolve } from "path";
import { FILE_STORAGE_PROVIDERS, FileStorageProvider } from "./interfaces/config.interface";
import { StorageLocator, StorageRuntimeOptions } from "./storage.entity";

export function localRoots(): Record<string, string> {
    let roots: unknown;
    try { roots = process.env.MOSAIC_STORAGE_LOCAL_ROOTS ? JSON.parse(process.env.MOSAIC_STORAGE_LOCAL_ROOTS) : { default: resolve(process.env.STORAGE_DATA_DIR || "data/media") }; }
    catch { throw new ServiceUnavailableException("INVALID_STORAGE_LOCAL_ROOTS"); }
    if (!roots || typeof roots !== "object" || Array.isArray(roots) || !Object.keys(roots).length || !Object.entries(roots).every(([key, value]) => /^[a-zA-Z0-9_-]{1,64}$/.test(key) && typeof value === "string" && isAbsolute(value))) throw new ServiceUnavailableException("INVALID_STORAGE_LOCAL_ROOTS");
    return roots as Record<string, string>;
}

export function validateStorageLocator(provider: FileStorageProvider, value: StorageLocator, stored = false): StorageLocator {
    if (!(FILE_STORAGE_PROVIDERS as readonly string[]).includes(provider) || !value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).some(key => !["rootId", "endpoint", "region", "bucket", "thumbnailBucket", "prefix", ...(stored ? ["rootIdentity"] : [])].includes(key))) throw new BadRequestException("INVALID_STORAGE_LOCATOR");
    const locator = { ...value, prefix: value.prefix ?? "" };
    if (typeof locator.prefix !== "string" || locator.prefix.length > 200 || (locator.prefix && !locator.prefix.split("/").every(part => /^[A-Za-z0-9_-]{1,64}$/.test(part)))) throw new BadRequestException("INVALID_STORAGE_PREFIX");
    if (provider === "local") {
        if (Object.keys(locator).some(key => !["rootId", "prefix", ...(stored ? ["rootIdentity"] : [])].includes(key)) || !Object.prototype.hasOwnProperty.call(localRoots(), locator.rootId)) throw new BadRequestException("INVALID_STORAGE_ROOT");
        if (stored && (typeof locator.rootIdentity !== "string" || !/^[a-f0-9-]{36}$/.test(locator.rootIdentity))) throw new ServiceUnavailableException("STORAGE_LOCAL_ROOT_BINDING_REQUIRED");
        return locator;
    }
    if (locator.rootId !== undefined || locator.rootIdentity !== undefined || ![locator.bucket, locator.region].every(item => typeof item === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(item)) || (locator.thumbnailBucket !== undefined && !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(locator.thumbnailBucket))) throw new BadRequestException("INVALID_STORAGE_BUCKET_OR_REGION");
    // All dynamically supplied endpoints are deployment-allowlisted, including HTTPS private hosts.
    // Omitting endpoint uses the provider SDK's fixed AWS/Aliyun endpoint resolver only.
    if (locator.endpoint !== undefined) {
        let endpoint: URL;
        try { endpoint = new URL(locator.endpoint); } catch { throw new BadRequestException("INVALID_STORAGE_ENDPOINT"); }
        if (endpoint.username || endpoint.password || endpoint.search || endpoint.hash || !(provider === "supabase" ? /^\/storage\/v1\/s3\/?$/.test(endpoint.pathname) : endpoint.pathname === "/") || !["https:", "http:"].includes(endpoint.protocol) || (endpoint.protocol !== "https:" && provider !== "rustfs")) throw new BadRequestException("INVALID_STORAGE_ENDPOINT");
        let allow: unknown;
        try { allow = JSON.parse(process.env.MOSAIC_STORAGE_ALLOWED_ENDPOINTS || "[]"); } catch { throw new ServiceUnavailableException("INVALID_STORAGE_ENDPOINT_ALLOWLIST"); }
        const normalized = endpoint.href.replace(/\/$/, "");
        if (!Array.isArray(allow) || !allow.every(item => typeof item === "string") || !allow.some(item => item.replace(/\/$/, "") === normalized)) throw new BadRequestException("STORAGE_ENDPOINT_NOT_ALLOWED");
        locator.endpoint = normalized;
    } else if (!["s3", "aliyun"].includes(provider)) throw new BadRequestException("STORAGE_ENDPOINT_REQUIRED");
    return locator;
}

export function validateRuntime(value: StorageRuntimeOptions = {}, provider?: FileStorageProvider): StorageRuntimeOptions {
    if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).some(key => key !== "forcePathStyle") || (value.forcePathStyle !== undefined && typeof value.forcePathStyle !== "boolean")) throw new BadRequestException("INVALID_STORAGE_RUNTIME_OPTIONS");
    if (provider === "supabase" && value.forcePathStyle === false) throw new BadRequestException("SUPABASE_REQUIRES_PATH_STYLE");
    return { ...value };
}

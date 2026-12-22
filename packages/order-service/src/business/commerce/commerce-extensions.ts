import { BadRequestException } from "@nestjs/common";
import type { CommerceExtensions } from "@mosaic-base/commerce-contract";

const namespace = /^[a-z][a-z0-9-]{0,59}$/;
const unsafeKeys = new Set(["__proto__", "constructor", "prototype"]);

function object(value: unknown): value is Record<string, unknown> {
    return !!value && typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype;
}

function boundedJson(value: unknown, depth: number): boolean {
    if (depth > 8) return false;
    if (value === null || typeof value === "string" || typeof value === "boolean") return true;
    if (typeof value === "number") return Number.isFinite(value);
    if (Array.isArray(value)) return value.every(item => boundedJson(item, depth + 1));
    return object(value) && Object.entries(value).every(([key, item]) =>
        !unsafeKeys.has(key) && boundedJson(item, depth + 1));
}

export function validateCommerceExtensions(value: unknown): asserts value is CommerceExtensions {
    if (!object(value) || !boundedJson(value, 0) || Buffer.byteLength(JSON.stringify(value)) > 16_384) {
        throw new BadRequestException("Invalid extension payload");
    }
    for (const [key, entry] of Object.entries(value)) {
        if (!namespace.test(key) || !object(entry) || Object.keys(entry).some(field =>
            !["version", "data", "buyerFields"].includes(field)) || typeof entry.version !== "number" ||
            !Number.isSafeInteger(entry.version) || entry.version < 1 || !object(entry.data)) {
            throw new BadRequestException("Invalid extension namespace or version");
        }
        const { buyerFields, data } = entry;
        if (buyerFields !== undefined && (!Array.isArray(buyerFields) ||
            buyerFields.some(field => typeof field !== "string" || !Object.hasOwn(data, field)))) {
            throw new BadRequestException("Invalid buyer extension projection");
        }
    }
}

export function buyerCommerceExtensions(extensions?: CommerceExtensions): CommerceExtensions | undefined {
    if (!extensions) return undefined;
    const visible = Object.fromEntries(Object.entries(extensions).filter(([, entry]) => entry.buyerFields?.length)
        .map(([key, entry]) => [key, {
            version: entry.version,
            data: Object.fromEntries(entry.buyerFields!.map(field => [field, entry.data[field]])),
        }]));
    return Object.keys(visible).length ? visible : undefined;
}

import { BadRequestException } from "@nestjs/common";
import type { CodeSourceKind } from "../entities/code-source.entity";

export function releaseAddress(kind: CodeSourceKind, value: unknown): string {
    if (typeof value !== "string" || !value || value.length > 255 || /[\s\x00-\x1f]/.test(value))
        throw new BadRequestException("INVALID_RELEASE_ADDRESS");
    if (kind === "image") {
        if (/^(?:[a-z0-9.-]+(?::\d+)?\/)?(?:[a-z0-9]+(?:[._-]+[a-z0-9]+)*\/)*[a-z0-9]+(?:[._-]+[a-z0-9]+)*(?::[A-Za-z0-9_][A-Za-z0-9_.-]{0,127})?$/.test(value)) return value;
    } else if (kind === "git-deploykey" || kind === "git-url") {
        if (kind === "git-deploykey" && /^[A-Za-z0-9_-]+@[A-Za-z0-9.-]+:[A-Za-z0-9_./-]+$/.test(value)) return value;
        try {
            const url = new URL(value);
            const allowed = kind === "git-deploykey"
                ? url.protocol === "ssh:" && !url.password && (!url.username || /^[A-Za-z0-9_-]+$/.test(url.username))
                : ["https:", "http:"].includes(url.protocol) && !url.username && !url.password;
            if (allowed && url.hostname && url.pathname.length > 1 && !url.search && !url.hash) return value;
        } catch { /* Validation error below. */ }
    }
    throw new BadRequestException("INVALID_RELEASE_ADDRESS");
}

export function releaseImageRepository(address: string) {
    const colon = address.lastIndexOf(":");
    return colon > address.lastIndexOf("/") ? address.slice(0, colon) : address;
}

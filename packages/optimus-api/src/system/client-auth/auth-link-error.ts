import { ConflictException, HttpException } from "@nestjs/common";

export function linkRequired(linkId?: string, redirectUri?: string): ConflictException {
    return new ConflictException({ code: "link_required", message: "需要完成账号关联验证", ...(linkId ? { linkId } : {}), ...(redirectUri ? { redirectUri } : {}) });
}

export function isLinkRequired(error: unknown): boolean {
    if (!(error instanceof HttpException)) return false;
    const response = error.getResponse();
    return !!response && typeof response === "object" && (response as Record<string, unknown>).code === "link_required";
}

export function pendingLinkId(error: unknown): string | null {
    if (!isLinkRequired(error)) return null;
    const response = (error as HttpException).getResponse() as Record<string, unknown>;
    return typeof response.linkId === "string" && /^[0-9a-f-]{36}$/.test(response.linkId) ? response.linkId : null;
}

export function pendingLinkRedirect(error: unknown): string | null {
    if (!isLinkRequired(error)) return null;
    const response = (error as HttpException).getResponse() as Record<string, unknown>;
    return typeof response.redirectUri === "string" ? response.redirectUri : null;
}

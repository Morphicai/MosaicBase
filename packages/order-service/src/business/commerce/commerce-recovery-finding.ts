import { ConflictException, HttpException, NotFoundException } from "@nestjs/common";

export type RecoveryFinding = "confirmed" | "failed" | "pending" | "no_match" | "incomplete" | "conflict" | "unavailable";

export function recoveryFinding(error: unknown): RecoveryFinding {
    if (error instanceof HttpException) {
        const body = error.getResponse();
        if (typeof body === "object" && "lookupIssue" in body &&
            (body.lookupIssue === "incomplete" || body.lookupIssue === "conflict")) return body.lookupIssue;
    }
    if (error instanceof ConflictException) return "conflict";
    if (error instanceof NotFoundException) return "no_match";
    return "unavailable";
}

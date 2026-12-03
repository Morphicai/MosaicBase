import { Controller, HttpException, Param, Post, Req, Res } from "@nestjs/common";
import type { Request, Response } from "express";
import { raw } from "express";
import { AnonymousAuth } from "../../shared/decorators/auth-mode.decorator";
import { NotificationHooksService } from "./notification-hooks.service";

@Controller("messaging/hooks")
export class NotificationHooksController {
    constructor(private readonly hooks: NotificationHooksService) {}

    @Post(":hookId")
    @AnonymousAuth("external")
    async receive(@Param("hookId") hookId: string, @Req() request: Request, @Res() response: Response) {
        const receivedAt = (request as Request & { messagingStartedAt?: number }).messagingStartedAt ?? Date.now();
        const deadline = receivedAt + 4_500;
        let timer: NodeJS.Timeout;
        try {
            if (!Buffer.isBuffer(request.body) || Date.now() >= deadline) return rejected(response, 400);
            const elapsed = new Promise<false>(resolve => { timer = setTimeout(() => resolve(false), deadline - Date.now()); });
            const accepted = await Promise.race([
                this.hooks.receive(hookId, request.body, request.headers, deadline - 450), elapsed,
            ]);
            return accepted && Date.now() < deadline ? response.status(200).json({}) : rejected(response, 400);
        } catch (error) {
            const status = error instanceof HttpException ? error.getStatus() : 500;
            return rejected(response, [401, 403, 404].includes(status) ? 403 : 400);
        } finally {
            clearTimeout(timer);
        }
    }
}

export function parseMessagingHook(request: Request & { messagingStartedAt?: number }, response: Response, next: () => void) {
    request.messagingStartedAt = Date.now();
    if (!request.is("application/json")) { rejected(response, 400); return; }
    const slow = setTimeout(() => { if (!response.headersSent) rejected(response, 400); }, 4_500);
    response.once("close", () => clearTimeout(slow));
    raw({ limit: "32kb", type: "application/json", inflate: false })(request, response, error => {
        clearTimeout(slow);
        if (response.headersSent || response.destroyed) return;
        if (error || !Buffer.isBuffer(request.body)) { rejected(response, 400); return; }
        next();
    });
}

function rejected(response: Response, status: number) {
    // Supabase retries 429 and 503. A timeout can already have a reservation.
    return response.status(status).json({
        error: { http_code: status, message: status === 403 ? "SMS hook denied" : "SMS request could not be confirmed" },
    });
}

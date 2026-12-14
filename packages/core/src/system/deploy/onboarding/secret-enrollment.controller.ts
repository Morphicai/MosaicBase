import { onboardingRequest } from "./onboarding-audit";
import { callbackResponse } from "./onboarding-callback.service";
import { Body, Controller, Get, Param, Post, Req, Res } from "@nestjs/common";
import type { Request, Response } from "express";
import { Perm } from "../../../shared/decorators/perm.decorator";
import { RequireSuperAdmin } from "../../../shared/decorators/super-admin.decorator";
import { SecretEnrollmentService } from "./secret-enrollment.service";
import { enrollmentFormCsp, renderSecretEnrollmentForm } from "./secret-enrollment-form";

@Controller("system/deploy/onboarding/enrollments")
export class SecretEnrollmentController {
    constructor(private readonly enrollments: SecretEnrollmentService) {}

    @Get(":ticket")
    @Perm("platform:deploy:bootstrap")
    @RequireSuperAdmin()
    async form(@Param("ticket") ticket: string, @Req() request: Request, @Res() response: Response): Promise<void> {
        protect(response);
        const form = await callbackResponse(response, this.enrollments.form(String((request as any).user.id), ticket, onboardingRequest(request, response)));
        // A native same-origin POST needs Origin. The referrer must never include the ticket path.
        response.setHeader("Referrer-Policy", "strict-origin");
        response.setHeader("Content-Security-Policy", enrollmentFormCsp);
        const theme = request.headers["x-mosaic-admin-theme"];
        response.type("html").send(renderSecretEnrollmentForm(form.csrfToken, form.driverKey, request.headers["accept-language"],
            typeof theme === "string" ? theme : undefined));
    }

    @Post(":ticket")
    @Perm("platform:deploy:bootstrap")
    @RequireSuperAdmin()
    async submit(@Param("ticket") ticket: string, @Req() request: Request, @Body() body: Record<string, unknown>, @Res() response: Response): Promise<void> {
        protect(response);
        const result = await callbackResponse(response, this.enrollments.submit(String((request as any).user.id), ticket, {
            csrfToken: body?.csrfToken, credential: body?.credential, origin: request.headers.origin,
        }, onboardingRequest(request, response)));
        response.redirect(303, String(result.redirectUrl));
    }
}

function protect(response: Response): void {
    response.setHeader("Cache-Control", "no-store, max-age=0");
    response.setHeader("Pragma", "no-cache");
    response.setHeader("Referrer-Policy", "no-referrer");
    response.setHeader("X-Content-Type-Options", "nosniff");
}

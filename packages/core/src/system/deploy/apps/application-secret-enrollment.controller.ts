import { Body, Controller, Get, HttpException, Param, Post, Req, Res } from "@nestjs/common";
import type { Request, Response } from "express";
import { Perm } from "../../../shared/decorators/perm.decorator";
import { enrollmentFormCsp, renderSecretEnrollmentForm } from "../onboarding/secret-enrollment-form";
import { ApplicationSecretEnrollmentService } from "./application-secret-enrollment.service";
import type { AppActor } from "./app-registration.service";

@Controller("system/deploy/application-secret-enrollments")
export class ApplicationSecretEnrollmentController {
    constructor(private readonly enrollments: ApplicationSecretEnrollmentService) {}

    @Get(":ticket")
    @Perm("platform:deploy:write")
    async form(@Param("ticket") ticket: string, @Req() request: Request & { user: AppActor }, @Res() response: Response) {
        protect(response);
        const form = await browserResult(this.enrollments.form(request.user, ticket));
        response.setHeader("Referrer-Policy", "strict-origin");
        response.setHeader("Content-Security-Policy", enrollmentFormCsp);
        const theme = request.headers["x-mosaic-admin-theme"];
        response.type("html").send(renderSecretEnrollmentForm(form.csrfToken, null, request.headers["accept-language"],
            typeof theme === "string" ? theme : undefined, true));
    }

    @Post(":ticket")
    @Perm("platform:deploy:write")
    async submit(@Param("ticket") ticket: string, @Req() request: Request & { user: AppActor },
        @Body() body: Record<string, unknown>, @Res() response: Response) {
        protect(response);
        const redirect = await browserResult(this.enrollments.submit(request.user, ticket,
            { origin: request.headers.origin, csrfToken: body?.csrfToken, value: body?.credential }));
        response.redirect(303, redirect);
    }
}

function protect(response: Response) {
    response.set({ "Cache-Control": "no-store, max-age=0", Pragma: "no-cache",
        "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff" });
}

async function browserResult<T>(result: Promise<T>): Promise<T> {
    try { return await result; }
    catch (error) {
        const status = error instanceof HttpException ? error.getStatus() : 500;
        throw new HttpException("APPLICATION_SECRET_ENROLLMENT_UNAVAILABLE", status);
    }
}

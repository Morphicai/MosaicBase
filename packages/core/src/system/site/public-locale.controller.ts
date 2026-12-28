import { BadRequestException, Body, Controller, ForbiddenException, Get, Put, Req, Res, ServiceUnavailableException } from "@nestjs/common";
import type { Request, Response } from "express";
import { AllowAnonymous } from "../../shared/decorators/allow-anonymous.decorator";
import { ResultData } from "../../shared/utils/result";
import { enabledLocale, LOCALE_COOKIE, localeSnapshot, resolveLocale } from "./public-locale";
import { SiteService } from "./site.service";

@Controller("public/locale")
@AllowAnonymous("external")
export class PublicLocaleController {
    constructor(private readonly site: SiteService) {}

    private async languages() {
        try {
            return await this.site.enabledLanguages();
        } catch {
            throw new ServiceUnavailableException("SITE_LANGUAGES_UNAVAILABLE");
        }
    }

    @Get()
    async get(@Req() request: Request, @Res({ passthrough: true }) response: Response) {
        response.setHeader("Cache-Control", "no-store");
        return ResultData.ok(resolveLocale(await this.languages(), request.headers.cookie, request.get("accept-language")));
    }

    @Put()
    async put(@Body() body: unknown, @Req() request: Request, @Res({ passthrough: true }) response: Response) {
        response.setHeader("Cache-Control", "no-store");
        const configured = request.get("x-mosaic-portal-origin") ||
            process.env.MOSAIC_PORTAL_PUBLIC_URL || process.env.SITE_PUBLIC_URL || "http://localhost:8086";
        let portal: URL;
        try {
            portal = new URL(configured);
            if (!["http:", "https:"].includes(portal.protocol) || portal.username || portal.password
                || portal.pathname !== "/" || portal.search || portal.hash) throw new Error("Invalid portal origin");
        } catch {
            throw new ServiceUnavailableException("PORTAL_ORIGIN_UNAVAILABLE");
        }
        const fetchSite = request.get("sec-fetch-site");
        if (request.get("origin") !== portal.origin || (fetchSite && fetchSite !== "same-origin")) {
            throw new ForbiddenException("SAME_ORIGIN_REQUIRED");
        }
        if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).length !== 1
            || !Object.prototype.hasOwnProperty.call(body, "locale") || typeof (body as { locale?: unknown }).locale !== "string") {
            throw new BadRequestException("LOCALE_INPUT_INVALID");
        }
        const supported = await this.languages();
        const locale = enabledLocale((body as { locale: string }).locale, supported);
        if (!locale) throw new BadRequestException("LOCALE_NOT_ENABLED");
        response.cookie(LOCALE_COOKIE, locale, {
            path: "/", httpOnly: true, sameSite: "lax", secure: portal.protocol === "https:",
            maxAge: 365 * 24 * 60 * 60 * 1000,
        });
        return ResultData.ok(localeSnapshot(locale, "preference", supported));
    }
}

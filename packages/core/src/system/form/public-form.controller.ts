import { Body, Controller, Get, Header, HttpException, HttpStatus, NotFoundException, Param, Post, Query, Req } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { Request } from "express";

import { AllowAnonymous } from "../../shared/decorators/allow-anonymous.decorator";
import { ResultData } from "../../shared/utils/result";
import { FormService } from "./form.service";

const SUBMIT_LIMIT_PER_MINUTE = 10;
const MAX_BODY_BYTES = 64 * 1024;
const ipBuckets = new Map<string, { windowStart: number; count: number }>();

function checkIpRate(ip: string): boolean {
    const now = Date.now();
    const b = ipBuckets.get(ip);
    if (!b || now - b.windowStart >= 60000) {
        ipBuckets.set(ip, { windowStart: now, count: 1 });
        return true;
    }
    b.count += 1;
    return b.count <= SUBMIT_LIMIT_PER_MINUTE;
}

@ApiTags("公开填报")
@AllowAnonymous("external")
@Controller("public/form")
export class PublicFormController {
    constructor(private readonly formService: FormService) {}

    @Get(":slug")
    @Header("Cache-Control", "no-store")
    async getForm(@Param("slug") slug: string, @Query("language") language?: string): Promise<ResultData> {
        const form = await this.formService.findEnabledBySlug(slug, language);
        if (!form) throw new NotFoundException("表单不存在");
        return ResultData.ok({
            name: form.name,
            slug: form.slug,
            schema: form.schemaJson,
            schemaVersion: form.schemaVersion,
            ...("language" in form && { language: form.language }),
        });
    }

    @Post(":slug/entries")
    async submit(@Param("slug") slug: string, @Body() body: { schemaVersion?: number; language?: string; data: unknown }, @Req() req: Request): Promise<ResultData> {
        const ip = String(req.ip ?? req.socket?.remoteAddress ?? "unknown");
        if (!checkIpRate(ip)) {
            throw new HttpException("提交太频繁，请稍后再试", HttpStatus.TOO_MANY_REQUESTS);
        }
        if (Buffer.byteLength(JSON.stringify(body?.data ?? {})) > MAX_BODY_BYTES) {
            throw new HttpException("提交内容过大", HttpStatus.PAYLOAD_TOO_LARGE);
        }
        const form = await this.formService.findEnabledBySlug(slug, body?.language);
        if (!form) throw new NotFoundException("表单不存在");
        return this.formService.submitEntry(form, body?.schemaVersion, body?.data, ip);
    }
}

import { Controller, Get, Header, Param, Query } from "@nestjs/common";
import { safeSiteUrl } from "@mosaic-base/site-contract";
import { AllowAnonymous } from "../../shared/decorators/allow-anonymous.decorator";
import { ResultData } from "../../shared/utils/result";
import { cleanArticleHtml } from "../article/utils/content-safety";
import { DictionaryService } from "./dictionary.service";
import { HOME_COPY_COLLECTION, PayloadHomeCopy } from "./payload-home-copy";

function projectLegacyValue(value: unknown): unknown {
    if (!value || typeof value !== "object" || !("type" in value) || !("value" in value)) return value;
    const { type, value: content } = value;
    if (type !== "html" && type !== "url" && type !== "image") return value;
    if (typeof content !== "string") return null;
    try {
        return { type, value: type === "html" ? cleanArticleHtml(content) : safeSiteUrl(content, "dynamic content", type === "image") };
    } catch {
        return null;
    }
}

@Controller("public/dynamic-content")
@AllowAnonymous("external")
export class PublicDynamicContentController {
    constructor(private readonly dictionary: DictionaryService, private readonly copy: PayloadHomeCopy) {}

    @Get()
    @Header("Cache-Control", "no-store")
    async list(@Query("language") language?: string) {
        await this.dictionary.checkPublicAccess(HOME_COPY_COLLECTION);
        const result = await this.dictionary.findByCollection(HOME_COPY_COLLECTION, language);
        if (this.copy.enabled) return ResultData.ok(result);
        return ResultData.ok({ ...result, items: result.items.map(item => ({ ...item, value: projectLegacyValue(item.value) })) });
    }

    @Get(":key")
    @Header("Cache-Control", "no-store")
    async read(@Param("key") key: string, @Query("language") language?: string) {
        await this.dictionary.checkPublicAccess(HOME_COPY_COLLECTION);
        const value = await this.dictionary.getValue(HOME_COPY_COLLECTION, key, language);
        return ResultData.ok(this.copy.enabled ? value : projectLegacyValue(value));
    }
}

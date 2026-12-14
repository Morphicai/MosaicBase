/**
 * SiteSDK - 站点配置（公开接口）
 *
 * 读取按语言解析后的公开站点配置：名称、品牌、SEO，以及站点启用的语言列表。
 * 匿名可读，不含任何秘密。返回值经 `@mosaic-base/site-contract` 校验，残缺的响应不会
 * 原样交给调用方。
 */

import {
    parseResolvedSiteConfig,
    parsePublicSiteMenu,
    type SiteMenuLink,
    type ResolvedSiteConfig,
} from "@mosaic-base/site-contract";
import type { HttpReader } from "@mosaic-base/shell";

export type { ResolvedSiteConfig };

export class SiteSDK {
    private httpService: HttpReader;

    constructor(httpService: HttpReader) {
        this.httpService = httpService;
    }

    /**
     * 读取公开站点配置。
     *
     * @param language 请求的语言；不指定则不发送，由服务端按站点默认语言处理。
     *
     * 两种情况下**不会**悄悄给你默认语言的内容：
     * - 请求的语言站点没有启用：服务端拒绝，这里原样抛出错误。
     * - 语言已启用但站点还没有该语言的文案：返回默认语言文案，并在 `copyMissing` 里标明，
     *   由调用方决定如何呈现；`language` 字段是实际采用的语言。
     *
     * 与文章 SDK 不同，这里**不吞错误**：站点配置是页面骨架，取不到时调用方需要知道，
     * 而不是拿到一个空对象继续渲染。
     */
    async getConfig(language?: string): Promise<ResolvedSiteConfig> {
        const response = await this.httpService.get<{
            code: number;
            data: unknown;
        }>("/public/site", language ? { params: { language } } : {});
        if (response?.code !== 200)
            throw Object.assign(
                new Error("Invalid public site response envelope"),
                { status: 502 },
            );
        return parseResolvedSiteConfig(response.data);
    }

    /** Read the ordered, localized site menu. null indicates that the site uses its default navigation. */
    async getMenu(language?: string): Promise<SiteMenuLink[] | null> {
        const response = await this.httpService.get<{ code: number; data: unknown }>(
            "/public/site/menu", language ? { params: { language } } : {},
        );
        if (response?.code !== 200) throw new Error("Invalid public site menu response");
        return parsePublicSiteMenu(response.data);
    }

    async getExtensions(): Promise<Record<string, string | number | boolean>> {
        const response = await this.httpService.get<{ code: number; data: Record<string, string | number | boolean> }>("/public/site/extensions");
        const data = response?.data;
        if (response?.code !== 200 || !data || typeof data !== "object" || Array.isArray(data) ||
            Object.values(data).some(value => !["string", "number", "boolean"].includes(typeof value))) {
            throw Object.assign(new Error("Invalid public site extensions response"), { status: 502 });
        }
        return { ...data };
    }
}

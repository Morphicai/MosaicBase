import { BadRequestException, Injectable } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { Repository } from "typeorm";
import {
    defaultSiteConfig,
    parseSiteConfig,
    resolveSiteConfig,
    SiteConfig,
    ResolvedSiteConfig,
} from "@optimus/site-contract";
import { SiteEntity } from "./site.entity";
import { OssEntity } from "../oss/oss.entity";
@Injectable()
export class SiteService {
    constructor(
        @InjectRepository(SiteEntity) private readonly sites: Repository<SiteEntity>,
        @InjectRepository(OssEntity) private readonly files: Repository<OssEntity>,
    ) {}
    /** 存储形状，供后台读写；公开面不要直接用它，先 resolve。 */
    async get(): Promise<SiteConfig> {
        const stored = await this.sites.findOne({ where: { key: "main" } });
        return parseSiteConfig(
            stored?.config || defaultSiteConfig(process.env.SITE_PUBLIC_URL || "http://localhost:8086"),
        );
    }
    /**
     * 公开形状：按请求语言摊平。未声明的语言直接 400——静默降级会让错误语言的
     * URL 悄悄进入索引（design.md D4），所以这里不 catch `resolveSiteConfig`
     * 抛出的语言错误；存储本身读不出来（缺失或解析失败）才回退到默认配置。
     */
    async getResolved(language?: string): Promise<ResolvedSiteConfig> {
        return resolveSiteConfig(await this.get(), language);
    }
    /** 站点当前启用的语言，供文章语言校验复用（见 `ArticleService`）。 */
    async enabledLanguages(): Promise<string[]> {
        return (await this.get()).enabledLanguages;
    }
    async update(value: unknown, userId: string): Promise<SiteConfig> {
        let config: SiteConfig;
        try {
            config = parseSiteConfig(value);
        } catch (error) {
            throw new BadRequestException(error.message);
        }
        // 语言中立的图片在顶层，语言相关的首页图在各语言文案里——两处都要校验，
        // 否则运营者能用另一种语言绕过「必须是已登记的公开媒体」这条。
        const images = [
            { url: config.logoUrl, path: "logoUrl" },
            { url: config.seo.imageUrl, path: "seo.imageUrl" },
            ...Object.entries(config.copy).map(([code, copy]) => ({
                url: copy.home.imageUrl,
                path: `copy.${code}.home.imageUrl`,
            })),
        ];
        for (const { url, path } of images) {
            if (!url.startsWith("/api/proxy/file/")) continue;
            const resolved = new URL(url, config.publicUrl);
            let key: string;
            try {
                key = decodeURIComponent(resolved.pathname.slice("/api/proxy/file/".length));
            } catch {
                throw new BadRequestException(`${path} 图片地址编码无效`);
            }
            const file = await this.files.findOne({
                where: {
                    fileKey: key,
                    ...(resolved.searchParams.get("provider")
                        ? { storageProvider: resolved.searchParams.get("provider") }
                        : {}),
                },
            });
            if (!file || file.accessType !== "public") throw new BadRequestException(`${path} 必须是已登记的公开媒体`);
        }
        await this.sites.save({ key: "main", config, updatedBy: String(userId) });
        return config;
    }
}

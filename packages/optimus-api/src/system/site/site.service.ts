import { BadRequestException, Injectable } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { Repository } from "typeorm";
import {
    defaultSiteConfig,
    parseSiteConfig,
    resolveSiteConfig,
    SiteConfig,
    ResolvedSiteConfig,
} from "@mosaic-base/site-contract";
import { SiteEntity } from "./site.entity";
import { FileCatalog } from "../oss/file-catalog.service";
import { StorageTransactions } from "../oss/storage-transaction.service";
@Injectable()
export class SiteService {
    constructor(
        @InjectRepository(SiteEntity) private readonly sites: Repository<SiteEntity>,
        private readonly catalog: FileCatalog,
        private readonly storageTransactions: StorageTransactions,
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
        await this.storageTransactions.run(async manager => {
            await this.catalog.validatePublicReferences([config.logoUrl, config.seo.imageUrl], manager);
            await manager.getRepository(SiteEntity).save({ key: "main", config, updatedBy: String(userId) });
        });
        return config;
    }
}

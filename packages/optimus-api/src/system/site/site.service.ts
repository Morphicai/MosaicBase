import { BadRequestException, Injectable } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { Repository } from "typeorm";
import { defaultSiteConfig, parseSiteConfig, SiteConfig } from "@optimus/site-contract";
import { SiteEntity } from "./site.entity";
import { OssEntity } from "../oss/oss.entity";
@Injectable()
export class SiteService {
    constructor(
        @InjectRepository(SiteEntity) private readonly sites: Repository<SiteEntity>,
        @InjectRepository(OssEntity) private readonly files: Repository<OssEntity>,
    ) {}
    async get(): Promise<SiteConfig> {
        const stored = await this.sites.findOne({ where: { key: "main" } });
        return parseSiteConfig(
            stored?.config || defaultSiteConfig(process.env.SITE_PUBLIC_URL || "http://localhost:8086"),
        );
    }
    async update(value: unknown, userId: string): Promise<SiteConfig> {
        let config: SiteConfig;
        try {
            config = parseSiteConfig(value);
        } catch (error) {
            throw new BadRequestException(error.message);
        }
        for (const image of [config.logoUrl, config.home.imageUrl, config.seo.imageUrl]) {
            if (!image.startsWith("/api/proxy/file/")) continue;
            const url = new URL(image, config.publicUrl);
            let key: string;
            try {
                key = decodeURIComponent(url.pathname.slice("/api/proxy/file/".length));
            } catch {
                throw new BadRequestException("图片地址编码无效");
            }
            const file = await this.files.findOne({
                where: {
                    fileKey: key,
                    ...(url.searchParams.get("provider") ? { storageProvider: url.searchParams.get("provider") } : {}),
                },
            });
            if (!file || file.accessType !== "public") throw new BadRequestException("站点图片必须是已登记的公开媒体");
        }
        await this.sites.save({ key: "main", config, updatedBy: String(userId) });
        return config;
    }
}

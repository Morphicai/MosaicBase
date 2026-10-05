import type { ResolvedSiteConfig } from "@optimus/site-contract";
import { BaseHttpService } from "../http/BaseHttpService";
export class SiteSDK {
    constructor(private readonly http: BaseHttpService) {}
    async getConfig(language?: string): Promise<ResolvedSiteConfig> {
        const response = await this.http.get<{ data: ResolvedSiteConfig }>("/public/site" + (language ? "?language=" + encodeURIComponent(language) : ""));
        return response.data;
    }
}
export type { ResolvedSiteConfig, SiteLink } from "@optimus/site-contract";

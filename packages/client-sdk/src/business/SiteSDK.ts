import type { SiteConfig } from "@optimus/site-contract";
import { BaseHttpService } from "../http/BaseHttpService";
export class SiteSDK {
    constructor(private readonly http: BaseHttpService) {}
    async getConfig(): Promise<SiteConfig> {
        const response = await this.http.get<{ data: SiteConfig }>("/public/site");
        return response.data;
    }
}
export type { SiteConfig, SiteLink } from "@optimus/site-contract";

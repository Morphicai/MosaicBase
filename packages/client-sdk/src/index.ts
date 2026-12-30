import type { HttpClient } from "@mosaic-base/shell";
import { ArticleSDK } from "./business/ArticleSDK";
import { CollectionSDK } from "./business/CollectionSDK";
import { DynamicContentSDK, type DynamicContentReader } from "./business/DynamicContentSDK";
import { I18nSDK, type I18nOptions } from "./business/I18nSDK";
import type { ContentEntriesSDK } from "./business/ContentEntriesSDK";
import { SiteSDK } from "./business/SiteSDK";
import { BaseHttpService } from "./http/BaseHttpService";
import { StorageService } from "./storage/StorageService";

declare module "@mosaic-base/shell/contracts" {
    interface SdkRegistry {
        "mosaic.site.config": Pick<SiteSDK, "getConfig" | "getExtensions">;
        "mosaic.i18n": Pick<I18nSDK, "load" | "loadResolved" | "loadExact" | "refresh" | "refreshExact" | "resolveText" | "t" | "clearCache">;
        "mosaic.content.articles": Pick<ArticleSDK, "list" | "getById" | "getBySlug" | "getPreview" | "search">;
        "mosaic.content.dynamic": DynamicContentReader;
        "mosaic.content.entries": Pick<ContentEntriesSDK, "getSingleton" | "getRecord" | "list" | "getMetadata">;
    }
}

export interface MosaicClientOptions {
    apiBaseUrl?: string;
    appId?: string;
    timeout?: number;
    http?: HttpClient;
    i18n?: I18nOptions;
}

/** Business-facing client. Authentication lives in the independent @mosaic-base/auth-sdk. */
export class MosaicClient {
    readonly http: HttpClient;
    readonly localStorage: StorageService;
    readonly sessionStorage: StorageService;
    readonly article: ArticleSDK;
    readonly dynamicContent: DynamicContentSDK;
    readonly collection: CollectionSDK;
    readonly i18n: I18nSDK;
    readonly site: SiteSDK;

    constructor(options: MosaicClientOptions = {}) {
        this.http =
            options.http ||
            new BaseHttpService({
                baseURL: options.apiBaseUrl || "/api",
                timeout: options.timeout,
                withCredentials: true,
            });
        const prefix = `mosaic:${options.appId || "default"}:`;
        this.localStorage = new StorageService({
            prefix: `${prefix}local:`,
            defaultType: "local",
        });
        this.sessionStorage = new StorageService({
            prefix: `${prefix}session:`,
            defaultType: "session",
        });
        this.article = new ArticleSDK(this.http);
        this.dynamicContent = new DynamicContentSDK(this.http);
        this.collection = new CollectionSDK(this.http);
        this.i18n = new I18nSDK(this.http, options.i18n);
        this.site = new SiteSDK(this.http);
    }
}

export function createMosaicClient(
    options: MosaicClientOptions = {},
): MosaicClient {
    return new MosaicClient(options);
}
export * from "./http";
export * from "./storage";
export * from "./business";
export type { HttpClient, HttpReader, HttpRequestOptions } from '@mosaic-base/shell';

import { SiteSDK } from "./business/SiteSDK";
import { ArticleSDK } from "./business/ArticleSDK";
import { CollectionSDK } from "./business/CollectionSDK";
import { DynamicContentSDK } from "./business/DynamicContentSDK";
import { I18nSDK } from "./business/I18nSDK";
import { BaseHttpService, HttpConfig } from "./http/BaseHttpService";
import { StorageService } from "./storage/StorageService";

export interface OptimusClientOptions {
  apiBaseUrl?: string;
  appId?: string;
  timeout?: number;
  http?: BaseHttpService;
}

/** Business-facing client. Authentication lives in the independent @optimus/auth-sdk. */
export class OptimusClient {
  readonly http: BaseHttpService;
  readonly localStorage: StorageService;
  readonly sessionStorage: StorageService;
  readonly article: ArticleSDK;
  readonly site: SiteSDK;
  readonly dynamicContent: DynamicContentSDK;
  readonly collection: CollectionSDK;
  readonly i18n: I18nSDK;

  constructor(options: OptimusClientOptions = {}) {
    this.http = options.http || new BaseHttpService({ baseURL: options.apiBaseUrl || "/api", timeout: options.timeout, withCredentials: true } as HttpConfig);
    const prefix = `optimus:${options.appId || "default"}:`;
    this.localStorage = new StorageService({ prefix: `${prefix}local:` });
    this.sessionStorage = new StorageService({ prefix: `${prefix}session:` });
    this.article = new ArticleSDK(this.http);
    this.site = new SiteSDK(this.http);
    this.dynamicContent = new DynamicContentSDK(this.http);
    this.collection = new CollectionSDK(this.http);
    this.i18n = new I18nSDK(this.http);
  }
}

export function createOptimusClient(options: OptimusClientOptions = {}): OptimusClient { return new OptimusClient(options); }
export * from "./http";
export * from "./storage";
export * from "./business";

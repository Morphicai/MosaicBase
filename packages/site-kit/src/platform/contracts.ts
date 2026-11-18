import type { AuthClient, ServerAuthClient } from '@mosaic-base/auth-sdk';
import type { ArticleSDK, DynamicContentSDK, I18nSDK, SiteSDK } from '@mosaic-base/client-sdk';
import type { BrowserLocale, LocaleReader } from '@mosaic-base/shell';
export interface SiteCapabilities {
  'site.config': Pick<SiteSDK, 'getConfig'>;
  'content.articles': Pick<ArticleSDK, 'list' | 'getBySlug' | 'getPreview' | 'search'>;
  'content.dynamic': Pick<DynamicContentSDK, 'getText' | 'getHTML' | 'getImage' | 'getURL'>;
  'i18n.messages': Pick<I18nSDK, 'load' | 't' | 'clearCache' | 'refresh'>;
}
export type BrowserCapabilities = SiteCapabilities & { 'auth.client': AuthClient; 'platform.locale': BrowserLocale };
export type NodeCapabilities = SiteCapabilities & { 'auth.client': ServerAuthClient; 'platform.locale': LocaleReader };

import type { AuthClient, ServerAuthClient } from '@mosaic-base/auth-sdk';
import type { ArticleSDK, ContentEntriesSDK, DynamicContentReader, I18nSDK, SiteSDK } from '@mosaic-base/client-sdk';
import type { BrowserLocale, LocaleReader, NavigationSdk } from '@mosaic-base/shell';
export interface SiteCapabilities {
  'platform.navigation': NavigationSdk;
  'site.config': Pick<SiteSDK, 'getConfig' | 'getExtensions'>;
  'content.articles': Pick<ArticleSDK, 'list' | 'getById' | 'getBySlug' | 'getPreview' | 'search'>;
  'content.dynamic': DynamicContentReader;
  'content.entries': Pick<ContentEntriesSDK, 'getSingleton' | 'getRecord' | 'list' | 'getMetadata'>;
  'i18n.messages': Pick<I18nSDK, 'load' | 't' | 'clearCache' | 'refresh'> & Partial<Pick<I18nSDK, 'loadResolved' | 'loadExact' | 'refreshExact' | 'resolveText'>>;
}
export type BrowserCapabilities = SiteCapabilities & { 'auth.client': AuthClient; 'platform.locale': BrowserLocale };
export type NodeCapabilities = SiteCapabilities & { 'auth.client': ServerAuthClient; 'platform.locale': LocaleReader };

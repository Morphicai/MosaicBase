import type { AuthClient, ServerAuthClient } from '@mosaic-base/auth-sdk';
import type { ArticleSDK, ContentEntriesSDK, DynamicContentReader, I18nSDK, SiteSDK } from '@mosaic-base/client-sdk';
import type { BrowserLocale, LocaleReader, NavigationSdk } from '@mosaic-base/shell';
export interface SiteCapabilities {
  'mosaic.navigation': NavigationSdk;
  'mosaic.site.config': Pick<SiteSDK, 'getConfig' | 'getExtensions'>;
  'mosaic.content.articles': Pick<ArticleSDK, 'list' | 'getById' | 'getBySlug' | 'getPreview' | 'search'>;
  'mosaic.content.dynamic': DynamicContentReader;
  'mosaic.content.entries': Pick<ContentEntriesSDK, 'getSingleton' | 'getRecord' | 'list' | 'getMetadata'>;
  'mosaic.i18n': Pick<I18nSDK, 'load' | 't' | 'clearCache' | 'refresh'> & Partial<Pick<I18nSDK, 'loadResolved' | 'loadExact' | 'refreshExact' | 'resolveText'>>;
}
export type BrowserCapabilities = SiteCapabilities & { 'mosaic.auth': AuthClient; 'mosaic.locale': BrowserLocale };
export type NodeCapabilities = SiteCapabilities & { 'mosaic.auth': ServerAuthClient; 'mosaic.locale': LocaleReader };

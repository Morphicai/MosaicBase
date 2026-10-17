import { I18nSDK, ArticleSDK, type HttpReader } from '../src';

/** A host-supplied structural transport: no axios class or hidden defaults required. */
export function createReaders(http: HttpReader) {
  return { translations: new I18nSDK(http), articles: new ArticleSDK(http) };
}

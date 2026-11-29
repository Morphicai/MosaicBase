import type { HttpClient, HttpReader } from "@mosaic-base/shell";
import type { ResolvedText, TextReference } from "@mosaic-base/site-contract";

export interface I18nOptions { cacheTtlMs?: number }
type ResolvedMessages = { messages: Record<string, string>; resolvedLocales?: Record<string, string> };

/** Public namespace reader. Configure an absolute HTTP base URL when used on a server. */
export class I18nSDK {
  private cache = new Map<string, { data: ResolvedMessages; expiresAt: number }>();
  private pending = new Map<string, Promise<ResolvedMessages>>();
  private readonly ttl: number;

  constructor(private readonly http: HttpReader & Partial<Pick<HttpClient, 'post'>>, options: I18nOptions = {}) {
    this.ttl = Math.max(0, options.cacheTtlMs ?? 60_000);
  }

  async load(namespace: string, locale = 'zh-CN'): Promise<Record<string, string>> {
    return (await this.loadResolved(namespace, locale)).messages;
  }

  async loadResolved(namespace: string, locale = 'zh-CN'): Promise<ResolvedMessages> {
    return this.read(namespace, locale, false);
  }

  loadExact(namespace: string, locale: string): Promise<ResolvedMessages> {
    return this.read(namespace, locale, true);
  }

  private async read(namespace: string, locale: string, exact: boolean): Promise<ResolvedMessages> {
    const key = `${namespace}:${locale}:${exact}`;
    const hit = this.cache.get(key);
    if (hit && hit.expiresAt > Date.now()) return this.copyMessages(hit.data);
    let request = this.pending.get(key);
    if (!request) {
      request = this.http.get<{ code: number; data: ResolvedMessages & { namespace: string; locale: string } }>(
        `/i18n/${encodeURIComponent(namespace)}?locale=${encodeURIComponent(locale)}${exact ? '&exact=true' : ''}`,
        { skipDedup: true },
      ).then(res => {
        const data = res?.data;
        if (res?.code !== 200 || data?.namespace !== namespace || data?.locale !== locale || !data.messages || typeof data.messages !== 'object' || Array.isArray(data.messages) || Object.values(data.messages).some(value => typeof value !== 'string')) {
          throw new Error('Invalid i18n response');
        }
        if (data.resolvedLocales !== undefined && (!data.resolvedLocales || Array.isArray(data.resolvedLocales) || typeof data.resolvedLocales !== 'object' ||
          Object.values(data.resolvedLocales).some(value => typeof value !== 'string'))) throw new Error('Invalid i18n locale metadata');
        if (exact && (!data.resolvedLocales || Object.keys(data.messages).some(message =>
          !Object.prototype.hasOwnProperty.call(data.resolvedLocales, message) || data.resolvedLocales![message] !== Intl.getCanonicalLocales(locale)[0]))) {
          throw new Error('Invalid exact-language i18n response');
        }
        const resolved = this.copyMessages(data);
        if (this.pending.get(key) === request) this.cache.set(key, { data: resolved, expiresAt: Date.now() + this.ttl });
        return resolved;
      }).finally(() => { if (this.pending.get(key) === request) this.pending.delete(key); });
      this.pending.set(key, request);
    }
    return this.copyMessages(await request);
  }

  private copyMessages(data: ResolvedMessages): ResolvedMessages {
    return { messages: { ...data.messages }, ...(data.resolvedLocales && { resolvedLocales: { ...data.resolvedLocales } }) };
  }

  async t(namespace: string, key: string, locale = 'zh-CN'): Promise<string> {
    const messages = await this.load(namespace, locale);
    return Object.prototype.hasOwnProperty.call(messages, key) ? messages[key] : key;
  }

  /** Refresh only this namespace/locale; superseded requests cannot replace its cache. */
  refresh(namespace: string, locale = 'zh-CN'): Promise<Record<string, string>> {
    const key = `${namespace}:${locale}:false`;
    this.cache.delete(key); this.pending.delete(key);
    return this.load(namespace, locale);
  }

  refreshExact(namespace: string, locale: string): Promise<ResolvedMessages> {
    const key = `${namespace}:${locale}:true`;
    this.cache.delete(key); this.pending.delete(key);
    return this.loadExact(namespace, locale);
  }

  async resolveText(values: TextReference[], locale: string): Promise<Array<ResolvedText | null>> {
    if (!values.length) return [];
    if (!this.http.post) throw new Error('Text reference resolution requires HTTP POST');
    const response = await this.http.post<{ code: number; data: Array<ResolvedText | null> }>('/i18n/text/resolve', { values, locale });
    if (response?.code !== 200 || !Array.isArray(response.data) || response.data.length !== values.length ||
      response.data.some(value => value !== null && (typeof value?.text !== 'string' ||
        value.locale !== undefined && typeof value.locale !== 'string'))) throw new Error('Invalid text reference response');
    return response.data;
  }

  clearCache(): void { this.cache.clear(); this.pending.clear(); }
}

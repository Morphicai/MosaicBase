import type { HttpReader } from "@mosaic-base/shell";

export interface I18nOptions { cacheTtlMs?: number }

/** Public namespace reader. Configure an absolute HTTP base URL when used on a server. */
export class I18nSDK {
  private cache = new Map<string, { messages: Record<string, string>; expiresAt: number }>();
  private pending = new Map<string, Promise<Record<string, string>>>();
  private readonly ttl: number;

  constructor(private readonly http: HttpReader, options: I18nOptions = {}) {
    this.ttl = Math.max(0, options.cacheTtlMs ?? 60_000);
  }

  async load(namespace: string, locale = 'zh-CN'): Promise<Record<string, string>> {
    const key = `${namespace}:${locale}`;
    const hit = this.cache.get(key);
    if (hit && hit.expiresAt > Date.now()) return { ...hit.messages };
    let request = this.pending.get(key);
    if (!request) {
      request = this.http.get<{ code: number; data: { namespace: string; locale: string; messages: Record<string, string> } }>(
        `/i18n/${encodeURIComponent(namespace)}?locale=${encodeURIComponent(locale)}`,
        { skipDedup: true },
      ).then(res => {
        const data = res?.data;
        if (res?.code !== 200 || data?.namespace !== namespace || data?.locale !== locale || !data.messages || typeof data.messages !== 'object' || Array.isArray(data.messages) || Object.values(data.messages).some(value => typeof value !== 'string')) {
          throw new Error('Invalid i18n response');
        }
        const messages = { ...data.messages };
        if (this.pending.get(key) === request) this.cache.set(key, { messages, expiresAt: Date.now() + this.ttl });
        return messages;
      }).finally(() => { if (this.pending.get(key) === request) this.pending.delete(key); });
      this.pending.set(key, request);
    }
    return { ...await request };
  }

  async t(namespace: string, key: string, locale = 'zh-CN'): Promise<string> {
    const messages = await this.load(namespace, locale);
    return Object.prototype.hasOwnProperty.call(messages, key) ? messages[key] : key;
  }

  /** Refresh only this namespace/locale; superseded requests cannot replace its cache. */
  refresh(namespace: string, locale = 'zh-CN'): Promise<Record<string, string>> {
    const key = `${namespace}:${locale}`;
    this.cache.delete(key); this.pending.delete(key);
    return this.load(namespace, locale);
  }

  clearCache(): void { this.cache.clear(); this.pending.clear(); }
}

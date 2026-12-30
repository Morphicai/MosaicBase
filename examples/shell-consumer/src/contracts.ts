// Contract only. Consumer JS must not import the producer implementation.
interface MessagesSdk {
      load(namespace: string, locale?: string): Promise<Record<string, string>>;
      t(namespace: string, key: string, locale?: string): Promise<string>;
      clearCache(): void;
}
declare module '@mosaic-base/shell/contracts' {
  interface SdkRegistry {
    'i18n.messages': MessagesSdk;
    'mosaic.i18n': MessagesSdk;
  }
}
export type Messages = Record<string, string>;

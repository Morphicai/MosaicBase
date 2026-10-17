// Contract only. Consumer JS must not import the producer implementation.
declare module '@mosaic-base/shell/contracts' {
  interface SdkRegistry {
    'i18n.messages': {
      load(namespace: string, locale?: string): Promise<Record<string, string>>;
      t(namespace: string, key: string, locale?: string): Promise<string>;
      clearCache(): void;
    };
  }
}
export type Messages = Record<string, string>;

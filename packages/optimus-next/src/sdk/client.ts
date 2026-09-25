import { createOptimusClient } from "@optimus/client-sdk";

/** Next is the first consumer-owned compatibility facade; the workspace SDK itself has no singleton. */
export const optimusNextClient = createOptimusClient({
  realmKey: process.env.NEXT_PUBLIC_OPTIMUS_AUTH_REALM_KEY || "default-client",
});
export const articleSDK = optimusNextClient.article;
export const dynamicContentSDK = optimusNextClient.dynamicContent;
export const collectionSDK = optimusNextClient.collection;
export const i18nSDK = optimusNextClient.i18n;

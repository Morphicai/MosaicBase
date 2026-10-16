import { createOptimusClient } from "@mosaic-base/client-sdk";

/** Portal-owned business client; authentication uses the independent Auth SDK. */
export const optimusNextClient = createOptimusClient({
  appId: "portal",
});
export const articleSDK = optimusNextClient.article;
export const dynamicContentSDK = optimusNextClient.dynamicContent;
export const collectionSDK = optimusNextClient.collection;
export const i18nSDK = optimusNextClient.i18n;

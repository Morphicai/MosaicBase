import { promotionCollections } from "./promotion-model";
import { metadataCollections } from "../metadata/metadata-model";
import { nativeFormCollection } from "../form/form-content-model";
import { nativeI18nCollections } from "../i18n/i18n-content-model";
import { nativeArticleCollections } from "../article/article-content-model";
import { nativeSiteCollections } from "../site/site-content-model";
import { managedContentCollections } from "../managed-content/managed-content.store";

export const HOME_COPY = "mosaic-home-copy";

export function nativeContentCollections(postgres = false) {
    return [{
        slug: HOME_COPY,
        lockDocuments: false,
        indexes: [{ fields: ["key", "language"], unique: true }],
        fields: [
            { name: "key", type: "text", required: true },
            // Site policy admits canonical language tags at runtime, independently of a Payload locale enum.
            { name: "language", type: "text", required: true },
            { name: "value", type: "textarea", required: true, maxLength: 65536 },
            ...(postgres ? [{ name: "metadataReference", type: "json" }] : []),
        ],
    }, nativeFormCollection(), ...nativeI18nCollections(), ...nativeSiteCollections(), ...nativeArticleCollections(),
    ...(postgres ? [...managedContentCollections(), ...promotionCollections(), ...metadataCollections()] : [])];
}

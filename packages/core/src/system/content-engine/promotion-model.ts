export const PROMOTIONS = "mosaic-promotions";
export const PROMOTION_VERSIONS = "mosaic-promotion-versions";

export function promotionCollections() {
    return [{
        slug: PROMOTIONS,
        lockDocuments: false,
        fields: [
            { name: "key", type: "text", required: true, unique: true },
            { name: "revision", type: "number", required: true },
            { name: "draftVersion", type: "number" },
            { name: "publishedVersion", type: "number" },
        ],
    }, {
        slug: PROMOTION_VERSIONS,
        lockDocuments: false,
        fields: [
            { name: "promotion", type: "relationship", relationTo: PROMOTIONS, required: true, index: true },
            { name: "content", type: "json", required: true },
        ],
    }];
}

export const PROMOTION_SCHEMA = `
CREATE TABLE mosaic_promotions (
    id serial PRIMARY KEY,
    key varchar NOT NULL UNIQUE,
    revision numeric NOT NULL,
    draft_version numeric,
    published_version numeric,
    created_at timestamptz(3) NOT NULL DEFAULT now(),
    updated_at timestamptz(3) NOT NULL DEFAULT now()
);
CREATE TABLE mosaic_promotion_versions (
    id serial PRIMARY KEY,
    promotion_id integer NOT NULL REFERENCES mosaic_promotions(id),
    content jsonb NOT NULL,
    created_at timestamptz(3) NOT NULL DEFAULT now(),
    updated_at timestamptz(3) NOT NULL DEFAULT now()
);
CREATE INDEX mosaic_promotion_versions_promotion_idx ON mosaic_promotion_versions(promotion_id);
CREATE TABLE mosaic_promotion_commands (
    actor varchar NOT NULL,
    command_id uuid NOT NULL,
    fingerprint varchar NOT NULL,
    result jsonb NOT NULL,
    PRIMARY KEY (actor, command_id)
);
CREATE TABLE mosaic_home_promotion (
    id integer PRIMARY KEY CHECK (id = 1),
    promotion_key varchar REFERENCES mosaic_promotions(key)
);
ALTER TABLE op_content_media_reference DROP CONSTRAINT op_content_media_reference_owner_kind_check;
ALTER TABLE op_content_media_reference ADD CHECK (owner_kind IN ('article-version', 'site', 'home-copy', 'promotion-version'));
ALTER TABLE mosaic_articles ADD COLUMN promotion_key varchar REFERENCES mosaic_promotions(key);
ALTER TABLE _mosaic_articles_v ADD COLUMN version_promotion_key varchar;
ALTER TABLE payload_locked_documents_rels
    ADD COLUMN mosaic_promotions_id integer REFERENCES mosaic_promotions(id) ON DELETE CASCADE,
    ADD COLUMN mosaic_promotion_versions_id integer REFERENCES mosaic_promotion_versions(id) ON DELETE CASCADE;
`;

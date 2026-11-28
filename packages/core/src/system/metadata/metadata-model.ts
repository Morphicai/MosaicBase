export const METADATA_DOCUMENTS = "mosaic-metadata";
export const METADATA_VERSIONS = "mosaic-metadata-versions";

export function metadataCollections() {
    return [{
        slug: METADATA_DOCUMENTS,
        lockDocuments: false,
        fields: [
            { name: "address", type: "text", required: true, unique: true },
            { name: "revision", type: "number", required: true },
            { name: "draftVersion", type: "number" },
            { name: "publishedVersion", type: "number" },
        ],
    }, {
        slug: METADATA_VERSIONS,
        lockDocuments: false,
        fields: [
            { name: "document", type: "relationship", relationTo: METADATA_DOCUMENTS, required: true, index: true },
            { name: "content", type: "json", required: true },
        ],
    }];
}

export const METADATA_SCHEMA = `
CREATE TABLE mosaic_metadata (
    id serial PRIMARY KEY,
    address varchar NOT NULL UNIQUE,
    revision numeric NOT NULL CHECK (revision >= 0),
    draft_version numeric,
    published_version numeric,
    created_at timestamptz(3) NOT NULL DEFAULT now(),
    updated_at timestamptz(3) NOT NULL DEFAULT now()
);
CREATE TABLE mosaic_metadata_versions (
    id serial PRIMARY KEY,
    document_id integer NOT NULL REFERENCES mosaic_metadata(id),
    content jsonb NOT NULL,
    created_at timestamptz(3) NOT NULL DEFAULT now(),
    updated_at timestamptz(3) NOT NULL DEFAULT now()
);
CREATE INDEX mosaic_metadata_versions_document_idx ON mosaic_metadata_versions(document_id);
CREATE TABLE mosaic_metadata_dependencies (
    consumer varchar NOT NULL,
    source varchar NOT NULL REFERENCES mosaic_metadata(address),
    PRIMARY KEY (consumer, source)
);
CREATE INDEX mosaic_metadata_dependencies_source_idx ON mosaic_metadata_dependencies(source);
CREATE TABLE mosaic_metadata_commands (
    actor varchar NOT NULL,
    command_id uuid NOT NULL,
    fingerprint varchar NOT NULL,
    result jsonb NOT NULL,
    PRIMARY KEY (actor, command_id)
);
CREATE TABLE mosaic_metadata_previews (
    id uuid PRIMARY KEY,
    subject varchar NOT NULL,
    snapshot jsonb NOT NULL,
    expires_at timestamptz NOT NULL
);
CREATE INDEX mosaic_metadata_previews_expiration_idx ON mosaic_metadata_previews(expires_at);
ALTER TABLE op_content_media_reference DROP CONSTRAINT op_content_media_reference_owner_kind_check;
ALTER TABLE op_content_media_reference ADD CONSTRAINT op_content_media_reference_owner_kind_check
    CHECK (owner_kind IN ('article-version', 'site', 'home-copy', 'promotion-version', 'managed-record', 'metadata-version'));
ALTER TABLE payload_locked_documents_rels
    ADD COLUMN mosaic_metadata_id integer REFERENCES mosaic_metadata(id) ON DELETE CASCADE,
    ADD COLUMN mosaic_metadata_versions_id integer REFERENCES mosaic_metadata_versions(id) ON DELETE CASCADE;
`;

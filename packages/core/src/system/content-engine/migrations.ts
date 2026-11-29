import { PROMOTION_SCHEMA } from "./promotion-model";
import { METADATA_SCHEMA } from "../metadata/metadata-model";
import { MEDIA_CONTENT_SCHEMA } from "../oss/media-content-migration";
import { ARTICLE_CONTENT_SCHEMA, CONTENT_REFERENCE_NATIVE_SCHEMA, SITE_CONTENT_SCHEMA } from "./native-content-migrations";

// Initial schema generated from nativeContentCollections with Payload PostgreSQL 3.94.2.
const initialSchema = `
CREATE TABLE "mosaic_home_copy" (
	"id" serial PRIMARY KEY NOT NULL,
	"key" varchar NOT NULL,
	"language" varchar NOT NULL,
	"value" varchar NOT NULL,
	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "payload_kv" (
	"id" serial PRIMARY KEY NOT NULL,
	"key" varchar NOT NULL,
	"data" jsonb NOT NULL
);

CREATE TABLE "users_sessions" (
	"_order" integer NOT NULL,
	"_parent_id" integer NOT NULL,
	"id" varchar PRIMARY KEY NOT NULL,
	"created_at" timestamp(3) with time zone,
	"expires_at" timestamp(3) with time zone NOT NULL
);

CREATE TABLE "users" (
	"id" serial PRIMARY KEY NOT NULL,
	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
	"email" varchar NOT NULL,
	"reset_password_token" varchar,
	"reset_password_expiration" timestamp(3) with time zone,
	"salt" varchar,
	"hash" varchar,
	"reset_password_requested_at" timestamp(3) with time zone,
	"login_attempts" numeric DEFAULT 0,
	"lock_until" timestamp(3) with time zone
);

CREATE TABLE "payload_locked_documents" (
	"id" serial PRIMARY KEY NOT NULL,
	"global_slug" varchar,
	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "payload_locked_documents_rels" (
	"id" serial PRIMARY KEY NOT NULL,
	"order" integer,
	"parent_id" integer NOT NULL,
	"path" varchar NOT NULL,
	"users_id" integer
);

CREATE TABLE "payload_preferences" (
	"id" serial PRIMARY KEY NOT NULL,
	"key" varchar,
	"value" jsonb,
	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "payload_preferences_rels" (
	"id" serial PRIMARY KEY NOT NULL,
	"order" integer,
	"parent_id" integer NOT NULL,
	"path" varchar NOT NULL,
	"users_id" integer
);

CREATE TABLE "payload_migrations" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" varchar,
	"batch" numeric,
	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
);

ALTER TABLE "users_sessions" ADD CONSTRAINT "users_sessions_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."payload_locked_documents"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_users_fk" FOREIGN KEY ("users_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "payload_preferences_rels" ADD CONSTRAINT "payload_preferences_rels_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."payload_preferences"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "payload_preferences_rels" ADD CONSTRAINT "payload_preferences_rels_users_fk" FOREIGN KEY ("users_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
CREATE INDEX "mosaic_home_copy_updated_at_idx" ON "mosaic_home_copy" USING btree ("updated_at");
CREATE INDEX "mosaic_home_copy_created_at_idx" ON "mosaic_home_copy" USING btree ("created_at");
CREATE UNIQUE INDEX "key_language_idx" ON "mosaic_home_copy" USING btree ("key","language");
CREATE UNIQUE INDEX "payload_kv_key_idx" ON "payload_kv" USING btree ("key");
CREATE INDEX "users_sessions_order_idx" ON "users_sessions" USING btree ("_order");
CREATE INDEX "users_sessions_parent_id_idx" ON "users_sessions" USING btree ("_parent_id");
CREATE INDEX "users_updated_at_idx" ON "users" USING btree ("updated_at");
CREATE INDEX "users_created_at_idx" ON "users" USING btree ("created_at");
CREATE UNIQUE INDEX "users_email_idx" ON "users" USING btree ("email");
CREATE INDEX "payload_locked_documents_global_slug_idx" ON "payload_locked_documents" USING btree ("global_slug");
CREATE INDEX "payload_locked_documents_updated_at_idx" ON "payload_locked_documents" USING btree ("updated_at");
CREATE INDEX "payload_locked_documents_created_at_idx" ON "payload_locked_documents" USING btree ("created_at");
CREATE INDEX "payload_locked_documents_rels_order_idx" ON "payload_locked_documents_rels" USING btree ("order");
CREATE INDEX "payload_locked_documents_rels_parent_idx" ON "payload_locked_documents_rels" USING btree ("parent_id");
CREATE INDEX "payload_locked_documents_rels_path_idx" ON "payload_locked_documents_rels" USING btree ("path");
CREATE INDEX "payload_locked_documents_rels_users_id_idx" ON "payload_locked_documents_rels" USING btree ("users_id");
CREATE INDEX "payload_preferences_key_idx" ON "payload_preferences" USING btree ("key");
CREATE INDEX "payload_preferences_updated_at_idx" ON "payload_preferences" USING btree ("updated_at");
CREATE INDEX "payload_preferences_created_at_idx" ON "payload_preferences" USING btree ("created_at");
CREATE INDEX "payload_preferences_rels_order_idx" ON "payload_preferences_rels" USING btree ("order");
CREATE INDEX "payload_preferences_rels_parent_idx" ON "payload_preferences_rels" USING btree ("parent_id");
CREATE INDEX "payload_preferences_rels_path_idx" ON "payload_preferences_rels" USING btree ("path");
CREATE INDEX "payload_preferences_rels_users_id_idx" ON "payload_preferences_rels" USING btree ("users_id");
CREATE INDEX "payload_migrations_updated_at_idx" ON "payload_migrations" USING btree ("updated_at");
CREATE INDEX "payload_migrations_created_at_idx" ON "payload_migrations" USING btree ("created_at");
`;

const formSchema = `
CREATE TABLE "mosaic_forms" (
	"id" serial PRIMARY KEY NOT NULL,
	"slug" varchar NOT NULL,
	"revision" numeric DEFAULT 1 NOT NULL,
	"draft" jsonb NOT NULL,
	"published" jsonb,
	"published_version" numeric DEFAULT 0 NOT NULL,
	"enabled" boolean DEFAULT false,
	"archived" boolean DEFAULT false,
	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
);

CREATE UNIQUE INDEX "mosaic_forms_slug_idx" ON "mosaic_forms" USING btree ("slug");
CREATE INDEX "mosaic_forms_updated_at_idx" ON "mosaic_forms" USING btree ("updated_at");
CREATE INDEX "mosaic_forms_created_at_idx" ON "mosaic_forms" USING btree ("created_at");
`;

const i18nSchema = `
CREATE TABLE "mosaic_translations" (
	"id" serial PRIMARY KEY NOT NULL,
	"namespace" varchar NOT NULL,
	"entry_key" varchar NOT NULL,
	"translations" jsonb NOT NULL,
	"remark" varchar,
	"row_revision" numeric DEFAULT 1 NOT NULL,
	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "mosaic_translation_namespaces" (
	"id" serial PRIMARY KEY NOT NULL,
	"namespace" varchar NOT NULL,
	"content_revision" numeric DEFAULT 0 NOT NULL,
	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
);

CREATE INDEX "mosaic_translations_updated_at_idx" ON "mosaic_translations" USING btree ("updated_at");
CREATE INDEX "mosaic_translations_created_at_idx" ON "mosaic_translations" USING btree ("created_at");
CREATE UNIQUE INDEX "namespace_entryKey_idx" ON "mosaic_translations" USING btree ("namespace","entry_key");
CREATE UNIQUE INDEX "mosaic_translation_namespaces_namespace_idx" ON "mosaic_translation_namespaces" USING btree ("namespace");
CREATE INDEX "mosaic_translation_namespaces_updated_at_idx" ON "mosaic_translation_namespaces" USING btree ("updated_at");
CREATE INDEX "mosaic_translation_namespaces_created_at_idx" ON "mosaic_translation_namespaces" USING btree ("created_at");
`;

const managedContentSchema = `
CREATE TABLE managed_models (
    id serial PRIMARY KEY,
    owner_kind varchar NOT NULL,
    owner_key varchar NOT NULL,
    model_key varchar NOT NULL,
    status varchar NOT NULL DEFAULT 'candidate',
    is_public boolean NOT NULL DEFAULT false,
    access_mode varchar NOT NULL DEFAULT 'inherit',
    definition_revision numeric NOT NULL DEFAULT 0,
    candidate_revision numeric NOT NULL DEFAULT 0,
    declared_version numeric,
    declared_digest varchar,
    candidate jsonb,
    active jsonb,
    created_at timestamptz(3) NOT NULL DEFAULT now(),
    updated_at timestamptz(3) NOT NULL DEFAULT now(),
    UNIQUE (owner_kind, owner_key, model_key)
);

CREATE TABLE managed_records (
    id serial PRIMARY KEY,
    model_id varchar NOT NULL,
    record_key varchar COLLATE "C" NOT NULL,
    revision numeric NOT NULL DEFAULT 1,
    visible boolean NOT NULL DEFAULT false,
    archived boolean NOT NULL DEFAULT false,
    content jsonb NOT NULL,
    created_at timestamptz(3) NOT NULL DEFAULT now(),
    updated_at timestamptz(3) NOT NULL DEFAULT now(),
    UNIQUE (model_id, record_key)
);

CREATE TABLE managed_grants (
    id serial PRIMARY KEY,
    owner_kind varchar NOT NULL,
    owner_key varchar NOT NULL,
    model_key varchar NOT NULL,
    subject_type varchar NOT NULL,
    subject_id varchar NOT NULL,
    actions jsonb NOT NULL,
    created_at timestamptz(3) NOT NULL DEFAULT now(),
    updated_at timestamptz(3) NOT NULL DEFAULT now(),
    UNIQUE (owner_kind, owner_key, model_key, subject_type, subject_id)
);
`;

const systemContentExtensions = `
ALTER TABLE mosaic_articles ADD COLUMN extensions jsonb;
ALTER TABLE _mosaic_articles_v ADD COLUMN version_extensions jsonb;
ALTER TABLE mosaic_translations ADD COLUMN extensions jsonb;
INSERT INTO managed_models (owner_kind, owner_key, model_key, status, definition_revision, active)
VALUES ('system', 'mosaic', 'articles', 'active', 1, '[]'),
       ('system', 'mosaic', 'translation-entries', 'active', 1, '[]')
ON CONFLICT (owner_kind, owner_key, model_key) DO NOTHING;
`;

const completeSystemContentModels = `
ALTER TABLE mosaic_categories ADD COLUMN extensions jsonb;
ALTER TABLE mosaic_site_presentation ADD COLUMN extensions jsonb;

UPDATE managed_models
SET model_key = '_' || model_key,
    active = jsonb_build_object('fields', active),
    candidate = CASE WHEN candidate IS NULL THEN NULL ELSE jsonb_build_object('fields', candidate) END
WHERE owner_kind = 'system' AND owner_key = 'mosaic' AND model_key IN ('articles', 'translation-entries');

INSERT INTO managed_models (owner_kind, owner_key, model_key, status, definition_revision, active)
VALUES ('system', 'mosaic', '_categories', 'active', 1, '{"fields": []}'),
       ('system', 'mosaic', '_site-presentation', 'active', 1, '{"fields": []}'),
       ('system', 'mosaic', '_form-definitions', 'active', 1, '{"fields": []}');

ALTER TABLE managed_models ADD CONSTRAINT managed_model_key_scope CHECK (
    (owner_kind = 'system' AND model_key ~ '^_[a-z][a-z0-9-]{1,58}[a-z0-9]$')
 OR (owner_kind IN ('site', 'app') AND model_key ~ '^[a-z][a-z0-9-]{1,58}[a-z0-9]$')
);
`;

export function contentMigrations(sql: { raw(text: string): unknown }) {
    return [{
        name: "20261125_000001_mosaic_content",
        up: ({ db }: { db: { execute(query: unknown): Promise<unknown> } }) => db.execute(sql.raw(initialSchema)),
    }, {
        name: "20261125_000002_mosaic_forms",
        up: ({ db }: { db: { execute(query: unknown): Promise<unknown> } }) => db.execute(sql.raw(formSchema)),
    }, {
        name: "20261125_000003_mosaic_translations",
        up: ({ db }: { db: { execute(query: unknown): Promise<unknown> } }) => db.execute(sql.raw(i18nSchema)),
    }, {
        name: "20261125_000004_mosaic_media",
        up: ({ db }: { db: { execute(query: unknown): Promise<unknown> } }) => db.execute(sql.raw(MEDIA_CONTENT_SCHEMA)),
    }, {
        name: "20261125_000005_mosaic_site",
        up: ({ db }: { db: { execute(query: unknown): Promise<unknown> } }) => db.execute(sql.raw(SITE_CONTENT_SCHEMA)),
    }, {
        name: "20261125_000006_mosaic_articles",
        up: ({ db }: { db: { execute(query: unknown): Promise<unknown> } }) => db.execute(sql.raw(ARTICLE_CONTENT_SCHEMA)),
    }, {
        name: "20261126_000007_managed_content",
        up: ({ db }: { db: { execute(query: unknown): Promise<unknown> } }) => db.execute(sql.raw(managedContentSchema)),
    }, {
        name: "20261126_000008_system_content_extensions",
        up: ({ db }: { db: { execute(query: unknown): Promise<unknown> } }) => db.execute(sql.raw(systemContentExtensions)),
    }, {
        name: "20261126_000009_complete_system_content_models",
        up: ({ db }: { db: { execute(query: unknown): Promise<unknown> } }) => db.execute(sql.raw(completeSystemContentModels)),
    }, {
        name: "20261127_000010_remove_form_content_model",
        up: ({ db }: { db: { execute(query: unknown): Promise<unknown> } }) => db.execute(sql.raw(
            "DELETE FROM managed_models WHERE owner_kind = 'system' AND owner_key = 'mosaic' AND model_key = '_form-definitions'",
        )),
    }, {
        name: "20261127_000011_promotions",
        up: ({ db }: { db: { execute(query: unknown): Promise<unknown> } }) => db.execute(sql.raw(PROMOTION_SCHEMA)),
    }, {
        name: "20261127_000012_managed_content_media",
        up: ({ db }: { db: { execute(query: unknown): Promise<unknown> } }) => db.execute(sql.raw(`
            ALTER TABLE op_content_media_reference DROP CONSTRAINT op_content_media_reference_owner_kind_check;
            ALTER TABLE op_content_media_reference ADD CONSTRAINT op_content_media_reference_owner_kind_check
                CHECK (owner_kind IN ('article-version', 'site', 'home-copy', 'promotion-version', 'managed-record'));
            CREATE INDEX managed_records_reference_scope_idx ON managed_records (model_id) WHERE content ? 'references';
        `)),
    }, {
        name: "20261127_000013_retire_managed_field_bindings",
        up: ({ db }: { db: { execute(query: unknown): Promise<unknown> } }) => db.execute(sql.raw(`
            WITH cleaned AS (
                SELECT id,
                    CASE WHEN active @? '$.fields[*].referenceable' OR active @? '$.fields[*].allowReference' THEN
                        jsonb_set(active, '{fields}', (SELECT jsonb_agg(field - 'referenceable' - 'allowReference' ORDER BY position)
                            FROM jsonb_array_elements(active -> 'fields') WITH ORDINALITY AS entries(field, position)))
                        ELSE active END AS active,
                    CASE WHEN candidate @? '$.fields[*].referenceable' OR candidate @? '$.fields[*].allowReference' THEN
                        jsonb_set(candidate, '{fields}', (SELECT jsonb_agg(field - 'referenceable' - 'allowReference' ORDER BY position)
                            FROM jsonb_array_elements(candidate -> 'fields') WITH ORDINALITY AS entries(field, position)))
                        ELSE candidate END AS candidate
                FROM managed_models
                WHERE owner_kind IN ('site', 'app')
            )
            UPDATE managed_models m SET active = cleaned.active, candidate = cleaned.candidate,
                definition_revision = m.definition_revision + (m.active IS DISTINCT FROM cleaned.active)::int,
                candidate_revision = m.candidate_revision + (m.candidate IS DISTINCT FROM cleaned.candidate)::int,
                updated_at = now()
            FROM cleaned WHERE m.id = cleaned.id
                AND (m.active IS DISTINCT FROM cleaned.active OR m.candidate IS DISTINCT FROM cleaned.candidate);

            UPDATE managed_records SET visible = false, revision = revision + 1, updated_at = now()
                WHERE visible AND NOT archived AND content ? 'references';
            DROP INDEX managed_records_reference_scope_idx;
        `)),
    }, {
        name: "20261127_000014_metadata",
        up: ({ db }: { db: { execute(query: unknown): Promise<unknown> } }) => db.execute(sql.raw(METADATA_SCHEMA)),
    }, {
        name: "20261127_000015_retire_metadata_bindings",
        up: ({ db }: { db: { execute(query: unknown): Promise<unknown> } }) => db.execute(sql.raw(`
            DELETE FROM mosaic_metadata_dependencies WHERE consumer LIKE 'bindings/%';
            DELETE FROM mosaic_metadata_previews WHERE snapshot ? 'version';
            DELETE FROM mosaic_metadata_commands WHERE result ->> 'address' LIKE 'bindings/%';
            DELETE FROM op_content_media_reference r
                USING mosaic_metadata_versions v, mosaic_metadata d
                WHERE r.owner_kind = 'metadata-version' AND r.owner_key = v.id::text
                    AND v.document_id = d.id AND d.address LIKE 'bindings/%';
            DELETE FROM mosaic_metadata_versions v USING mosaic_metadata d
                WHERE v.document_id = d.id AND d.address LIKE 'bindings/%';
            DELETE FROM mosaic_metadata WHERE address LIKE 'bindings/%';
        `)),
    }, {
        name: "20261127_000016_content_field_metadata_references",
        up: ({ db }: { db: { execute(query: unknown): Promise<unknown> } }) => db.execute(sql.raw(`
            ALTER TABLE mosaic_home_copy ADD COLUMN metadata_reference jsonb;
            ALTER TABLE mosaic_metadata_dependencies DROP CONSTRAINT mosaic_metadata_dependencies_source_fkey;

            CREATE TABLE mosaic_content_reference_consumers (
                consumer text PRIMARY KEY,
                plans jsonb NOT NULL
            );
            CREATE TABLE mosaic_content_reference_projections (
                consumer text NOT NULL,
                locale text NOT NULL,
                field text NOT NULL,
                value jsonb NOT NULL,
                PRIMARY KEY (consumer, locale, field)
            );
            ${CONTENT_REFERENCE_NATIVE_SCHEMA}
        `)),
    }, {
        name: "20261128_000017_category_translations",
        up: ({ db }: { db: { execute(query: unknown): Promise<unknown> } }) =>
            db.execute(sql.raw("ALTER TABLE mosaic_categories ADD COLUMN translations jsonb")),
    }];
}

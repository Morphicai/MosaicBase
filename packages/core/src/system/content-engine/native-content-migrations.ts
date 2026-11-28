// Versioned DDL generated from Payload PostgreSQL adapter 3.94.2 with schema push disabled.

export const CONTENT_REFERENCE_NATIVE_SCHEMA = `
ALTER TABLE mosaic_categories ADD COLUMN metadata_references jsonb;
ALTER TABLE mosaic_articles ADD COLUMN metadata_references jsonb;
ALTER TABLE _mosaic_articles_v ADD COLUMN version_metadata_references jsonb;
ALTER TABLE mosaic_site_presentation ADD COLUMN metadata_references jsonb;
`;

export const SITE_CONTENT_SCHEMA = `
CREATE TABLE "mosaic_site_presentation" (
	"id" serial PRIMARY KEY NOT NULL,
	"key" varchar NOT NULL,
	"installation_id" varchar NOT NULL,
	"revision" numeric NOT NULL,
	"logo_url" varchar,
	"seo_image_url" varchar,
	"copy" jsonb NOT NULL,
	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "mosaic_site_policy" (
	"id" serial PRIMARY KEY NOT NULL,
	"key" varchar NOT NULL,
	"installation_id" varchar NOT NULL,
	"revision" numeric NOT NULL,
	"public_url" varchar NOT NULL,
	"default_language" varchar NOT NULL,
	"enabled_languages" jsonb NOT NULL,
	"publication_markers" jsonb NOT NULL,
	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
);

CREATE UNIQUE INDEX "mosaic_site_presentation_key_idx" ON "mosaic_site_presentation" USING btree ("key");
CREATE INDEX "mosaic_site_presentation_updated_at_idx" ON "mosaic_site_presentation" USING btree ("updated_at");
CREATE INDEX "mosaic_site_presentation_created_at_idx" ON "mosaic_site_presentation" USING btree ("created_at");
CREATE UNIQUE INDEX "mosaic_site_policy_key_idx" ON "mosaic_site_policy" USING btree ("key");
CREATE INDEX "mosaic_site_policy_updated_at_idx" ON "mosaic_site_policy" USING btree ("updated_at");
CREATE INDEX "mosaic_site_policy_created_at_idx" ON "mosaic_site_policy" USING btree ("created_at");
`;

export const ARTICLE_CONTENT_SCHEMA = `
CREATE TYPE "public"."enum_mosaic_articles_status" AS ENUM('draft', 'published');
CREATE TYPE "public"."enum__mosaic_articles_v_version_status" AS ENUM('draft', 'published');
CREATE TABLE "mosaic_categories" (
	"id" serial PRIMARY KEY NOT NULL,
	"code" varchar NOT NULL,
	"name" varchar NOT NULL,
	"description" varchar,
	"icon" varchar,
	"config" jsonb,
	"parent_id" integer,
	"sort_weight" numeric DEFAULT 0 NOT NULL,
	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "mosaic_articles" (
	"id" serial PRIMARY KEY NOT NULL,
	"language" varchar,
	"translation_group" varchar,
	"slug" varchar,
	"category_id" integer,
	"title" varchar,
	"summary" varchar,
	"content" varchar,
	"cover_images" jsonb,
	"preview_category" jsonb,
	"sort_weight" numeric DEFAULT 0,
	"seo_title" varchar,
	"seo_description" varchar,
	"seo_keywords" varchar,
	"version_number" numeric,
	"editor" varchar,
	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
	"_status" "enum_mosaic_articles_status" DEFAULT 'draft'
);

CREATE TABLE "_mosaic_articles_v" (
	"id" serial PRIMARY KEY NOT NULL,
	"parent_id" integer,
	"version_language" varchar,
	"version_translation_group" varchar,
	"version_slug" varchar,
	"version_category_id" integer,
	"version_title" varchar,
	"version_summary" varchar,
	"version_content" varchar,
	"version_cover_images" jsonb,
	"version_preview_category" jsonb,
	"version_sort_weight" numeric DEFAULT 0,
	"version_seo_title" varchar,
	"version_seo_description" varchar,
	"version_seo_keywords" varchar,
	"version_version_number" numeric,
	"version_editor" varchar,
	"version_updated_at" timestamp(3) with time zone,
	"version_created_at" timestamp(3) with time zone,
	"version__status" "enum__mosaic_articles_v_version_status" DEFAULT 'draft',
	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
	"latest" boolean
);

CREATE TABLE "mosaic_article_state" (
	"id" serial PRIMARY KEY NOT NULL,
	"article_id" integer NOT NULL,
	"edit_revision" numeric NOT NULL,
	"author" varchar NOT NULL,
	"current_version_id" numeric NOT NULL,
	"published_version_id" numeric,
	"published_at" timestamp(3) with time zone,
	"scheduled_at" timestamp(3) with time zone,
	"deleted_at" timestamp(3) with time zone,
	"deleted_by" varchar,
	"archived" boolean DEFAULT false,
	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "mosaic_article_receipts" (
	"id" serial PRIMARY KEY NOT NULL,
	"actor_id" varchar NOT NULL,
	"command_id" varchar NOT NULL,
	"fingerprint" varchar NOT NULL,
	"result" jsonb NOT NULL,
	"expires_at" timestamp(3) with time zone NOT NULL,
	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "mosaic_article_operations" (
	"id" serial PRIMARY KEY NOT NULL,
	"article_id" integer NOT NULL,
	"operation_type" varchar NOT NULL,
	"description" varchar,
	"before_data" jsonb,
	"after_data" jsonb,
	"actor" varchar NOT NULL,
	"status" varchar NOT NULL,
	"error_message" varchar,
	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
);

ALTER TABLE "mosaic_categories" ADD CONSTRAINT "mosaic_categories_parent_id_mosaic_categories_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."mosaic_categories"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "mosaic_articles" ADD CONSTRAINT "mosaic_articles_category_id_mosaic_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."mosaic_categories"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "_mosaic_articles_v" ADD CONSTRAINT "_mosaic_articles_v_parent_id_mosaic_articles_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."mosaic_articles"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "_mosaic_articles_v" ADD CONSTRAINT "_mosaic_articles_v_version_category_id_mosaic_categories_id_fk" FOREIGN KEY ("version_category_id") REFERENCES "public"."mosaic_categories"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "mosaic_article_state" ADD CONSTRAINT "mosaic_article_state_article_id_mosaic_articles_id_fk" FOREIGN KEY ("article_id") REFERENCES "public"."mosaic_articles"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "mosaic_article_operations" ADD CONSTRAINT "mosaic_article_operations_article_id_mosaic_articles_id_fk" FOREIGN KEY ("article_id") REFERENCES "public"."mosaic_articles"("id") ON DELETE set null ON UPDATE no action;
CREATE UNIQUE INDEX "mosaic_categories_code_idx" ON "mosaic_categories" USING btree ("code");
CREATE INDEX "mosaic_categories_parent_idx" ON "mosaic_categories" USING btree ("parent_id");
CREATE INDEX "mosaic_categories_updated_at_idx" ON "mosaic_categories" USING btree ("updated_at");
CREATE INDEX "mosaic_categories_created_at_idx" ON "mosaic_categories" USING btree ("created_at");
CREATE INDEX "mosaic_articles_category_idx" ON "mosaic_articles" USING btree ("category_id");
CREATE INDEX "mosaic_articles_updated_at_idx" ON "mosaic_articles" USING btree ("updated_at");
CREATE INDEX "mosaic_articles_created_at_idx" ON "mosaic_articles" USING btree ("created_at");
CREATE INDEX "mosaic_articles__status_idx" ON "mosaic_articles" USING btree ("_status");
CREATE UNIQUE INDEX "language_slug_idx" ON "mosaic_articles" USING btree ("language","slug");
CREATE UNIQUE INDEX "translationGroup_language_idx" ON "mosaic_articles" USING btree ("translation_group","language");
CREATE INDEX "language__status_category_idx" ON "mosaic_articles" USING btree ("language","_status","category_id");
CREATE INDEX "_mosaic_articles_v_parent_idx" ON "_mosaic_articles_v" USING btree ("parent_id");
CREATE INDEX "_mosaic_articles_v_version_version_category_idx" ON "_mosaic_articles_v" USING btree ("version_category_id");
CREATE INDEX "_mosaic_articles_v_version_version_updated_at_idx" ON "_mosaic_articles_v" USING btree ("version_updated_at");
CREATE INDEX "_mosaic_articles_v_version_version_created_at_idx" ON "_mosaic_articles_v" USING btree ("version_created_at");
CREATE INDEX "_mosaic_articles_v_version_version__status_idx" ON "_mosaic_articles_v" USING btree ("version__status");
CREATE INDEX "_mosaic_articles_v_created_at_idx" ON "_mosaic_articles_v" USING btree ("created_at");
CREATE INDEX "_mosaic_articles_v_updated_at_idx" ON "_mosaic_articles_v" USING btree ("updated_at");
CREATE INDEX "_mosaic_articles_v_latest_idx" ON "_mosaic_articles_v" USING btree ("latest");
CREATE INDEX "version_language_version_slug_idx" ON "_mosaic_articles_v" USING btree ("version_language","version_slug");
CREATE INDEX "version_translationGroup_version_language_idx" ON "_mosaic_articles_v" USING btree ("version_translation_group","version_language");
CREATE INDEX "version_language_version__status_version_category_idx" ON "_mosaic_articles_v" USING btree ("version_language","version__status","version_category_id");
CREATE UNIQUE INDEX "mosaic_article_state_article_idx" ON "mosaic_article_state" USING btree ("article_id");
CREATE INDEX "mosaic_article_state_updated_at_idx" ON "mosaic_article_state" USING btree ("updated_at");
CREATE INDEX "mosaic_article_state_created_at_idx" ON "mosaic_article_state" USING btree ("created_at");
CREATE INDEX "mosaic_article_receipts_expires_at_idx" ON "mosaic_article_receipts" USING btree ("expires_at");
CREATE INDEX "mosaic_article_receipts_updated_at_idx" ON "mosaic_article_receipts" USING btree ("updated_at");
CREATE INDEX "mosaic_article_receipts_created_at_idx" ON "mosaic_article_receipts" USING btree ("created_at");
CREATE UNIQUE INDEX "actorId_commandId_idx" ON "mosaic_article_receipts" USING btree ("actor_id","command_id");
CREATE INDEX "mosaic_article_operations_article_idx" ON "mosaic_article_operations" USING btree ("article_id");
CREATE INDEX "mosaic_article_operations_updated_at_idx" ON "mosaic_article_operations" USING btree ("updated_at");
CREATE INDEX "mosaic_article_operations_created_at_idx" ON "mosaic_article_operations" USING btree ("created_at");
`;

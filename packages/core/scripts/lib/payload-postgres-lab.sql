-- Initial fixture schema emitted by Payload / db-postgres 3.94.1.
CREATE TYPE "public"."_locales" AS ENUM('en-US', 'zh-CN');
  CREATE TYPE "public"."enum_lab_articles_status" AS ENUM('draft', 'published');
  CREATE TYPE "public"."enum__lab_articles_v_version_status" AS ENUM('draft', 'published');
  CREATE TYPE "public"."enum__lab_articles_v_published_locale" AS ENUM('en-US', 'zh-CN');
  CREATE TABLE "lab_categories" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"name" varchar NOT NULL,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );

  CREATE TABLE "lab_articles" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"publication_key" varchar,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"_status" "enum_lab_articles_status" DEFAULT 'draft'
  );

  CREATE TABLE "lab_articles_locales" (
  	"title" varchar,
  	"id" serial PRIMARY KEY NOT NULL,
  	"_locale" "_locales" NOT NULL,
  	"_parent_id" integer NOT NULL
  );

  CREATE TABLE "lab_articles_rels" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"order" integer,
  	"parent_id" integer NOT NULL,
  	"path" varchar NOT NULL,
  	"lab_categories_id" integer
  );

  CREATE TABLE "_lab_articles_v" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"parent_id" integer,
  	"version_publication_key" varchar,
  	"version_updated_at" timestamp(3) with time zone,
  	"version_created_at" timestamp(3) with time zone,
  	"version__status" "enum__lab_articles_v_version_status" DEFAULT 'draft',
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"snapshot" boolean,
  	"published_locale" "enum__lab_articles_v_published_locale",
  	"latest" boolean
  );

  CREATE TABLE "_lab_articles_v_locales" (
  	"version_title" varchar,
  	"id" serial PRIMARY KEY NOT NULL,
  	"_locale" "_locales" NOT NULL,
  	"_parent_id" integer NOT NULL
  );

  CREATE TABLE "_lab_articles_v_rels" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"order" integer,
  	"parent_id" integer NOT NULL,
  	"path" varchar NOT NULL,
  	"lab_categories_id" integer
  );

  CREATE TABLE "lab_publications" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"revision" numeric NOT NULL,
  	"published_version" numeric,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );

  CREATE TABLE "lab_receipts" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"command_key" varchar NOT NULL,
  	"fingerprint" varchar NOT NULL,
  	"revision" numeric NOT NULL,
  	"version" numeric NOT NULL,
  	"fail_at_commit" boolean DEFAULT false,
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
  	"lab_categories_id" integer,
  	"lab_articles_id" integer,
  	"lab_publications_id" integer,
  	"lab_receipts_id" integer,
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

  ALTER TABLE "lab_articles_locales" ADD CONSTRAINT "lab_articles_locales_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."lab_articles"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "lab_articles_rels" ADD CONSTRAINT "lab_articles_rels_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."lab_articles"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "lab_articles_rels" ADD CONSTRAINT "lab_articles_rels_lab_categories_fk" FOREIGN KEY ("lab_categories_id") REFERENCES "public"."lab_categories"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_lab_articles_v" ADD CONSTRAINT "_lab_articles_v_parent_id_lab_articles_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."lab_articles"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "_lab_articles_v_locales" ADD CONSTRAINT "_lab_articles_v_locales_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_lab_articles_v"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_lab_articles_v_rels" ADD CONSTRAINT "_lab_articles_v_rels_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."_lab_articles_v"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_lab_articles_v_rels" ADD CONSTRAINT "_lab_articles_v_rels_lab_categories_fk" FOREIGN KEY ("lab_categories_id") REFERENCES "public"."lab_categories"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "users_sessions" ADD CONSTRAINT "users_sessions_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."payload_locked_documents"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_lab_categories_fk" FOREIGN KEY ("lab_categories_id") REFERENCES "public"."lab_categories"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_lab_articles_fk" FOREIGN KEY ("lab_articles_id") REFERENCES "public"."lab_articles"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_lab_publications_fk" FOREIGN KEY ("lab_publications_id") REFERENCES "public"."lab_publications"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_lab_receipts_fk" FOREIGN KEY ("lab_receipts_id") REFERENCES "public"."lab_receipts"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_users_fk" FOREIGN KEY ("users_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "payload_preferences_rels" ADD CONSTRAINT "payload_preferences_rels_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."payload_preferences"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "payload_preferences_rels" ADD CONSTRAINT "payload_preferences_rels_users_fk" FOREIGN KEY ("users_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
  CREATE INDEX "lab_categories_updated_at_idx" ON "lab_categories" USING btree ("updated_at");
  CREATE INDEX "lab_categories_created_at_idx" ON "lab_categories" USING btree ("created_at");
  CREATE INDEX "lab_articles_publication_key_idx" ON "lab_articles" USING btree ("publication_key");
  CREATE INDEX "lab_articles_updated_at_idx" ON "lab_articles" USING btree ("updated_at");
  CREATE INDEX "lab_articles_created_at_idx" ON "lab_articles" USING btree ("created_at");
  CREATE INDEX "lab_articles__status_idx" ON "lab_articles" USING btree ("_status");
  CREATE UNIQUE INDEX "lab_articles_locales_locale_parent_id_unique" ON "lab_articles_locales" USING btree ("_locale","_parent_id");
  CREATE INDEX "lab_articles_locales_parent_id_idx" ON "lab_articles_locales" USING btree ("_parent_id");
  CREATE INDEX "lab_articles_rels_order_idx" ON "lab_articles_rels" USING btree ("order");
  CREATE INDEX "lab_articles_rels_parent_idx" ON "lab_articles_rels" USING btree ("parent_id");
  CREATE INDEX "lab_articles_rels_path_idx" ON "lab_articles_rels" USING btree ("path");
  CREATE INDEX "lab_articles_rels_lab_categories_id_idx" ON "lab_articles_rels" USING btree ("lab_categories_id");
  CREATE INDEX "_lab_articles_v_parent_idx" ON "_lab_articles_v" USING btree ("parent_id");
  CREATE INDEX "_lab_articles_v_version_version_publication_key_idx" ON "_lab_articles_v" USING btree ("version_publication_key");
  CREATE INDEX "_lab_articles_v_version_version_updated_at_idx" ON "_lab_articles_v" USING btree ("version_updated_at");
  CREATE INDEX "_lab_articles_v_version_version_created_at_idx" ON "_lab_articles_v" USING btree ("version_created_at");
  CREATE INDEX "_lab_articles_v_version_version__status_idx" ON "_lab_articles_v" USING btree ("version__status");
  CREATE INDEX "_lab_articles_v_created_at_idx" ON "_lab_articles_v" USING btree ("created_at");
  CREATE INDEX "_lab_articles_v_updated_at_idx" ON "_lab_articles_v" USING btree ("updated_at");
  CREATE INDEX "_lab_articles_v_snapshot_idx" ON "_lab_articles_v" USING btree ("snapshot");
  CREATE INDEX "_lab_articles_v_published_locale_idx" ON "_lab_articles_v" USING btree ("published_locale");
  CREATE INDEX "_lab_articles_v_latest_idx" ON "_lab_articles_v" USING btree ("latest");
  CREATE UNIQUE INDEX "_lab_articles_v_locales_locale_parent_id_unique" ON "_lab_articles_v_locales" USING btree ("_locale","_parent_id");
  CREATE INDEX "_lab_articles_v_locales_parent_id_idx" ON "_lab_articles_v_locales" USING btree ("_parent_id");
  CREATE INDEX "_lab_articles_v_rels_order_idx" ON "_lab_articles_v_rels" USING btree ("order");
  CREATE INDEX "_lab_articles_v_rels_parent_idx" ON "_lab_articles_v_rels" USING btree ("parent_id");
  CREATE INDEX "_lab_articles_v_rels_path_idx" ON "_lab_articles_v_rels" USING btree ("path");
  CREATE INDEX "_lab_articles_v_rels_lab_categories_id_idx" ON "_lab_articles_v_rels" USING btree ("lab_categories_id");
  CREATE INDEX "lab_publications_updated_at_idx" ON "lab_publications" USING btree ("updated_at");
  CREATE INDEX "lab_publications_created_at_idx" ON "lab_publications" USING btree ("created_at");
  CREATE UNIQUE INDEX "lab_receipts_command_key_idx" ON "lab_receipts" USING btree ("command_key");
  CREATE INDEX "lab_receipts_updated_at_idx" ON "lab_receipts" USING btree ("updated_at");
  CREATE INDEX "lab_receipts_created_at_idx" ON "lab_receipts" USING btree ("created_at");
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
  CREATE INDEX "payload_locked_documents_rels_lab_categories_id_idx" ON "payload_locked_documents_rels" USING btree ("lab_categories_id");
  CREATE INDEX "payload_locked_documents_rels_lab_articles_id_idx" ON "payload_locked_documents_rels" USING btree ("lab_articles_id");
  CREATE INDEX "payload_locked_documents_rels_lab_publications_id_idx" ON "payload_locked_documents_rels" USING btree ("lab_publications_id");
  CREATE INDEX "payload_locked_documents_rels_lab_receipts_id_idx" ON "payload_locked_documents_rels" USING btree ("lab_receipts_id");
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

-- Force an actual PostgreSQL COMMIT rejection without corrupting the test database.
CREATE FUNCTION lab_receipt_commit_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'isolated experiment: deferred receipt constraint' USING ERRCODE = '23514';
END;
$$;
CREATE CONSTRAINT TRIGGER lab_receipt_commit_guard
AFTER INSERT ON lab_receipts DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW WHEN (NEW.fail_at_commit)
EXECUTE FUNCTION lab_receipt_commit_guard();

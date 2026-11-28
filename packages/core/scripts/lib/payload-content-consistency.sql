-- Additional domain state for the isolated 1.3 fixture. Payload owns article/version tables.
create table consistency_languages (
    code text primary key,
    enabled boolean not null default true,
    revision integer not null default 0
);
insert into consistency_languages(code) values ('en-US'), ('zh-CN');

create table consistency_media (
    id text primary key,
    visibility text not null check (visibility in ('public', 'private')),
    storage_key text not null unique,
    state text not null default 'pending' check (state in ('pending', 'ready', 'deleting', 'deleted')),
    failed_attempts integer not null default 0
);
create table consistency_media_refs (
    media_id text not null references consistency_media(id),
    version_id integer not null references _native_translations_v(id) on delete cascade,
    primary key (media_id, version_id)
);
create index consistency_media_refs_version_idx on consistency_media_refs(version_id);

create table consistency_article_access (
    article_id integer primary key references native_articles(id) on delete cascade,
    permitted boolean not null default true
);
create table consistency_direct_refs (
    source_version_id integer not null references _native_translations_v(id) on delete cascade,
    path text not null,
    target_article_id integer not null references native_articles(id),
    primary key (source_version_id, path)
);
create index consistency_direct_refs_target_idx on consistency_direct_refs(target_article_id);

-- Retain version identities after cleanup so a valid old preview returns 410.
create table consistency_previews (
    token uuid primary key,
    requested_locale text not null references consistency_languages(code),
    source_version_id integer not null,
    sources jsonb not null
);
create index consistency_previews_locale_idx on consistency_previews(requested_locale);

#!/bin/sh
set -eu

export MOSAIC_PLATFORM_PASSWORD="$(cat /run/mosaic-database/platform-password)"
export MOSAIC_CONTENT_PASSWORD="$(cat /run/mosaic-database/content-password)"
psql --no-psqlrc -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname postgres <<'SQL'
\getenv platform_pass MOSAIC_PLATFORM_PASSWORD
\getenv content_pass MOSAIC_CONTENT_PASSWORD
CREATE ROLE mosaic_platform LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE PASSWORD :'platform_pass';
CREATE ROLE mosaic_content LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE PASSWORD :'content_pass';
CREATE DATABASE mosaic_platform OWNER mosaic_platform;
CREATE DATABASE mosaic_content OWNER mosaic_content;
REVOKE CONNECT ON DATABASE mosaic_platform, mosaic_content FROM PUBLIC;
SQL
unset MOSAIC_PLATFORM_PASSWORD MOSAIC_CONTENT_PASSWORD

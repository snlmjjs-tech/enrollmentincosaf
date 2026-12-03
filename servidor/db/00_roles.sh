#!/bin/sh
# Se ejecuta UNA sola vez, al crear la base por primera vez. Crea los roles que usa el esquema (los mismos de Supabase)
# y el usuario «api» con el que se conecta el servidor: sin permisos propios; solo puede actuar como «anon».
set -e
: "${API_DB_PASSWORD:?Falta API_DB_PASSWORD}"
[ "${#API_DB_PASSWORD}" -ge 16 ] || { echo "API_DB_PASSWORD debe tener al menos 16 caracteres"; exit 1; }
psql -v ON_ERROR_STOP=1 -v clave="$API_DB_PASSWORD" --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<'SQL'
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
create schema if not exists extensions;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
grant usage on schema public, extensions to anon, authenticated, service_role;
create role api login password :'clave' nosuperuser nocreatedb nocreaterole noinherit;
grant anon to api;
SQL

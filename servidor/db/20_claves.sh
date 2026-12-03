#!/bin/sh
# Guarda (solo como hash) las claves del panel de encargados y del personal de mesón. Se leen de las variables de entorno
# CLAVE_ENCARGADOS y CLAVE_FUNCIONARIOS la primera vez; después se pueden quitar del archivo .env.
set -e
: "${CLAVE_ENCARGADOS:?Falta CLAVE_ENCARGADOS}"; : "${CLAVE_FUNCIONARIOS:?Falta CLAVE_FUNCIONARIOS}"
[ "${#CLAVE_ENCARGADOS}" -ge 12 ] && [ "${#CLAVE_FUNCIONARIOS}" -ge 12 ] || { echo "Las claves deben tener al menos 12 caracteres"; exit 1; }
[ "$CLAVE_ENCARGADOS" != "$CLAVE_FUNCIONARIOS" ] || { echo "Las dos claves deben ser distintas"; exit 1; }
psql -v ON_ERROR_STOP=1 -v enc="$CLAVE_ENCARGADOS" -v fun="$CLAVE_FUNCIONARIOS" --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<'SQL'
insert into public.config (id, clave_hash) values (true, extensions.crypt(:'enc', extensions.gen_salt('bf')))
  on conflict (id) do update set clave_hash = excluded.clave_hash;
update public.config set clave_interna_hash = extensions.crypt(:'fun', extensions.gen_salt('bf')) where id;
SQL

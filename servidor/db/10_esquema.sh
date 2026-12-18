#!/bin/sh
# Instala el esquema y las migraciones, en orden, desde la carpeta supabase/ del proyecto (montada en /supabase).
set -e
for f in schema.sql migraciones/002_matricula_multiple.sql migraciones/003_cifrado.sql migraciones/004_promedio_egreso_8vo.sql migraciones/005_sin_detalle_sensible.sql migraciones/006_especialidad.sql migraciones/007_nombre_social.sql migraciones/008_nombres_separados.sql migraciones/009_religion.sql migraciones/010_interruptor_bloqueo_login.sql migraciones/011_bloqueo_5_minutos.sql migraciones/012_nomina_estudiantes.sql migraciones/013_clave_para_eliminar.sql migraciones/014_control_folios.sql migraciones/015_matricular_en_folio_faltante.sql migraciones/016_reenviar_correo_enviado.sql; do
  echo "Aplicando $f"
  psql -v ON_ERROR_STOP=1 -q --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" -f "/supabase/$f"
done
# La limpieza automática (pre-matrículas vencidas, sesiones) la ejecuta el servidor cada 15 minutos con el usuario «api»
psql -v ON_ERROR_STOP=1 -q --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" -c "grant execute on function public.limpiar_vencidos_horas() to api"

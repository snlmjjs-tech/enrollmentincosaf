#!/bin/sh
# Respaldo de la base de datos (las matrículas ya están cifradas por la página). Ejecutar desde la carpeta servidor/.
# Guarda el archivo en un lugar protegido: contiene los datos y los hash de las claves. Sugerencia: diario, con cron.
set -e
umask 077
destino="${1:-.}/matricula_$(date +%Y-%m-%d_%H%M).sql.gz"
docker compose exec -T db pg_dump -U postgres matricula | gzip > "$destino"
echo "Respaldo guardado en $destino"

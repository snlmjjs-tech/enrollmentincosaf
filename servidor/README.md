# Servidor propio del sistema de matrícula (Node.js + Fastify + PostgreSQL + Docker)

Permite instalar el sistema completo en un servidor del colegio o del SLEP, sin Supabase. **La página no cambia**: sigue hablando
con las mismas funciones de PostgreSQL (`supabase/schema.sql` y migraciones). Este servidor solo las expone, con la misma interfaz
(`POST /rest/v1/rpc/<función>`) que usa la librería de la página. Toda la validación y la seguridad siguen en la base de datos.

```
Navegador ──HTTPS──▶ [proxy del SLEP] ──▶ web (nginx :8080) ──▶ api (Fastify :3000) ──▶ db (PostgreSQL 16)
                                           │ sirve la página     │ solo funciones públicas  │ sin puertos expuestos
                                           └ /rest/v1/ → api     └ usuario «api» sin permisos propios (solo actúa como «anon»)
```

## Qué contiene
| Contenedor | Qué hace |
|---|---|
| `db` | PostgreSQL 16. En el primer arranque instala los roles, el esquema y las migraciones 002 a 006, y guarda (como hash) las claves. |
| `api` | Fastify. Expone **solo** las funciones a las que el rol `anon` tiene permiso (las internas, que empiezan con `_`, jamás). Límite de tamaño (1 MB) y de uso por dirección. Ejecuta la limpieza automática cada 15 minutos. |
| `web` | nginx. Sirve la página (ya apuntando a su propio dominio y sin permitir Supabase en la política de seguridad) y entrega `/rest/v1/` a la API. |

Solo se publica el puerto del sitio (`PUERTO_WEB`, por defecto 8080). **La base de datos queda dentro de su contenedor y no se expone**: no publica ningún puerto y está en una red interna de Docker sin salida a internet, a la que solo acceden la API y el sitio. Los datos se guardan en el volumen persistente `incosaf_matricula_datos` (nombre fijo) (no se pierden al reiniciar o actualizar los contenedores; no ejecutar `docker compose down -v`, que lo borra).

**Dirección de la aplicación:** `https://incosaf.slepcolchagua.gob.cl` (el proxy HTTPS del SLEP, con el certificado de ese dominio, apunta al puerto del sitio).

## Instalación
1. Instalar Docker y Docker Compose en el servidor y clonar este repositorio.
2. `cd servidor && cp .env.example .env` y completar las 4 contraseñas (largas y al azar). Las claves de ingreso (`CLAVE_ENCARGADOS`, `CLAVE_FUNCIONARIOS`) solo se usan la primera vez; se guardan como hash. Después se pueden borrar del `.env`.
3. `docker compose up -d --build`
4. Comprobar: `curl http://localhost:8080/salud` → `{"estado":"ok"}` y abrir `http://localhost:8080/`.
5. Poner delante el proxy HTTPS del colegio/SLEP (certificado de `incosaf.slepcolchagua.gob.cl`) apuntando al puerto del sitio. El proxy debe agregar `X-Forwarded-For` (así se registra la dirección real para el límite de intentos).
6. Activar la llave de cifrado: `js/llave-publica.js` (ver `docs/cifrado/`). La llave privada **nunca** va en el servidor.

## Operación
- **Respaldo:** `./respaldo.sh /ruta/segura` (las matrículas ya están cifradas; el archivo igualmente debe guardarse protegido). Programarlo a diario (cron).
- **Actualizar la página o la API:** `git pull && docker compose up -d --build`.
- **Nueva migración SQL:** `docker compose exec -T db psql -U postgres -d matricula < ../supabase/migraciones/NNN_nombre.sql` **antes** de publicar la versión de la página que la necesite. (Los scripts de `db/` solo corren al crear la base por primera vez.)
- **Cambiar las claves de ingreso:** ver las plantillas SQL en `docs/` y ejecutarlas con `docker compose exec`.
- **Variables de la API (opcionales):** `ALLOWED_ORIGINS` (solo si la página se sirve desde otro dominio), `RATE_LIMIT_PER_MIN` (300), `DB_POOL_MAX` (10), `TRUST_PROXY` (true detrás de nginx).

## Seguridad (resumen)
- La API se conecta a la base con un usuario **sin permisos propios**: solo puede cambiarse al rol `anon`, que no puede leer ninguna tabla (solo ejecutar las funciones públicas).
- La dirección del cliente se arma en el servidor (nginx reemplaza `X-Forwarded-For`; la API toma el último valor); un cliente no puede falsificarla para saltarse los bloqueos por intentos.
- Contenedores sin privilegios: sistema de archivos de solo lectura, sin capacidades extra (`cap_drop: ALL`), `no-new-privileges`.
- Los errores internos no se muestran al usuario; los mensajes de validación de las funciones sí (son los que escribe el esquema para el apoderado).

## Pruebas
`tests/seguridad/prueba-servidor.js` (42 comprobaciones, incluida la librería real de la página) corre contra un PostgreSQL local con datos ficticios.
Los scripts de `db/` y el usuario de mínimos permisos también se probaron contra un PostgreSQL limpio.
**No se pudo probar en este entorno:** la construcción de las imágenes con Docker y la configuración de nginx (no había Docker en ejecución ni nginx instalado). Esas dos cosas hay que verificarlas en el servidor del SLEP: `docker compose up -d --build`, luego `curl /salud` y una matrícula de prueba.

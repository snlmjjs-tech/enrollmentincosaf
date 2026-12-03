'use strict';
const { Pool } = require('pg');
const { construir } = require('./app');

const url = process.env.DATABASE_URL;
if (!url) { console.error('Falta DATABASE_URL (por ejemplo postgres://api:CLAVE@db:5432/matricula)'); process.exit(1); }
const pool = new Pool({ connectionString: url, max: Number(process.env.DB_POOL_MAX || 10), connectionTimeoutMillis: 5000, idleTimeoutMillis: 30000 });
pool.on('error', e => console.error('Error en la conexión con la base:', e.message));
const app = construir({
  pool,
  origenesPermitidos: (process.env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean),
  confiarProxy: process.env.TRUST_PROXY === 'true',
  limitePorMinuto: Number(process.env.RATE_LIMIT_PER_MIN || 300),
  registro: true,
});
// Limpieza automática cada 15 minutos: pre-matrículas vencidas, sesiones e intentos antiguos (no toca matrículas)
const limpieza = setInterval(() => pool.query('select public.limpiar_vencidos_horas()').catch(e => console.error('Limpieza:', e.message)), 15 * 60 * 1000);
limpieza.unref();
const cerrar = async () => { await app.close(); await pool.end(); process.exit(0); };
process.on('SIGTERM', cerrar); process.on('SIGINT', cerrar);
app.listen({ port: Number(process.env.PORT || 3000), host: '0.0.0.0' }).catch(e => { console.error(e); process.exit(1); });

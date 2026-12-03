// API del sistema de matrícula. Misma interfaz que la de Supabase para las funciones (POST /rest/v1/rpc/<función>),
// de modo que la página funciona sin cambios. Toda la validación y la seguridad siguen estando en las funciones de
// PostgreSQL (supabase/schema.sql y migraciones); este servidor solo las expone, de forma controlada.
'use strict';
const Fastify = require('fastify');
const { crearEjecutor } = require('./rpc');

const NOMBRE_VALIDO = /^[a-z][a-z0-9_]{0,62}$/;

function direccionCliente(req, confiarProxy) {
  if (confiarProxy) {
    // El proxy de confianza (nginx) agrega la dirección real al final; lo que el cliente haya escrito antes se ignora
    const xff = String(req.headers['x-forwarded-for'] || '').split(',').map(s => s.trim()).filter(Boolean);
    if (xff.length) return xff[xff.length - 1].slice(0, 64);
  }
  return String(req.socket.remoteAddress || 'desconocida').slice(0, 64);
}

function construir({ pool, origenesPermitidos = [], confiarProxy = false, limitePorMinuto = 300, registro = false } = {}) {
  const app = Fastify({ logger: registro, bodyLimit: 1024 * 1024, trustProxy: false });
  const { ejecutar, expuestas } = crearEjecutor(pool);
  const visitas = new Map();                       // límite simple por dirección y minuto (el límite fino está en la base)
  const reinicio = setInterval(() => visitas.clear(), 60_000); reinicio.unref();
  app.addHook('onClose', async () => clearInterval(reinicio));

  app.addHook('onRequest', async (req, reply) => {
    reply.header('X-Content-Type-Options', 'nosniff').header('Cache-Control', 'no-store').header('Referrer-Policy', 'no-referrer');
    const origen = req.headers.origin;
    if (origen && origenesPermitidos.includes(origen)) {
      reply.header('Access-Control-Allow-Origin', origen).header('Vary', 'Origin')
        .header('Access-Control-Allow-Headers', 'authorization, apikey, content-type, x-client-info, prefer, accept-profile, content-profile')
        .header('Access-Control-Allow-Methods', 'POST, OPTIONS').header('Access-Control-Max-Age', '600');
    }
    if (req.method === 'OPTIONS') return reply.code(204).send();
    const ip = direccionCliente(req, confiarProxy);
    const n = (visitas.get(ip) || 0) + 1; visitas.set(ip, n);
    if (n > limitePorMinuto) return reply.code(429).send({ code: 'rate_limit', message: 'demasiadas_solicitudes: espera un momento e inténtalo de nuevo' });
  });

  app.get('/salud', async (req, reply) => {
    try { await pool.query('select 1'); return { estado: 'ok' }; }
    catch (e) { return reply.code(503).send({ estado: 'sin_base_de_datos' }); }
  });

  app.post('/rest/v1/rpc/:fn', async (req, reply) => {
    const nombre = req.params.fn;
    if (!NOMBRE_VALIDO.test(nombre)) return reply.code(404).send({ code: 'PGRST202', message: 'función no encontrada' });
    const args = req.body === undefined || req.body === null ? {} : req.body;
    if (typeof args !== 'object' || Array.isArray(args)) return reply.code(400).send({ code: 'PGRST102', message: 'el cuerpo debe ser un objeto JSON' });
    try {
      const r = await ejecutar(nombre, args, direccionCliente(req, confiarProxy));
      return reply.code(200).header('Content-Type', 'application/json; charset=utf-8').send(JSON.stringify(r === undefined ? null : r));
    } catch (e) {
      if (e.http) return reply.code(e.http).send({ code: e.codigo, message: e.message });
      // Errores lanzados a propósito por las funciones (raise exception): se entregan tal cual, como hace PostgREST
      if (e.code === 'P0001') return reply.code(400).send({ code: 'P0001', message: e.message, details: null, hint: null });
      // Sesión o clave inválida (errcode 28000 en las funciones): el mensaje «clave_incorrecta» llega a la página tal cual
      if (e.code && /^28/.test(e.code)) return reply.code(403).send({ code: e.code, message: e.message, details: null, hint: null });
      if (e.code === '42501') return reply.code(403).send({ code: '42501', message: 'permiso denegado' });
      if (e.code && /^22|^23/.test(e.code)) return reply.code(400).send({ code: e.code, message: 'dato_invalido: los datos enviados no son válidos' });
      req.log.error({ codigo: e.code }, 'error al ejecutar la función');
      return reply.code(500).send({ code: 'error_interno', message: 'error interno del servidor' });
    }
  });

  app.setErrorHandler((err, req, reply) => {
    if (err.statusCode === 413) return reply.code(413).send({ code: 'PGRST', message: 'solicitud demasiado grande' });
    if (err.statusCode && err.statusCode < 500) return reply.code(400).send({ code: 'PGRST102', message: 'solicitud inválida' });
    req.log.error({ err: err.message }, 'error');
    return reply.code(500).send({ code: 'error_interno', message: 'error interno del servidor' });
  });
  app.setNotFoundHandler((req, reply) => reply.code(404).send({ code: 'no_encontrado', message: 'no encontrado' }));

  app.expuestas = expuestas;
  return app;
}
module.exports = { construir, direccionCliente };

// Prueba del servidor propio (servidor/: Node.js + Fastify) contra un Postgres LOCAL con datos ficticios.
// Comprueba que expone SOLO las funciones públicas, que reproduce la interfaz de Supabase que usa la página, que los errores
// llegan con el mensaje correcto, que la dirección del cliente no se puede falsificar y que hay límites de tamaño y de uso.
// Además usa la librería REAL de la página (vendor/supabase-js) contra el servidor.
// Uso: PGPORT=5499 node tests/seguridad/prueba-servidor.js   (con la base preparada por prepara-postgres.sh)
const { execFileSync } = require('child_process');
const path = require('path');
const { Pool } = require('pg');
const { exigirBaseLocal } = require('./guardia-entorno');
const { construir } = require('../../servidor/src/app');

const RAIZ = path.resolve(__dirname, '../..');
const PUERTO = process.env.PGPORT || '5499';
exigirBaseLocal('127.0.0.1', PUERTO);
const psql = archivo => execFileSync('psql', ['-h', '127.0.0.1', '-p', PUERTO, '-U', 'postgres', '-q', '-v', 'ON_ERROR_STOP=1', '-f', archivo], { stdio: ['ignore', 'pipe', 'pipe'] }).toString();
const poolAdmin = new Pool({ host: '127.0.0.1', port: +PUERTO, user: 'postgres', database: 'postgres' });

let pasadas = 0, falladas = 0;
const ok = (n, c, d) => { if (c) { pasadas++; console.log(`  ✔ ${n}`); } else { falladas++; console.log(`  ✘ ${n}${d ? '  → ' + d : ''}`); } };
const seccion = t => console.log(`\n${t}`);
const rut = n => { let s = 0, m = 2; for (const d of String(n).split('').reverse()) { s += d * m; m = m === 7 ? 2 : m + 1; } const r = 11 - s % 11; return n + '-' + (r === 11 ? '0' : r === 10 ? 'K' : r); };
const ficha = n => ({ tipo: 'nuevo',
  estudiante: { nombre: `Estudiante TEST ${n}`, rut: rut(33000000 + n), fnac: '2010-03-15', direccion: 'Calle Ficticia 1', comuna: 'Comuna TEST', nacionalidad: 'Chilena', celular: '+56 9 0000 0000', correo: '',
    procedencia: 'Colegio TEST', cursoMatricula: '3° Medio', especialidad: 'Contabilidad', repitencia: 'no', repCurso: '', repAnio: '', pie: 'no', pieDiagnostico: '', pieDocumentacion: '', salud: 'no', saludDetalle: '', observaciones: '' },
  apoderado: { nombre: 'Apoderado TEST', rut: rut(20000000), edad: '40', direccion: 'Calle Ficticia 1', comuna: 'Comuna TEST', nacionalidad: 'Chilena', celular: '+56 9 0000 0001', correo: 'apoderado.test@example.invalid',
    parentesco: 'Madre', viveConEstudiante: 'si', nivelEducacional: 'Titulado de una Universidad', situacionLaboral: 'Trabaja jornada completa (todo el día)', lugarTrabajo: 'Fuera del hogar' }, suplente: null });

(async () => {
  seccion('0) Se instala el esquema completo (como en el contenedor de la base de datos)');
  const mig = n => path.join(RAIZ, 'supabase', n);
  for (const f of ['schema.sql', 'migraciones/002_matricula_multiple.sql', 'migraciones/003_cifrado.sql', 'migraciones/004_promedio_egreso_8vo.sql', 'migraciones/005_sin_detalle_sensible.sql', 'migraciones/006_especialidad.sql', 'migraciones/007_nombre_social.sql', 'migraciones/008_nombres_separados.sql', 'migraciones/009_religion.sql', 'migraciones/010_interruptor_bloqueo_login.sql', 'migraciones/011_bloqueo_5_minutos.sql', 'migraciones/012_nomina_estudiantes.sql', 'migraciones/013_clave_para_eliminar.sql', 'migraciones/014_control_folios.sql', 'migraciones/015_matricular_en_folio_faltante.sql', 'migraciones/016_reenviar_correo_enviado.sql']) psql(mig(f));
  await poolAdmin.query(`update public.config set modo_transicion = false, exigir_cifrado = false`);
  await poolAdmin.query(`update public.config set clave_interna_hash = extensions.crypt('clave-funcionarios-ficticia', extensions.gen_salt('bf')), clave_hash = extensions.crypt('clave-encargados-ficticia', extensions.gen_salt('bf')) where id`);
  await poolAdmin.query('delete from public.intentos; delete from public.sesiones');
  ok('esquema y migraciones 002 a 006 instalados', true);

  const app = construir({ pool: poolAdmin });
  const post = (fn, cuerpo, extra = {}) => app.inject({ method: 'POST', url: `/rest/v1/rpc/${fn}`, payload: cuerpo, headers: { 'content-type': 'application/json', apikey: 'x', ...(extra.headers || {}) }, remoteAddress: extra.ip || '203.0.113.50' });
  const json = r => { try { return JSON.parse(r.body); } catch (e) { return null; } };

  seccion('1) Solo se exponen las funciones públicas');
  const expuestas = await app.expuestas();
  ok('se exponen las funciones que usa la página (crear_prematricula, iniciar_sesion, listar_matriculas…)', ['crear_prematricula', 'iniciar_sesion', 'cargar_prematricula', 'listar_matriculas', 'guardar_solicitud'].every(f => expuestas.includes(f)), expuestas.join(','));
  ok('ninguna función interna (que empieza con «_») queda expuesta', expuestas.every(f => !f.startsWith('_')));
  let r = await post('_validar_ficha', {});
  ok('una función interna responde 404 y no se ejecuta', r.statusCode === 404);
  r = await post('limpiar_vencidos_horas', {});
  ok('una función sin permiso para el público (limpieza) responde 404', r.statusCode === 404);
  r = await post('no_existe', {});
  ok('una función inexistente responde 404', r.statusCode === 404);
  for (const mala of ['Crear_Prematricula', '../etc', 'a;drop table x', 'crear_prematricula%27', ''.padEnd(80, 'a')]) { r = await post(mala, {}); ok(`un nombre raro («${mala.slice(0, 20)}») se rechaza (404)`, r.statusCode === 404); }
  r = await post('crear_prematricula', { p_otro: 1 });
  ok('parámetros que no corresponden a la función responden 404', r.statusCode === 404);
  r = await app.inject({ method: 'GET', url: '/rest/v1/matriculas' });
  ok('no hay acceso directo a las tablas (GET /rest/v1/matriculas → 404)', r.statusCode === 404);
  r = await app.inject({ method: 'GET', url: '/rest/v1/rpc/crear_prematricula' });
  ok('una función no se puede llamar con GET', r.statusCode === 404);

  seccion('2) Interfaz de Supabase: la página funciona sin cambios');
  r = await post('crear_prematricula', { p_datos: ficha(1) });
  const codigo = json(r);
  ok('crear_prematricula devuelve el código (texto JSON)', r.statusCode === 200 && typeof codigo === 'string' && /^[A-Z0-9]{4,8}$/.test(codigo), r.body);
  r = await post('iniciar_sesion', { p_clave: 'clave-funcionarios-ficticia', p_rol: 'interna' }, { ip: '198.51.100.20' });
  const sesion = json(r);
  ok('iniciar_sesion entrega un token de sesión', r.statusCode === 200 && sesion && typeof sesion.token === 'string' && sesion.token.length === 64);
  r = await post('cargar_prematricula', { p_clave: sesion.token, p_codigo: codigo }, { ip: '198.51.100.20' });
  const cargada = json(r);
  ok('cargar_prematricula con el token devuelve la pre-matrícula (con especialidad)', r.statusCode === 200 && cargada && cargada.estudiante && cargada.estudiante.especialidad === 'Contabilidad', r.body.slice(0, 200));
  r = await post('cargar_prematricula', { p_clave: 'token-falso', p_codigo: codigo }, { ip: '198.51.100.20' });
  ok('con un token falso el servidor rechaza con el mismo error que Supabase (clave_incorrecta)', r.statusCode === 403 && /clave_incorrecta/.test(json(r).message), r.body);
  const mala = ficha(2); mala.estudiante.rut = '11111111-2';
  r = await post('crear_prematricula', { p_datos: mala });
  ok('una ficha inválida responde 400 con el mensaje de la función (dato_invalido: …)', r.statusCode === 400 && /dato_invalido/.test(json(r).message) && json(r).code === 'P0001', r.body);
  const sid = require('crypto').randomUUID();
  r = await post('reservar_folios', { p_clave: sesion.token, p_solicitud: sid, p_cantidad: 1 }, { ip: '198.51.100.20' });
  const folio = json(r);
  ok('reservar_folios devuelve los folios', r.statusCode === 200 && folio && folio.folios && folio.folios.length === 1, r.body);
  const fichaF = { ...ficha(3), folio: String(folio.folios[0]), fechaRegistro: '03-12-2026, 10:00:00' };
  r = await post('guardar_solicitud', { p_clave: sesion.token, p_solicitud: sid, p_fichas: [fichaF] }, { ip: '198.51.100.20' });
  ok('guardar_solicitud guarda la matrícula (una función sin valor de retorno responde 200)', r.statusCode === 200, r.body);
  const guardada = (await poolAdmin.query(`select datos->'estudiante'->>'especialidad' e from public.matriculas where folio = $1`, [folio.folios[0]])).rows;
  ok('la matrícula quedó en la base con su especialidad', guardada.length === 1 && guardada[0].e === 'Contabilidad');
  r = await post('iniciar_sesion', { p_clave: 'clave-encargados-ficticia', p_rol: 'admin' }, { ip: '198.51.100.20' });
  const admin = json(r);
  r = await post('listar_matriculas', { p_clave: admin.token }, { ip: '198.51.100.20' });
  const lista = json(r);
  ok('listar_matriculas (una función que devuelve una lista) responde con un arreglo JSON', r.statusCode === 200 && Array.isArray(lista) && lista.length >= 1, r.body.slice(0, 150));

  seccion('3) Dirección del cliente: no se puede falsificar para saltarse los límites de intentos');
  await poolAdmin.query('delete from public.intentos');
  let bloqueado = false;
  for (let i = 0; i < 40 && !bloqueado; i++) {
    r = await post('iniciar_sesion', { p_clave: 'clave-mala-' + i, p_rol: 'interna' }, { ip: '192.0.2.77', headers: { 'x-forwarded-for': `10.9.8.${i}`, 'cf-connecting-ip': `10.7.7.${i}` } });
    if (json(r) && json(r).motivo === 'bloqueado') bloqueado = true;
  }
  ok('sin proxy de confianza, cambiar X-Forwarded-For o cf-connecting-ip NO evita el bloqueo por intentos', bloqueado);
  const appProxy = construir({ pool: poolAdmin, confiarProxy: true });
  await poolAdmin.query('delete from public.intentos');
  let bloq2 = false;
  for (let i = 0; i < 40 && !bloq2; i++) {
    r = await appProxy.inject({ method: 'POST', url: '/rest/v1/rpc/iniciar_sesion', payload: { p_clave: 'clave-mala-' + i, p_rol: 'interna' }, headers: { 'x-forwarded-for': `10.9.8.${i}, 198.51.100.99`, 'content-type': 'application/json' }, remoteAddress: '172.18.0.5' });
    if (json(r) && json(r).motivo === 'bloqueado') bloq2 = true;
  }
  ok('con el proxy de confianza se usa la dirección que él agrega al final; lo que escribió el cliente antes se ignora', bloq2);
  const filaIp = (await poolAdmin.query(`select ip from public.intentos order by 1 limit 1`)).rows;
  ok('la dirección registrada es la real (198.51.100.99), no la escrita por el cliente', filaIp.length === 1 && String(filaIp[0].ip) === '198.51.100.99', JSON.stringify(filaIp));
  await appProxy.close();

  seccion('4) Límites y cuerpo de la solicitud');
  r = await app.inject({ method: 'POST', url: '/rest/v1/rpc/crear_prematricula', payload: '{"p_datos": ', headers: { 'content-type': 'application/json' } });
  ok('un JSON dañado responde 400', r.statusCode === 400, r.body);
  r = await app.inject({ method: 'POST', url: '/rest/v1/rpc/crear_prematricula', payload: JSON.stringify({ p_datos: { x: 'a'.repeat(1100 * 1024) } }), headers: { 'content-type': 'application/json' } });
  ok('un cuerpo de más de 1 MB responde 413', r.statusCode === 413, String(r.statusCode));
  r = await app.inject({ method: 'POST', url: '/rest/v1/rpc/crear_prematricula', payload: '[1,2]', headers: { 'content-type': 'application/json' } });
  ok('un cuerpo que no es un objeto responde 400', r.statusCode === 400);
  r = await post('crear_prematricula', { p_datos: { ...ficha(9), estudiante: { ...ficha(9).estudiante, hack: 1 } } });
  ok('un campo no permitido en la ficha lo rechaza la función (campo no permitido)', r.statusCode === 400 && /campo no permitido/.test(json(r).message));
  const appLimite = construir({ pool: poolAdmin, limitePorMinuto: 5 });
  let c429 = 0; for (let i = 0; i < 9; i++) { const x = await appLimite.inject({ method: 'POST', url: '/rest/v1/rpc/cargar_prematricula', payload: { p_clave: 'x', p_codigo: '1' }, headers: { 'content-type': 'application/json' }, remoteAddress: '203.0.113.99' }); if (x.statusCode === 429) c429++; }
  ok('el límite de solicitudes por minuto responde 429 al pasarse', c429 === 4, String(c429));
  await appLimite.close();

  seccion('5) Cabeceras y CORS');
  r = await post('cargar_prematricula', { p_clave: 'x', p_codigo: '1' });
  ok('las respuestas llevan nosniff y no-store', r.headers['x-content-type-options'] === 'nosniff' && /no-store/.test(r.headers['cache-control']));
  ok('por defecto no se permite ningún otro sitio (sin Access-Control-Allow-Origin)', !r.headers['access-control-allow-origin']);
  const appCors = construir({ pool: poolAdmin, origenesPermitidos: ['https://matriculas.ejemplo.invalid'] });
  r = await appCors.inject({ method: 'OPTIONS', url: '/rest/v1/rpc/crear_prematricula', headers: { origin: 'https://matriculas.ejemplo.invalid', 'access-control-request-method': 'POST' } });
  ok('un origen permitido recibe la respuesta previa (204) con su propio origen', r.statusCode === 204 && r.headers['access-control-allow-origin'] === 'https://matriculas.ejemplo.invalid');
  r = await appCors.inject({ method: 'OPTIONS', url: '/rest/v1/rpc/crear_prematricula', headers: { origin: 'https://malo.invalid', 'access-control-request-method': 'POST' } });
  ok('un origen no permitido no recibe permiso', !r.headers['access-control-allow-origin']);
  await appCors.close();
  r = await app.inject({ method: 'GET', url: '/salud' });
  ok('/salud responde ok cuando la base está disponible', r.statusCode === 200 && json(r).estado === 'ok');

  seccion('6) La librería REAL de la página (supabase-js) funciona contra el servidor');
  await app.listen({ port: 0, host: '127.0.0.1' });
  const puerto = app.server.address().port;
  const vm = require('vm');   // la librería de la página es una versión para navegador: se carga en un entorno que lo imita
  const entorno = { console, URL, URLSearchParams, Headers, Request, Response, AbortController, setTimeout, clearTimeout, TextEncoder, TextDecoder, atob, btoa, crypto: globalThis.crypto, fetch: globalThis.fetch, WebSocket: globalThis.WebSocket };
  entorno.window = entorno; entorno.self = entorno; entorno.globalThis = entorno; vm.createContext(entorno);
  vm.runInContext(require('fs').readFileSync(path.join(RAIZ, 'vendor/supabase-js-2.118.0.min.js'), 'utf8'), entorno);
  const supabase = entorno.supabase;
  const cli = supabase.createClient(`http://127.0.0.1:${puerto}`, 'clave-publica-ficticia', { auth: { persistSession: false, autoRefreshToken: false } });
  let res = await cli.rpc('crear_prematricula', { p_datos: ficha(20) });
  ok('sb.rpc(crear_prematricula) devuelve el código sin error', !res.error && /^[A-Z0-9]{4,8}$/.test(res.data), JSON.stringify(res.error));
  res = await cli.rpc('crear_prematricula', { p_datos: mala });
  ok('sb.rpc con una ficha inválida entrega error.message con «dato_invalido» (lo que la página muestra al usuario)', res.error && /dato_invalido/.test(res.error.message), JSON.stringify(res.error));
  res = await cli.rpc('iniciar_sesion', { p_clave: 'otra-mala', p_rol: 'admin' });
  ok('sb.rpc(iniciar_sesion) con una clave incorrecta entrega ok:false (sin error), como en Supabase', !res.error && res.data && res.data.ok === false && res.data.motivo === 'clave', JSON.stringify(res));
  res = await cli.rpc('listar_matriculas', { p_clave: 'token-falso' });
  ok('sb.rpc con un token falso entrega error.message con «clave_incorrecta» (la página pide volver a ingresar)', res.error && /clave_incorrecta/.test(res.error.message), JSON.stringify(res.error));
  res = await cli.rpc('iniciar_sesion', { p_clave: 'clave-encargados-ficticia', p_rol: 'admin' });
  ok('sb.rpc con la clave correcta entrega data.token', !res.error && res.data && typeof res.data.token === 'string', JSON.stringify(res.error));
  res = await cli.rpc('listar_matriculas', { p_clave: res.data.token });
  ok('sb.rpc(listar_matriculas) entrega un arreglo', !res.error && Array.isArray(res.data), JSON.stringify(res.error));

  await app.close(); await poolAdmin.end();
  console.log(`\nResultado: ${pasadas} comprobaciones correctas, ${falladas} fallidas`);
  process.exit(falladas ? 1 : 0);
})().catch(e => { console.log('✘ Error inesperado: ' + (e && e.stack || e)); process.exit(1); });

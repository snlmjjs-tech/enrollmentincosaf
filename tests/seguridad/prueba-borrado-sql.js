// Prueba de la migración 013 (clave de borrado para eliminar matrículas) contra un Postgres LOCAL con datos ficticios.
// Las claves de este archivo son ficticias; la clave real de borrado nunca se escribe en el repositorio.
// Uso: PGPORT=5499 node tests/seguridad/prueba-borrado-sql.js   (con la base preparada por prepara-postgres.sh)
const { execFileSync } = require('child_process');
const fs = require('fs'), path = require('path');
const { crearRpc } = require('./rpc-local');
const { exigirBaseLocal } = require('./guardia-entorno');

const RAIZ = path.resolve(__dirname, '../..');
const PUERTO = process.env.PGPORT || '5499';
exigirBaseLocal('127.0.0.1', PUERTO);
const db = crearRpc({ host: '127.0.0.1', port: +PUERTO, user: 'postgres', database: 'postgres' });
const psql = archivo => execFileSync('psql', ['-h', '127.0.0.1', '-p', PUERTO, '-U', 'postgres', '-q', '-v', 'ON_ERROR_STOP=1', '-f', archivo], { stdio: ['ignore', 'pipe', 'pipe'] }).toString();
let pasadas = 0, falladas = 0;
const ok = (n, c, d) => { if (c) { pasadas++; console.log(`  ✔ ${n}`); } else { falladas++; console.log(`  ✘ ${n}${d ? '  → ' + d : ''}`); } };
const cuenta = async () => (await db.admin('select count(*)::int n from public.matriculas')).rows[0].n;
const agregar = n => db.admin(`insert into public.matriculas (folio, fecha_registro, tipo, datos) values (${n}, 'hoy', 'nuevo', '{"estudiante":{"nombre":"Estudiante TEST ${n}"}}')`);
const BUENA = 'clave-borrar-ficticia';

(async () => {
  console.log('\n0) Base con el esquema y las migraciones 002 a 013');
  const mig = path.join(RAIZ, 'supabase/migraciones');
  for (const f of [path.join(RAIZ, 'supabase/schema.sql'), ...fs.readdirSync(mig).filter(x => /^\d{3}_.*\.sql$/.test(x)).sort().map(x => path.join(mig, x))]) {
    try { psql(f); } catch (e) { ok(`${path.basename(f)} se aplica`, false, e.stderr.toString().slice(0, 300)); process.exit(1); }
  }
  ok('esquema y migraciones aplicados (también 013)', true);
  try { psql(path.join(mig, '013_clave_para_eliminar.sql')); ok('la migración 013 se puede repetir', true); } catch (e) { ok('013 idempotente', false, e.stderr.toString().slice(0, 300)); }
  await db.admin("update public.config set clave_hash = extensions.crypt('clave-encargados-ficticia', extensions.gen_salt('bf')), clave_interna_hash = extensions.crypt('clave-funcionarios-ficticia', extensions.gen_salt('bf')), modo_transicion = false where id");
  await db.admin('delete from public.intentos');
  const IP = { ip: '203.0.113.70' };
  const admin = (await db.rpc('iniciar_sesion', { p_clave: 'clave-encargados-ficticia', p_rol: 'admin' }, IP)).token;
  const interna = (await db.rpc('iniciar_sesion', { p_clave: 'clave-funcionarios-ficticia', p_rol: 'interna' }, IP)).token;
  await db.admin('delete from public.matriculas'); for (const n of [1, 2, 3, 4]) await agregar(n);
  const id = async n => (await db.admin(`select id from public.matriculas where folio = ${n}`)).rows[0].id;

  console.log('\n1) Sin clave de borrado definida, no se puede eliminar');
  ok('antes de definirla, eliminar devuelve false y no borra', (await db.rpc('eliminar_matricula', { p_clave: admin, p_id: await id(1), p_clave_borrar: BUENA }, IP)) === false && (await cuenta()) === 4);
  await db.admin(`update public.config set clave_borrar_hash = extensions.crypt('${BUENA}', extensions.gen_salt('bf')) where id`);

  console.log('\n2) Con la clave de borrado definida');
  ok('sin clave: false y no borra', (await db.rpc('eliminar_matricula', { p_clave: admin, p_id: await id(1), p_clave_borrar: null }, IP)) === false && (await cuenta()) === 4);
  ok('clave incorrecta: false y no borra', (await db.rpc('eliminar_matricula', { p_clave: admin, p_id: await id(1), p_clave_borrar: 'otra' }, IP)) === false && (await cuenta()) === 4);
  ok('los intentos fallidos quedan en la auditoría', Number((await db.admin("select count(*) n from public.auditoria where accion = 'eliminar_matricula_clave_incorrecta'")).rows[0].n) === 3);
  ok('clave correcta: true y borra solo esa matrícula', (await db.rpc('eliminar_matricula', { p_clave: admin, p_id: await id(1), p_clave_borrar: BUENA }, IP)) === true && (await cuenta()) === 3);
  ok('la eliminación correcta queda en la auditoría con el folio', (await db.admin("select detalle->>'folio' f from public.auditoria where accion = 'eliminar_matricula' order by id desc limit 1")).rows[0].f === '1');

  console.log('\n3) Quién puede usarla');
  let msg = ''; try { await db.rpc('eliminar_matricula', { p_clave: interna, p_id: await id(2), p_clave_borrar: BUENA }, IP); } catch (e) { msg = e.message; }
  ok('el personal de mesón (sin sesión de encargados) NO puede eliminar aunque sepa la clave', msg !== '' && (await cuenta()) === 3, msg);
  msg = ''; try { await db.rpc('eliminar_matricula', { p_clave: 'token-falso', p_id: await id(2), p_clave_borrar: BUENA }, IP); } catch (e) { msg = e.message; }
  ok('sin sesión válida NO se puede eliminar', msg !== '' && (await cuenta()) === 3, msg);
  ok('el hash de la clave no es legible desde el navegador', await db.comoAnon('select clave_borrar_hash from public.config').then(() => false, () => true));

  console.log('\n4) Bloqueo por intentos');
  const IP2 = { ip: '203.0.113.71' }; const adm2 = (await db.rpc('iniciar_sesion', { p_clave: 'clave-encargados-ficticia', p_rol: 'admin' }, IP2)).token;
  for (let i = 0; i < 5; i++) await db.rpc('eliminar_matricula', { p_clave: adm2, p_id: await id(2), p_clave_borrar: 'mala' + i }, IP2);
  msg = ''; try { await db.rpc('eliminar_matricula', { p_clave: adm2, p_id: await id(2), p_clave_borrar: BUENA }, IP2); } catch (e) { msg = e.message; }
  ok('tras 5 claves incorrectas queda bloqueado 5 minutos (aunque la sexta sea correcta)', /demasiados_intentos/.test(msg) && (await cuenta()) === 3, msg);

  console.log('\n5) Control de folios (migración 014)');
  await db.admin("select setval('public.folio_2027_seq', 6)");
  await db.admin("insert into public.solicitudes (id, cantidad, folios, estado) values ('11111111-1111-1111-1111-111111111111', 1, array[5], 'reservada')");
  const cf = await db.rpc('control_folios', { p_clave: admin, p_desde: 1 }, IP);
  const por = n => (cf.huecos.find(h => h.folio === n) || {}).estado;
  ok('el último folio entregado es 6', cf.ultimo === 6, JSON.stringify(cf));
  ok('el folio 1 figura «eliminado» (se guardó y se borró)', por(1) === 'eliminado');
  ok('el folio 5 figura «reservado» (nunca se guardó)', por(5) === 'reservado');
  ok('el folio 6 figura «sin_registro»', por(6) === 'sin_registro');
  ok('los folios con matrícula guardada (2, 3 y 4) no aparecen', ![2, 3, 4].some(n => por(n)));
  ok('con p_desde = 2 no aparece el folio 1', !(await db.rpc('control_folios', { p_clave: admin, p_desde: 2 }, IP)).huecos.some(h => h.folio === 1));
  msg = ''; try { await db.rpc('control_folios', { p_clave: interna, p_desde: 1 }, IP); } catch (e) { msg = e.message; }
  ok('el personal de mesón no puede ver el control de folios', msg !== '', msg);

  console.log('\n6) Matricular en un folio faltante (migración 015)');
  const SOL = '22222222-2222-2222-2222-222222222222', SOL2 = '33333333-3333-3333-3333-333333333333';
  const seq0 = (await db.admin('select last_value::int v from public.folio_2027_seq')).rows[0].v;
  const r1 = await db.rpc('reservar_folio_faltante', { p_clave: admin, p_solicitud: SOL, p_folio: 6 }, IP);
  ok('reserva exactamente el folio faltante (6)', JSON.stringify(r1.folios) === '[6]' && r1.repetida === false, JSON.stringify(r1));
  const r1b = await db.rpc('reservar_folio_faltante', { p_clave: admin, p_solicitud: SOL, p_folio: 6 }, IP);
  ok('repetir la misma solicitud devuelve el mismo folio (idempotente)', JSON.stringify(r1b.folios) === '[6]' && r1b.repetida === true);
  ok('no consume números de la secuencia (no crea huecos nuevos)', (await db.admin('select last_value::int v from public.folio_2027_seq')).rows[0].v === seq0);
  msg = ''; try { await db.rpc('reservar_folio_faltante', { p_clave: admin, p_solicitud: SOL, p_folio: 5 }, IP); } catch (e) { msg = e.message; }
  ok('una solicitud ya reservada no se puede cambiar a otro folio', /solicitud_invalida/.test(msg), msg);
  msg = ''; try { await db.rpc('reservar_folio_faltante', { p_clave: admin, p_solicitud: SOL2, p_folio: 2 }, IP); } catch (e) { msg = e.message; }
  ok('un folio que ya tiene matrícula guardada se rechaza (folio_en_uso)', /folio_en_uso/.test(msg), msg);
  msg = ''; try { await db.rpc('reservar_folio_faltante', { p_clave: admin, p_solicitud: SOL2, p_folio: 99 }, IP); } catch (e) { msg = e.message; }
  ok('un folio todavía no entregado se rechaza', /folio_invalido/.test(msg), msg);
  msg = ''; try { await db.rpc('reservar_folio_faltante', { p_clave: interna, p_solicitud: SOL2, p_folio: 5 }, IP); } catch (e) { msg = e.message; }
  ok('el personal de mesón no puede usarla (solo encargados)', msg !== '', msg);
  ok('la acción queda en la auditoría', (await db.admin("select count(*)::int n from public.auditoria where accion = 'reservar_folio_faltante'")).rows[0].n === 1);
  try { psql(path.join(mig, '015_matricular_en_folio_faltante.sql')); ok('la migración 015 se puede repetir', true); } catch (e) { ok('015 idempotente', false, e.stderr.toString().slice(0, 300)); }

  console.log('\n7) Habilitar el reenvío de un correo ya enviado (migración 016)');
  const SOLR = '44444444-4444-4444-4444-444444444444';
  await db.admin("insert into public.solicitudes (id, cantidad, folios, estado, correo_estado, correo_intentos) values ($1, 1, array[2], 'guardada', 'enviado', 6)", [SOLR]);
  await db.rpc('habilitar_reenvio', { p_clave: admin, p_solicitud: SOLR }, IP);
  const sr = (await db.admin('select correo_estado, correo_intentos from public.solicitudes where id = $1', [SOLR])).rows[0];
  ok('el correo «enviado» vuelve a «pendiente» y se reinician los intentos', sr.correo_estado === 'pendiente' && sr.correo_intentos === 0, JSON.stringify(sr));
  ok('queda en la auditoría', (await db.admin("select count(*)::int n from public.auditoria where accion = 'habilitar_reenvio'")).rows[0].n === 1);
  msg = ''; try { await db.rpc('habilitar_reenvio', { p_clave: interna, p_solicitud: SOLR }, IP); } catch (e) { msg = e.message; }
  ok('el personal de mesón no puede habilitar reenvíos (solo encargados)', msg !== '', msg);
  msg = ''; try { await db.rpc('habilitar_reenvio', { p_clave: admin, p_solicitud: '55555555-5555-5555-5555-555555555555' }, IP); } catch (e) { msg = e.message; }
  ok('una solicitud que no existe se rechaza', /solicitud_invalida/.test(msg), msg);
  await db.admin("update public.solicitudes set estado = 'reservada' where id = $1", [SOLR]);
  msg = ''; try { await db.rpc('habilitar_reenvio', { p_clave: admin, p_solicitud: SOLR }, IP); } catch (e) { msg = e.message; }
  ok('una solicitud sin guardar se rechaza', /solicitud_invalida/.test(msg), msg);
  try { psql(path.join(mig, '016_reenviar_correo_enviado.sql')); ok('la migración 016 se puede repetir', true); } catch (e) { ok('016 idempotente', false, e.stderr.toString().slice(0, 300)); }

  console.log(`\nResultado: ${pasadas} pruebas correctas, ${falladas} fallidas`); process.exit(falladas ? 1 : 0);
})().catch(e => { console.error('✘ Error inesperado:', e); process.exit(1); });

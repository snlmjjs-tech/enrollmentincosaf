// Prueba de la migración 005: el diagnóstico del PIE y el detalle de salud no se guardan (se vacían en la base).
// Uso: PGPORT=5499 node tests/seguridad/prueba-detalle-sensible-sql.js   (con la base preparada por prepara-postgres.sh)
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
const rut = n => { let s = 0, m = 2; for (const d of String(n).split('').reverse()) { s += d * m; m = m === 7 ? 2 : m + 1; } const r = 11 - s % 11; return n + '-' + (r === 11 ? '0' : r === 10 ? 'K' : r); };
const prem = n => ({ tipo: 'nuevo',
  estudiante: { nombre: `Estudiante TEST ${n}`, rut: rut(31000000 + n), fnac: '2012-03-15', direccion: 'Calle Ficticia 1', comuna: 'Comuna TEST', nacionalidad: 'Chilena', celular: '+56 9 0000 0000', correo: '',
    procedencia: 'Colegio TEST', cursoMatricula: '1° Medio', repitencia: 'no', repCurso: '', repAnio: '', pie: 'si', pieDiagnostico: 'DIAGNOSTICO-SECRETO', pieDocumentacion: 'si', salud: 'si', saludDetalle: 'SALUD-SECRETA', observaciones: '' },
  apoderado: { nombre: 'Apoderado TEST', rut: rut(20000000), edad: '40', direccion: 'Calle Ficticia 1', comuna: 'Comuna TEST', nacionalidad: 'Chilena', celular: '+56 9 0000 0001', correo: 'apoderado.test@example.invalid',
    parentesco: 'Madre', viveConEstudiante: 'si', nivelEducacional: 'Titulado de una Universidad', situacionLaboral: 'Trabaja jornada completa (todo el día)', lugarTrabajo: 'Fuera del hogar' }, suplente: null });
(async () => {
  console.log('\n1) Se aplica la migración 005 (y se puede repetir)');
  for (const f of ['supabase/schema.sql', 'supabase/migraciones/002_matricula_multiple.sql', 'supabase/migraciones/003_cifrado.sql', 'supabase/migraciones/004_promedio_egreso_8vo.sql']) psql(path.join(RAIZ, f));
  await db.admin(`update public.config set modo_transicion = false, exigir_cifrado = false`);
  const crear = (p, i) => db.rpc('crear_prematricula', { p_datos: p }, { ip: '203.0.113.' + i });
  const antes = await crear(prem(1), 61);
  ok('ANTES de la migración el detalle sí se guardaba (situación a corregir)', (await db.admin('select datos::text t from public.prematriculas where codigo = $1', [antes])).rows[0].t.includes('DIAGNOSTICO-SECRETO'));
  try { psql(path.join(RAIZ, 'supabase/migraciones/005_sin_detalle_sensible.sql')); ok('la migración 005 se aplica', true); } catch (e) { ok('la migración 005 se aplica', false, e.stderr.toString().slice(0, 300)); process.exit(1); }
  try { psql(path.join(RAIZ, 'supabase/migraciones/005_sin_detalle_sensible.sql')); ok('se puede ejecutar de nuevo (idempotente)', true); } catch (e) { ok('idempotente', false, e.stderr.toString().slice(0, 300)); }
  await db.admin('update public.prematriculas set datos = datos');   // limpieza opcional de lo guardado antes de la migración
  console.log('\n2) Después: el detalle llega escrito pero no queda guardado');
  const cod = await crear(prem(2), 62);
  const fila = (await db.admin('select datos from public.prematriculas where codigo = $1', [cod])).rows[0].datos;
  ok('pre-matrícula: se vació el diagnóstico y el detalle de salud', fila.estudiante.pieDiagnostico === '' && fila.estudiante.saludDetalle === '', JSON.stringify(fila.estudiante));
  ok('pre-matrícula: se conserva el Sí/No de PIE y salud y la documentación', fila.estudiante.pie === 'si' && fila.estudiante.salud === 'si' && fila.estudiante.pieDocumentacion === 'si');
  ok('pre-matrícula: el nombre y demás datos quedan intactos', fila.estudiante.nombre === 'Estudiante TEST 2' && fila.apoderado.nombre === 'Apoderado TEST');
  await db.admin(`update public.config set clave_interna_hash = extensions.crypt('clave-funcionarios-ficticia', extensions.gen_salt('bf')), clave_hash = extensions.crypt('clave-encargados-ficticia', extensions.gen_salt('bf')) where id`);
  await db.admin('delete from public.intentos; delete from public.sesiones');
  const o = { ip: '198.51.100.9' };
  const interna = (await db.rpc('iniciar_sesion', { p_clave: 'clave-funcionarios-ficticia', p_rol: 'interna' }, o)).token;
  const admin = (await db.rpc('iniciar_sesion', { p_clave: 'clave-encargados-ficticia', p_rol: 'admin' }, o)).token;
  const sid = require('crypto').randomUUID(); const rf = await db.rpc('reservar_folios', { p_clave: interna, p_solicitud: sid, p_cantidad: 1 }, o);
  const ficha = { ...prem(3), folio: String(rf.folios[0]), fechaRegistro: '23-10-2026, 10:00:00' };
  await db.rpc('guardar_solicitud', { p_clave: interna, p_solicitud: sid, p_fichas: [ficha] }, o);
  const lista = await db.rpc('listar_matriculas', { p_clave: admin }, o); const m = lista.find(f => f.estudiante && f.estudiante.nombre === 'Estudiante TEST 3');
  ok('matrícula sin cifrar: se guarda sin diagnóstico ni detalle de salud, con Sí/No', m && m.estudiante.pieDiagnostico === '' && m.estudiante.saludDetalle === '' && m.estudiante.pie === 'si' && m.estudiante.salud === 'si', JSON.stringify(m && m.estudiante));
  await db.rpc('actualizar_matricula', { p_clave: admin, p_id: m._key, p_ficha: { ...ficha, estudiante: { ...ficha.estudiante, nombre: 'Estudiante TEST 3b' } } }, o);
  const t2 = (await db.admin('select datos::text t from public.matriculas where id = $1', [m._key])).rows[0].t;
  ok('al editar con el detalle escrito tampoco se guarda', !t2.includes('DIAGNOSTICO-SECRETO') && !t2.includes('SALUD-SECRETA') && t2.includes('TEST 3b'));
  const todo = (await db.admin(`select (select string_agg(datos::text, '') from public.matriculas) || (select string_agg(datos::text, '') from public.prematriculas) t`)).rows[0].t;
  ok('en ninguna tabla queda el texto del diagnóstico ni del detalle', !todo.includes('DIAGNOSTICO-SECRETO') && !todo.includes('SALUD-SECRETA'));
  console.log('\n3) Una matrícula cifrada no se altera');
  const cif = { v: '1', alg: 'RSA-OAEP-3072+AES-256-GCM', ct: 'AAAA', ck: 'BBBB', estudiante: { pieDiagnostico: 'x' } };
  ok('la función no toca un paquete cifrado', (await db.admin(`select public._quitar_detalle_sensible($1::jsonb) r`, [JSON.stringify(cif)])).rows[0].r.estudiante.pieDiagnostico === 'x');
  console.log(`\nResultado: ${pasadas} pruebas correctas, ${falladas} fallidas`);
  await db.cerrar(); process.exit(falladas ? 1 : 0);
})().catch(e => { console.log('✘ Error inesperado: ' + (e && e.stack || e)); process.exit(1); });

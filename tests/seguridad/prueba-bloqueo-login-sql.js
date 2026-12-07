// Prueba de la migración 010 (interruptor del bloqueo por claves incorrectas) contra un Postgres LOCAL con datos ficticios.
// Simula producción ANTES de la migración (la validación sin los campos), aplica la migración y comprueba que:
//   · antes: el servidor rechaza los campos; después: los acepta solo con valores permitidos;
//   · no se pierde ni cambia nada existente y se puede repetir.
// Uso: PGPORT=5499 node tests/seguridad/prueba-nombre-social-sql.js   (con la base preparada por prepara-postgres.sh)
const { execFileSync } = require('child_process');
const fs = require('fs'), os = require('os'), path = require('path');
const { crearRpc } = require('./rpc-local');
const { exigirBaseLocal } = require('./guardia-entorno');

const RAIZ = path.resolve(__dirname, '../..');
const PUERTO = process.env.PGPORT || '5499';
exigirBaseLocal('127.0.0.1', PUERTO);
const db = crearRpc({ host: '127.0.0.1', port: +PUERTO, user: 'postgres', database: 'postgres' });
const psql = archivo => execFileSync('psql', ['-h', '127.0.0.1', '-p', PUERTO, '-U', 'postgres', '-q', '-v', 'ON_ERROR_STOP=1', '-f', archivo], { stdio: ['ignore', 'pipe', 'pipe'] }).toString();

let pasadas = 0, falladas = 0;
const registrar = (n, bien, d) => { if (bien) { pasadas++; console.log(`  ✔ ${n}`); } else { falladas++; console.log(`  ✘ ${n}${d ? '  → ' + d : ''}`); } };
const ok = (n, c, d) => registrar(n, !!c, d);
async function falla(nombre, promesa, patron) {
  try { const r = await promesa; registrar(nombre, false, 'no falló; devolvió ' + JSON.stringify(r)); }
  catch (e) { registrar(nombre, patron.test(e.message), 'mensaje: ' + e.message); }
}
const seccion = t => console.log(`\n${t}`);
const rut = n => { let s = 0, m = 2; for (const d of String(n).split('').reverse()) { s += d * m; m = m === 7 ? 2 : m + 1; } const r = 11 - s % 11; return n + '-' + (r === 11 ? '0' : r === 10 ? 'K' : r); };
const prem = (n, extra) => ({ tipo: 'nuevo',
  estudiante: { nombre: `Estudiante TEST ${n}`, rut: rut(32000000 + n), fnac: '2010-03-15', direccion: 'Calle Ficticia 1', comuna: 'Comuna TEST', nacionalidad: 'Chilena', celular: '+56 9 0000 0000', correo: '',
    procedencia: 'Colegio TEST', cursoMatricula: '3° Medio', repitencia: 'no', repCurso: '', repAnio: '', pie: 'no', pieDiagnostico: '', pieDocumentacion: '', salud: 'no', saludDetalle: '', observaciones: '', ...(extra || {}) },
  apoderado: { nombre: 'Apoderado TEST', rut: rut(20000000), edad: '40', direccion: 'Calle Ficticia 1', comuna: 'Comuna TEST', nacionalidad: 'Chilena', celular: '+56 9 0000 0001', correo: 'apoderado.test@example.invalid',
    parentesco: 'Madre', viveConEstudiante: 'si', nivelEducacional: 'Titulado de una Universidad', situacionLaboral: 'Trabaja jornada completa (todo el día)', lugarTrabajo: 'Fuera del hogar' }, suplente: null });
let ipN = 20; const crear = (p) => db.rpc('crear_prematricula', { p_datos: p }, { ip: '203.0.113.' + (ipN++) });
const sep = (e, a, su) => (p) => { Object.assign(p.estudiante, e || {}); Object.assign(p.apoderado, a || {}); if (su) { const { nivelEducacional, situacionLaboral, lugarTrabajo, ...base } = p.apoderado; p.suplente = { ...base, rut: '18516142-0', ...su }; } return p; };

(async () => {
  seccion('0) Base con el esquema nuevo');
  const esquema = fs.readFileSync(path.join(RAIZ, 'supabase/schema.sql'), 'utf8');
  const anterior = esquema.replace("alter table public.config add column if not exists bloqueo_login boolean not null default true;\n", '').replace("when p_ambito = 'login' and exists (select 1 from public.config where id and bloqueo_login = false) then false", "when false then false");
  if (anterior === esquema) { registrar('(preparación) se pudo armar el esquema anterior', false, 'forma inesperada'); process.exit(1); }
  const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'blq-')), 'schema_anterior.sql'); fs.writeFileSync(tmp, anterior);
  const mig = n => path.join(RAIZ, 'supabase/migraciones', n);
  const lista = ['002_matricula_multiple', '003_cifrado', '004_promedio_egreso_8vo', '005_sin_detalle_sensible', '006_especialidad', '007_nombre_social', '008_nombres_separados', '009_religion'].map(n => mig(n + '.sql'));
  for (const f of [tmp, ...lista]) { try { psql(f); } catch (e) { registrar(`${path.basename(f)} se aplica`, false, e.stderr.toString().slice(0, 300)); process.exit(1); } }
  registrar('esquema anterior + migraciones 002 a 009 aplicados', true);
  await db.admin("update public.config set clave_hash = extensions.crypt('clave-encargados-ficticia', extensions.gen_salt('bf')), clave_interna_hash = extensions.crypt('clave-funcionarios-ficticia', extensions.gen_salt('bf')) where id").catch(() => {});
  const B = { ip: '203.0.113.50' };
  const mal = () => db.rpc('iniciar_sesion', { p_clave: 'incorrecta', p_rol: 'interna' }, B);
  for (let i = 0; i < 10; i++) await mal();
  ok('ANTES de la migración: tras 10 claves incorrectas se bloquea', (await mal()).motivo === 'bloqueado');

  seccion('1) Se aplica la migración 010 (y se puede repetir)');
  try { psql(mig('010_interruptor_bloqueo_login.sql')); registrar('la migración 010 se aplica sin errores', true); } catch (e) { registrar('la migración 010 se aplica', false, e.stderr.toString().slice(0, 400)); process.exit(1); }
  try { psql(mig('010_interruptor_bloqueo_login.sql')); registrar('se puede ejecutar de nuevo (idempotente)', true); } catch (e) { registrar('idempotente', false, e.stderr.toString().slice(0, 300)); }
  await falla('la función interna sigue sin ser accesible desde el navegador', db.comoAnon("select public._bloqueado('login', 1, interval '1 minute', 1)"), /permission denied|denegado/i);
  ok('por defecto el bloqueo sigue ENCENDIDO (el intento 12 sigue bloqueado)', (await mal()).motivo === 'bloqueado');

  seccion('2) Apagar el bloqueo: nadie queda bloqueado y la clave correcta entra');
  await db.admin('update public.config set bloqueo_login = false where id');
  for (let i = 0; i < 15; i++) await mal();
  ok('con el bloqueo apagado, tras muchas claves incorrectas NO hay bloqueo (motivo «clave», no «bloqueado»)', (await mal()).motivo === 'clave');
  const entra = await db.rpc('iniciar_sesion', { p_clave: 'clave-funcionarios-ficticia', p_rol: 'interna' }, B);
  ok('y la clave correcta entra', entra.ok === true);
  ok('los intentos fallidos se siguen registrando', Number((await db.admin("select count(*) n from public.intentos where ambito = 'login'")).rows[0].n) >= 25);
  const cod = await db.rpc('verificar_clave', { p_clave: 'incorrecta' }, B).catch(e => e.message);
  ok('la clave incorrecta sigue rechazándose (no se acepta cualquier cosa)', cod === false || /clave/.test(String(cod)));

  seccion('3) Volver a encender el bloqueo');
  await db.admin('update public.config set bloqueo_login = true where id');
  ok('encendido otra vez: queda bloqueado por los intentos recientes', (await mal()).motivo === 'bloqueado');
  await db.admin("delete from public.intentos where ambito = 'login'");
  ok('«delete from public.intentos where ambito = login» libera a quien estaba bloqueado', (await mal()).motivo === 'clave');

  seccion('4) Migración 011: el bloqueo dura 5 minutos');
  try { psql(mig('011_bloqueo_5_minutos.sql')); psql(mig('011_bloqueo_5_minutos.sql')); registrar('la migración 011 se aplica (y se puede repetir)', true); } catch (e) { registrar('la migración 011 se aplica', false, e.stderr.toString().slice(0, 400)); process.exit(1); }
  await db.admin("delete from public.intentos where ambito = 'login'");
  for (let i = 0; i < 10; i++) await mal();
  const bl = await mal();
  ok('tras 10 claves incorrectas se bloquea y el aviso dice 5 minutos', bl.motivo === 'bloqueado' && bl.espera_minutos === 5, JSON.stringify(bl));
  await db.admin("update public.intentos set momento = now() - interval '6 minutes' where ambito = 'login'");
  ok('pasados 6 minutos ya no está bloqueado', (await mal()).motivo === 'clave');
  await db.admin("delete from public.intentos where ambito = 'login'");
  for (let i = 0; i < 10; i++) await mal();
  await db.admin("update public.intentos set momento = now() - interval '4 minutes' where ambito = 'login'");
  ok('a los 4 minutos todavía sigue bloqueado', (await mal()).motivo === 'bloqueado');
  await falla('la versión antigua (verificar_clave) también dice 5 minutos', db.rpc('verificar_clave', { p_clave: 'x' }, B), /Espera 5 minutos/);

  console.log(`\nResultado: ${pasadas} pruebas correctas, ${falladas} fallidas`);
  await db.cerrar();
  process.exit(falladas ? 1 : 0);
})().catch(e => { console.log('✘ Error inesperado: ' + (e && e.stack || e)); process.exit(1); });

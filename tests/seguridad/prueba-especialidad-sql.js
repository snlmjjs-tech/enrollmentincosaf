// Prueba de la migración 006 (especialidad de 3° y 4° Medio y mención de Administración) contra un Postgres LOCAL con datos ficticios.
// Simula producción ANTES de la migración (la validación sin los campos), aplica la migración y comprueba que:
//   · antes: el servidor rechaza los campos; después: los acepta solo con valores permitidos;
//   · no se pierde ni cambia nada existente y se puede repetir.
// Uso: PGPORT=5499 node tests/seguridad/prueba-especialidad-sql.js   (con la base preparada por prepara-postgres.sh)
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
const esp = (e, m) => ({ especialidad: e, ...(m === undefined ? {} : { mencion: m }) });

(async () => {
  seccion('0) Producción ANTES de la migración 006: base de seguridad + 002 a 005, con la validación sin los campos');
  const esquema = fs.readFileSync(path.join(RAIZ, 'supabase/schema.sql'), 'utf8').replace(/-- -{10} Nómina de estudiantes[\s\S]*?(?=-- -{10} Si vienes de Firebase)/, '');   // la nómina (012) es posterior a estas migraciones
  const anterior = esquema.replace("'cursoMatricula','especialidad','mencion',", "'cursoMatricula',")
    .replace(/\n  -- Especialidad \(3° y 4° Medio\)[\s\S]*?\n  perform public\._validar_seccion\('apoderado'/, "\n  perform public._validar_seccion('apoderado'");
  if (anterior === esquema || anterior.includes("'especialidad'")) { registrar('(preparación) se pudo armar el esquema anterior', false, 'el esquema actual no tiene la forma esperada'); process.exit(1); }
  const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'esp-')), 'schema_anterior.sql'); fs.writeFileSync(tmp, anterior);
  const mig = n => path.join(RAIZ, 'supabase/migraciones', n);
  for (const f of [tmp, mig('002_matricula_multiple.sql'), mig('003_cifrado.sql'), mig('004_promedio_egreso_8vo.sql'), mig('005_sin_detalle_sensible.sql')]) {
    try { psql(f); registrar(`${path.basename(f)} se aplica`, true); } catch (e) { registrar(`${path.basename(f)} se aplica`, false, e.stderr.toString().slice(0, 300)); process.exit(1); }
  }
  const resumen = async () => (await db.admin('select count(*)::int n, coalesce(sum(folio),0)::int s, md5(coalesce(string_agg(datos::text, \'\' order by folio), \'\')) h from public.matriculas')).rows[0];
  const antes = await resumen();
  await falla('antes de la migración el servidor rechaza el campo nuevo («campo no permitido»)', crear(prem(1, esp('Contabilidad'))), /campo no permitido/);
  ok('antes de la migración una ficha sin el campo se acepta (nada cambió)', typeof (await crear(prem(2))) === 'string');

  seccion('1) Se aplica la migración 006 (y se puede repetir)');
  try { psql(mig('006_especialidad.sql')); registrar('la migración 006 se aplica sin errores', true); } catch (e) { registrar('la migración 006 se aplica', false, e.stderr.toString().slice(0, 400)); process.exit(1); }
  try { psql(mig('006_especialidad.sql')); registrar('se puede ejecutar de nuevo (idempotente)', true); } catch (e) { registrar('idempotente', false, e.stderr.toString().slice(0, 300)); }
  ok('no se perdió ni cambió ninguna matrícula existente', JSON.stringify(antes) === JSON.stringify(await resumen()));
  await falla('la función interna de validación sigue sin ser accesible desde el navegador', db.comoAnon("select public._validar_ficha('{}'::jsonb, false)"), /permission denied|denegado/i);

  seccion('2) Después: solo valores permitidos');
  for (const e of ['Contabilidad', 'Conectividad y Redes', 'Administración', '']) ok(`se acepta la especialidad «${e || '(vacía)'}»`, typeof (await crear(prem(3, esp(e)))) === 'string');
  for (const m of ['Logística', 'Recursos Humanos']) ok(`se acepta la mención «${m}» con Administración`, typeof (await crear(prem(4, esp('Administración', m)))) === 'string');
  ok('sin los campos (ficha antigua) se sigue aceptando', typeof (await crear(prem(5))) === 'string');
  for (const e of ['Mecánica', 'contabilidad', 'Contabilidad ', '<b>']) await falla(`se rechaza la especialidad «${e}»`, crear(prem(6, esp(e))), /especialidad no es válida|no permitidos|dato_invalido/);
  for (const [e, m] of [['Contabilidad', 'Logística'], ['', 'Logística'], ['Administración', 'Ventas'], ['Administración', 'logística']]) await falla(`se rechaza la mención «${m}» con especialidad «${e || '(vacía)'}»`, crear(prem(7, esp(e, m))), /mención no es válida|no permitidos|dato_invalido/);
  await falla('una especialidad que no es texto se rechaza', crear(prem(8, { especialidad: 5 })), /debe ser texto|dato_invalido/i);

  seccion('3) Viaja con la matrícula: se guarda, se lista y se puede editar');
  await db.admin(`update public.config set modo_transicion = false, exigir_cifrado = false`);
  await db.admin(`update public.config set clave_interna_hash = extensions.crypt('clave-funcionarios-ficticia', extensions.gen_salt('bf')), clave_hash = extensions.crypt('clave-encargados-ficticia', extensions.gen_salt('bf')) where id`);
  await db.admin('delete from public.intentos; delete from public.sesiones');
  const o = { ip: '198.51.100.9' };
  const interna = (await db.rpc('iniciar_sesion', { p_clave: 'clave-funcionarios-ficticia', p_rol: 'interna' }, o)).token;
  const admin = (await db.rpc('iniciar_sesion', { p_clave: 'clave-encargados-ficticia', p_rol: 'admin' }, o)).token;
  const sid = require('crypto').randomUUID(); const rf = await db.rpc('reservar_folios', { p_clave: interna, p_solicitud: sid, p_cantidad: 1 }, o);
  const ficha = { ...prem(50, { cursoMatricula: '4° Medio', ...esp('Administración', 'Logística') }), folio: String(rf.folios[0]), fechaRegistro: '23-10-2026, 10:00:00' };
  await db.rpc('guardar_solicitud', { p_clave: interna, p_solicitud: sid, p_fichas: [ficha] }, o);
  const lista = await db.rpc('listar_matriculas', { p_clave: admin }, o); const fila = lista.find(f => f.estudiante && f.estudiante.nombre === 'Estudiante TEST 50');
  ok('guardar_solicitud guarda especialidad y mención y listar_matriculas las devuelve', fila && fila.estudiante.especialidad === 'Administración' && fila.estudiante.mencion === 'Logística');
  await db.rpc('actualizar_matricula', { p_clave: admin, p_id: fila._key, p_ficha: { ...ficha, estudiante: { ...ficha.estudiante, mencion: 'Recursos Humanos' } } }, o);
  ok('actualizar_matricula permite corregir la mención', (await db.admin('select datos->\'estudiante\'->>\'mencion\' p from public.matriculas where id = $1', [fila._key])).rows[0].p === 'Recursos Humanos');
  await falla('guardar una matrícula con una mención inválida se rechaza', db.rpc('actualizar_matricula', { p_clave: admin, p_id: fila._key, p_ficha: { ...ficha, estudiante: { ...ficha.estudiante, mencion: 'Ventas' } } }, o), /mención no es válida/);

  console.log(`\nResultado: ${pasadas} pruebas correctas, ${falladas} fallidas`);
  await db.cerrar();
  process.exit(falladas ? 1 : 0);
})().catch(e => { console.log('✘ Error inesperado: ' + (e && e.stack || e)); process.exit(1); });

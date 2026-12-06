// Prueba de la migración 009 (religión Sí/No) contra un Postgres LOCAL con datos ficticios.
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
  seccion('0) Producción ANTES de la migración 009: base de seguridad + 002 a 008, con la validación sin el campo');
  const esquema = fs.readFileSync(path.join(RAIZ, 'supabase/schema.sql'), 'utf8');
  const anterior = esquema.replace("'salud','saludDetalle','religion','observaciones'", "'salud','saludDetalle','observaciones'").replace("e->>'salud', e->>'religion', a->>", "e->>'salud', a->>");
  if (anterior === esquema || anterior.includes('religion')) { registrar('(preparación) se pudo armar el esquema anterior', false, 'el esquema actual no tiene la forma esperada'); process.exit(1); }
  const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'rel-')), 'schema_anterior.sql'); fs.writeFileSync(tmp, anterior);
  const mig = n => path.join(RAIZ, 'supabase/migraciones', n);
  for (const f of [tmp, ...['002_matricula_multiple', '003_cifrado', '004_promedio_egreso_8vo', '005_sin_detalle_sensible', '006_especialidad', '007_nombre_social', '008_nombres_separados'].map(n => mig(n + '.sql'))]) {
    try { psql(f); registrar(`${path.basename(f)} se aplica`, true); } catch (e) { registrar(`${path.basename(f)} se aplica`, false, e.stderr.toString().slice(0, 300)); process.exit(1); }
  }
  const R = v => sep({ religion: v })(prem(1));
  await falla('antes de la migración el servidor rechaza el campo («campo no permitido»)', crear(R('si')), /campo no permitido/);
  ok('antes de la migración una ficha sin el campo se acepta (nada cambió)', typeof (await crear(prem(2))) === 'string');

  seccion('1) Se aplica la migración 009 (y se puede repetir)');
  try { psql(mig('009_religion.sql')); registrar('la migración 009 se aplica sin errores', true); } catch (e) { registrar('la migración 009 se aplica', false, e.stderr.toString().slice(0, 400)); process.exit(1); }
  try { psql(mig('009_religion.sql')); registrar('se puede ejecutar de nuevo (idempotente)', true); } catch (e) { registrar('idempotente', false, e.stderr.toString().slice(0, 300)); }
  await falla('la función interna de validación sigue sin ser accesible desde el navegador', db.comoAnon("select public._validar_ficha('{}'::jsonb, false)"), /permission denied|denegado/i);

  seccion('2) Después: religión Sí / No');
  for (const v of ['si', 'no', '']) ok(`se acepta religion = «${v || '(vacío)'}»`, typeof (await crear(sep({ religion: v })(prem(3)))) === 'string');
  ok('sin el campo (ficha antigua) se sigue aceptando', typeof (await crear(prem(4))) === 'string');
  await falla('un valor distinto de sí/no se rechaza', crear(R('quizás')), /sí\/no no es válida|dato_invalido/);
  await falla('un valor que no es texto se rechaza', crear(R(5)), /debe ser texto|dato_invalido/i);
  const cod = await crear(R('si'));
  ok('la pre-matrícula guarda la opción', (await db.admin("select datos->'estudiante'->>'religion' r from public.prematriculas where codigo = $1", [cod])).rows[0].r === 'si');
  await falla('un campo que no existe sigue rechazándose', crear(sep({ credo: 'x' })(prem(5))), /campo no permitido/);

  console.log(`\nResultado: ${pasadas} pruebas correctas, ${falladas} fallidas`);
  await db.cerrar();
  process.exit(falladas ? 1 : 0);
})().catch(e => { console.log('✘ Error inesperado: ' + (e && e.stack || e)); process.exit(1); });

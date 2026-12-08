// Prueba de la migración 008 (nombres y apellidos separados) contra un Postgres LOCAL con datos ficticios.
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
  seccion('0) Producción ANTES de la migración 008: base de seguridad + 002 a 007, con la validación sin los campos');
  const esquema = fs.readFileSync(path.join(RAIZ, 'supabase/schema.sql'), 'utf8').replace(/-- -{10} Nómina de estudiantes[\s\S]*?(?=-- -{10} Si vienes de Firebase)/, '');   // la nómina (012) es posterior a estas migraciones
  const anterior = esquema.split("'nombre','nombres','apellidoPaterno','apellidoMaterno',").join("'nombre',");
  if (anterior === esquema || anterior.includes("'apellidoPaterno'")) { registrar('(preparación) se pudo armar el esquema anterior', false, 'el esquema actual no tiene la forma esperada'); process.exit(1); }
  const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'nom-')), 'schema_anterior.sql'); fs.writeFileSync(tmp, anterior);
  const mig = n => path.join(RAIZ, 'supabase/migraciones', n);
  for (const f of [tmp, mig('002_matricula_multiple.sql'), mig('003_cifrado.sql'), mig('004_promedio_egreso_8vo.sql'), mig('005_sin_detalle_sensible.sql'), mig('006_especialidad.sql'), mig('007_nombre_social.sql')]) {
    try { psql(f); registrar(`${path.basename(f)} se aplica`, true); } catch (e) { registrar(`${path.basename(f)} se aplica`, false, e.stderr.toString().slice(0, 300)); process.exit(1); }
  }
  const E = { nombres: 'Ana María', apellidoPaterno: 'Pérez', apellidoMaterno: 'Soto' };
  await falla('antes de la migración el servidor rechaza los campos nuevos («campo no permitido»)', crear(sep(E)(prem(1))), /campo no permitido/);
  ok('antes de la migración una ficha sin los campos se acepta (nada cambió)', typeof (await crear(prem(2))) === 'string');

  seccion('1) Se aplica la migración 008 (y se puede repetir)');
  try { psql(mig('008_nombres_separados.sql')); registrar('la migración 008 se aplica sin errores', true); } catch (e) { registrar('la migración 008 se aplica', false, e.stderr.toString().slice(0, 400)); process.exit(1); }
  try { psql(mig('008_nombres_separados.sql')); registrar('se puede ejecutar de nuevo (idempotente)', true); } catch (e) { registrar('idempotente', false, e.stderr.toString().slice(0, 300)); }
  await falla('la función interna de validación sigue sin ser accesible desde el navegador', db.comoAnon("select public._validar_ficha('{}'::jsonb, false)"), /permission denied|denegado/i);

  seccion('2) Después: nombres y apellidos del estudiante, el apoderado y el suplente');
  const A = { nombres: 'José Luis', apellidoPaterno: 'González', apellidoMaterno: 'Rojas' };
  const cod = await crear(sep(E, A, { nombres: 'Rosa', apellidoPaterno: 'Muñoz', apellidoMaterno: '' })(prem(3)));
  ok('se acepta con nombres y apellidos en estudiante, apoderado y suplente', typeof cod === 'string');
  const d = (await db.admin('select datos from public.prematriculas where codigo = $1', [cod])).rows[0].datos;
  ok('el estudiante guarda nombres y apellidos', d.estudiante.nombres === 'Ana María' && d.estudiante.apellidoPaterno === 'Pérez' && d.estudiante.apellidoMaterno === 'Soto');
  ok('el apoderado y el suplente guardan los suyos', d.apoderado.apellidoPaterno === 'González' && d.suplente.nombres === 'Rosa' && d.suplente.apellidoMaterno === '');
  ok('sin los campos (ficha antigua) se sigue aceptando', typeof (await crear(prem(4))) === 'string');
  await falla('con < o > se rechaza', crear(sep({ apellidoPaterno: '<b>X</b>' })(prem(5))), /no permitidos|dato_invalido/);
  await falla('de más de 200 caracteres se rechaza', crear(sep({ nombres: 'a'.repeat(201) })(prem(6))), /demasiado largo|dato_invalido/);
  await falla('un valor que no es texto se rechaza', crear(sep({ apellidoMaterno: 5 })(prem(7))), /debe ser texto|dato_invalido/i);
  await falla('un campo que no existe sigue rechazándose', crear(sep({ apodo: 'x' })(prem(8))), /campo no permitido/);

  console.log(`\nResultado: ${pasadas} pruebas correctas, ${falladas} fallidas`);
  await db.cerrar();
  process.exit(falladas ? 1 : 0);
})().catch(e => { console.log('✘ Error inesperado: ' + (e && e.stack || e)); process.exit(1); });

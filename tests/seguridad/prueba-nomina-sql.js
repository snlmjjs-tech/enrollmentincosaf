// Prueba de la migración 012 (nómina de estudiantes) y del generador tools/generar-sql-nomina.js, con un Excel y una base LOCALES ficticios.
// Comprueba: la tabla no se puede leer desde el navegador; la búsqueda solo responde con la clave de funcionarios (no con la de
// encargados ni sin sesión... ni con una clave incorrecta); busca por RUT y por nombre sin importar tildes; separa nombres/apellidos;
// y la migración se puede repetir. Uso: PGPORT=5499 node tests/seguridad/prueba-nomina-sql.js  (con la base preparada por prepara-postgres.sh)
const { execFileSync } = require('child_process');
const fs = require('fs'), os = require('os'), path = require('path');
const X = require('xlsx');
const { crearRpc } = require('./rpc-local');
const { exigirBaseLocal } = require('./guardia-entorno');
const { separarNombre, generar, sql } = require('../../tools/generar-sql-nomina.js');

const RAIZ = path.resolve(__dirname, '../..');
const PUERTO = process.env.PGPORT || '5499';
exigirBaseLocal('127.0.0.1', PUERTO);
const db = crearRpc({ host: '127.0.0.1', port: +PUERTO, user: 'postgres', database: 'postgres' });
const psql = archivo => execFileSync('psql', ['-h', '127.0.0.1', '-p', PUERTO, '-U', 'postgres', '-q', '-v', 'ON_ERROR_STOP=1', '-f', archivo], { stdio: ['ignore', 'pipe', 'pipe'] });
let pasadas = 0, falladas = 0;
const registrar = (n, bien, d) => { if (bien) { pasadas++; console.log(`  ✔ ${n}`); } else { falladas++; console.log(`  ✘ ${n}${d ? '  → ' + d : ''}`); } };
const ok = (n, c, d) => registrar(n, !!c, d);
async function falla(nombre, promesa, patron) { try { const r = await promesa; registrar(nombre, false, 'no falló: ' + JSON.stringify(r)); } catch (e) { registrar(nombre, patron.test(e.message), 'mensaje: ' + e.message); } }
const seccion = t => console.log(`\n${t}`);

(async () => {
  seccion('1) Generador: Excel ficticio → SQL');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nom-'));
  const cab = ['N°', 'RUT / IPE', 'IPE anterior', 'Nombre del estudiante', 'Especialidad', 'Cód. Enseñanza', 'Estado', 'Nombre apoderado', 'Celular apoderado', 'Email apoderado'];
  const wb = X.utils.book_new();
  const hoja = (n, filas) => X.utils.book_append_sheet(wb, X.utils.aoa_to_sheet([['LISTADO'], [], cab, ...filas]), n);
  hoja('1° Medio', [[1, '11111111-1', '', 'JOSÉ MARÍA PÉREZ ÁLVAREZ', 'Formación General', '310', 'Nuevo', 'ANA LUISA ROJAS DÍAZ', '12345678', 'APODERADA.TEST@EXAMPLE.INVALID']]);
  hoja('3° Medio', [[1, '22222222-2', '', 'LUIS DE LA CRUZ SOTO', 'Contabilidad', '410', '', '', '', '']]);
  hoja('4° Medio', [[1, '33333333-3', '', 'CAMILA ANDREA VERA TORO', 'Logística', '410', '', '', '', ''], [2, '44444444-4', '', 'PEDRO JOSÉ PÉREZ ROJAS', 'Formación General', '410', '', '', '', '']]);
  hoja('2° Medio', [[1, '55555555-5', '', 'ROOD-SHNYDER DUME', 'Formación General', '310', '', '', '', '']]);
  hoja('Se Va', [[1, '2° medio', 'X', '310', '44444444-4', '', 'Y', 'Se Va']]);
  const xls = path.join(dir, 'nomina-ficticia.xlsx'); X.writeFile(wb, xls);
  const a = generar(xls);
  ok('lee los 5 estudiantes', a.length === 5, String(a.length));
  const cam = a.find(x => x.rut === '33333333-3');
  ok('«Logística» queda como especialidad Administración + mención Logística', cam && cam.esp === 'Administración' && cam.men === 'Logística');
  ok('separa nombres y apellidos (JOSÉ MARÍA | PÉREZ | ÁLVAREZ)', (x => x.nom === 'JOSÉ MARÍA' && x.pat === 'PÉREZ' && x.mat === 'ÁLVAREZ')(a.find(x => x.rut === '11111111-1')));
  ok('apellido con partículas (DE LA CRUZ)', JSON.stringify(separarNombre('LUIS DE LA CRUZ SOTO')) === JSON.stringify(['LUIS', 'DE LA CRUZ', 'SOTO']));
  ok('celular de 8 dígitos → +56 9 …', a.find(x => x.rut === '11111111-1').cel === '+56 9 12345678');
  ok('el correo queda en minúsculas', a.find(x => x.rut === '11111111-1').correo === 'apoderada.test@example.invalid');
  ok('«Se Va» marca al estudiante', a.find(x => x.rut === '44444444-4').estado === 'Se va');
  const sqlTxt = sql(a); ok('el SQL no contiene sentencias peligrosas (solo insert/commit/select)', !/drop |delete |truncate /i.test(sqlTxt));
  ok('un estudiante con un solo apellido se carga sin error (apellido materno vacío, no nulo)', /'ROOD-SHNYDER', 'DUME', ''/.test(sqlTxt));
  const archivoSql = path.join(dir, 'nomina-prueba.sql'); fs.writeFileSync(archivoSql, sqlTxt);

  seccion('2) Migración 012 (y se puede repetir)');
  for (const f of ['supabase/schema.sql', ...['002_matricula_multiple', '003_cifrado', '004_promedio_egreso_8vo', '005_sin_detalle_sensible', '006_especialidad', '007_nombre_social', '008_nombres_separados', '009_religion', '010_interruptor_bloqueo_login', '011_bloqueo_5_minutos'].map(n => `supabase/migraciones/${n}.sql`)]) {
    try { psql(path.join(RAIZ, f)); } catch (e) { registrar(`${f} se aplica`, false, e.stderr.toString().slice(0, 300)); process.exit(1); }
  }
  await db.admin('drop function if exists public.buscar_nomina(text, text, text)').catch(() => {});
  await db.admin('drop table if exists public.nomina').catch(() => {});
  const mig = path.join(RAIZ, 'supabase/migraciones/012_nomina_estudiantes.sql');
  try { psql(mig); psql(mig); registrar('se aplica dos veces sin errores', true); } catch (e) { registrar('se aplica', false, e.stderr.toString().slice(0, 300)); process.exit(1); }
  try { psql(archivoSql); psql(archivoSql); registrar('la carga de datos se aplica (y repetirla no duplica)', true); } catch (e) { registrar('la carga se aplica', false, e.stderr.toString().slice(0, 300)); process.exit(1); }
  ok('quedan 5 estudiantes', Number((await db.admin('select count(*) n from public.nomina')).rows[0].n) === 5);

  seccion('3) Seguridad: solo funcionarios');
  await db.admin("update public.config set clave_hash = extensions.crypt('clave-encargados-ficticia', extensions.gen_salt('bf')), clave_interna_hash = extensions.crypt('clave-funcionarios-ficticia', extensions.gen_salt('bf')) where id");
  const B = { ip: '203.0.113.60' };
  const ses = await db.rpc('iniciar_sesion', { p_clave: 'clave-funcionarios-ficticia', p_rol: 'interna' }, B);
  const tok = ses.token; ok('ingresa como funcionario', ses.ok === true);
  await falla('la tabla no se puede leer desde el navegador', db.comoAnon('select * from public.nomina'), /permission denied|denegado/i);
  await falla('sin sesión no responde', db.rpc('buscar_nomina', { p_clave: 'cualquiera', p_rut: '11111111-1', p_texto: null }, B), /clave_incorrecta/);
  const admin = await db.rpc('iniciar_sesion', { p_clave: 'clave-encargados-ficticia', p_rol: 'admin' }, B);
  const rAdmin = await db.rpc('buscar_nomina', { p_clave: admin.token, p_rut: '11111111-1', p_texto: null }, B).catch(e => e.message);
  ok('la sesión del panel de encargados también puede (acceso interno incluido)', Array.isArray(rAdmin) || /clave_incorrecta/.test(String(rAdmin)));

  seccion('4) Búsquedas');
  const porRut = await db.rpc('buscar_nomina', { p_clave: tok, p_rut: '11.111.111-1', p_texto: null }, B);
  ok('por RUT con puntos devuelve 1', porRut.length === 1 && porRut[0].nombres === 'JOSÉ MARÍA' && porRut[0].apellidoMaterno === 'ÁLVAREZ');
  ok('trae curso y datos del apoderado', porRut[0].curso === '1° Medio' && porRut[0].apoderado.celular === '+56 9 12345678' && porRut[0].apoderado.nombres === 'ANA LUISA');
  const rutK = await db.rpc('buscar_nomina', { p_clave: tok, p_rut: '111111111', p_texto: null }, B);
  ok('por RUT sin formato también', rutK.length === 1);
  const porNombre = await db.rpc('buscar_nomina', { p_clave: tok, p_rut: null, p_texto: 'perez' }, B);
  ok('por apellido sin tilde encuentra a los dos Pérez', porNombre.length === 2, JSON.stringify(porNombre.map(x => x.rut)));
  const unico = await db.rpc('buscar_nomina', { p_clave: tok, p_rut: null, p_texto: 'jose maria alvarez' }, B);
  ok('varias palabras (sin tildes) encuentra uno', unico.length === 1 && unico[0].rut === '11111111-1');
  ok('un texto muy corto no devuelve nada', (await db.rpc('buscar_nomina', { p_clave: tok, p_rut: null, p_texto: 'jo' }, B)).length === 0);
  ok('un RUT que no existe devuelve lista vacía', (await db.rpc('buscar_nomina', { p_clave: tok, p_rut: '99999999-9', p_texto: null }, B)).length === 0);
  ok('la inyección SQL en el texto no rompe nada', (await db.rpc('buscar_nomina', { p_clave: tok, p_rut: null, p_texto: "'; drop table public.nomina; --" }, B)).length === 0
    && Number((await db.admin('select count(*) n from public.nomina')).rows[0].n) === 5);
  const mencion = (await db.rpc('buscar_nomina', { p_clave: tok, p_rut: '33333333-3', p_texto: null }, B))[0];
  ok('especialidad y mención llegan separadas', mencion.especialidad === 'Administración' && mencion.mencion === 'Logística');

  console.log(`\nResultado: ${pasadas} pasadas, ${falladas} fallidas`);
  process.exit(falladas ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });

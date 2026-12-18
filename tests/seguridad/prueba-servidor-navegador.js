// Prueba de PUNTA A PUNTA de la instalación propia (servidor/): la página tal como la construye servidor/Dockerfile.web
// (apuntando a su propio dominio, sin Supabase), un proxy que imita a nginx, la API Fastify real (servidor/src) y las
// funciones SQL reales en un Postgres LOCAL. Un navegador (Chromium) usa la página como lo haría el personal y un apoderado.
// Datos ficticios «TEST». No usa servicios reales. (El contenedor Docker en sí no se puede construir en este entorno.)
// Uso: PGPORT=5499 node tests/seguridad/prueba-servidor-navegador.js
const ayuda = require('./ayuda-formulario');
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path');
const { execFileSync } = require('child_process');
const { Pool } = require('pg');
const { crearRpcSync } = require('./rpc-sync');
const { crearEntorno } = require('./apps-script-simulado');
const { exigirBaseLocal } = require('./guardia-entorno');
const { construir } = require('../../servidor/src/app');
let chromium; try { ({ chromium } = require('playwright')); } catch (e) { ({ chromium } = require('/opt/node22/lib/node_modules/playwright')); }

const RAIZ = path.resolve(__dirname, '../..');
const PUERTO = process.env.PGPORT || '5499';
exigirBaseLocal('127.0.0.1', PUERTO);
const OPTS = { host: '127.0.0.1', port: +PUERTO, user: 'postgres', database: 'postgres' };
const pool = new Pool(OPTS), sync = crearRpcSync(OPTS);
const psql = archivo => execFileSync('psql', ['-h', '127.0.0.1', '-p', PUERTO, '-U', 'postgres', '-q', '-v', 'ON_ERROR_STOP=1', '-f', archivo], { stdio: ['ignore', 'pipe', 'pipe'] }).toString();
const FUNC = 'clave-funcionarios-ficticia', ENC = 'clave-encargados-ficticia', SECRETO = 'secreto-script-ficticio', DEST = 'apoderado.test@example.invalid';
const CODIGO = fs.readFileSync(path.join(RAIZ, 'apps-script/Code.gs'), 'utf8');
const PROPS = { ENTORNO: 'prueba', SUPABASE_URL: 'https://abcdefghijklmnopqrst.supabase.co', SUPABASE_KEY: 'sb_publishable_FICTICIA', SECRETO_SCRIPT: SECRETO, NOMBRE_COLEGIO: 'Colegio TEST', LIMITE_DIARIO: '100', DESTINATARIOS_PRUEBA: DEST };
let P = 0, F = 0; const ok = (n, c, d) => { if (c) { P++; console.log(`  ✔ ${n}`); } else { F++; console.log(`  ✘ ${n}${d ? '  → ' + d : ''}`); } };
const sec = t => console.log('\n' + t);
const rut = n => { let s = 0, m = 2; for (const d of String(n).split('').reverse()) { s += d * m; m = m === 7 ? 2 : m + 1; } const r = 11 - s % 11; return n + '-' + (r === 11 ? '0' : r === 10 ? 'K' : r); };
const tipos = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript', '.css': 'text/css', '.png': 'image/png', '.json': 'application/json' };

// Sitio tal como lo arma servidor/Dockerfile.web (mismos cambios, comprobados al final)
function armarSitio() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'sitio-'));
  for (const x of ['index.html', 'css', 'js', 'assets', 'vendor']) fs.cpSync(path.join(RAIZ, x), path.join(d, x), { recursive: true });
  const df = fs.readFileSync(path.join(RAIZ, 'servidor/Dockerfile.web'), 'utf8');
  const sedApp = /sed -i 's(#.*?#.*?#)' js\/app\.js/.exec(df), sedHtml = /sed -i 's(#.*?#.*?#)' index\.html/.exec(df);
  const aplica = (arch, pat) => { const [, a, b] = pat[1].split('#'); const f = path.join(d, arch); fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace(new RegExp(a, 'm'), b)); };
  aplica('js/app.js', sedApp); aplica('index.html', sedHtml);
  fs.writeFileSync(path.join(d, 'js/llave-publica.js'), 'window.LLAVE_PUBLICA_COLEGIO = null;\n');   // el cifrado se prueba en otras suites
  return d;
}
// Proxy que imita a nginx: sirve los archivos y entrega /rest/v1/ a la API (sin red: app.inject), reemplazando X-Forwarded-For
function servir(raiz, api) {
  return new Promise(r => {
    const s = http.createServer((q, res) => {
      if (q.url.startsWith('/rest/v1/')) {
        const trozos = []; q.on('data', c => trozos.push(c));
        q.on('end', async () => {
          const r = await api.inject({ method: q.method, url: q.url, payload: Buffer.concat(trozos), headers: { 'content-type': q.headers['content-type'] || 'application/json', 'x-forwarded-for': q.socket.remoteAddress, apikey: q.headers.apikey || '' } });
          res.writeHead(r.statusCode, r.headers); res.end(r.rawPayload);
        });
        return;
      }
      const u = decodeURIComponent(q.url.split('?')[0]); const f = path.join(raiz, u === '/' ? 'index.html' : u);
      if (!f.startsWith(raiz) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end('no'); }
      res.writeHead(200, { 'Content-Type': tipos[path.extname(f)] || 'application/octet-stream' }); res.end(fs.readFileSync(f));
    }).listen(0, '127.0.0.1', () => r(s));
  });
}

let gs, navegador; const respuestasGs = [];
async function abrir(base, url) {
  const ctx = await navegador.newContext({ viewport: { width: 1100, height: 900 } }); const pg = await ctx.newPage(); pg.errores = []; pg.hosts = new Set();
  await pg.addInitScript(() => { window.__csp = []; document.addEventListener('securitypolicyviolation', e => window.__csp.push(e.violatedDirective + ' ' + e.blockedURI)); });
  pg.on('pageerror', e => pg.errores.push(String(e)));
  pg.on('request', rq => { try { pg.hosts.add(new URL(rq.url()).hostname); } catch (e) { /* data: */ } });
  await pg.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort());
  await pg.route('https://script.google.com/**', ruta => { const c = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' }; if (ruta.request().method() === 'OPTIONS') return ruta.fulfill({ status: 204, headers: c });
    const rr = gs.post(ruta.request().postData()); respuestasGs.push(rr);
    ruta.fulfill({ status: 200, headers: { ...c, 'content-type': 'application/json' }, body: JSON.stringify(rr) }); });
  await pg.goto(base + url); await pg.waitForTimeout(700); return pg;
}
const pant = pg => pg.evaluate(() => document.querySelector('.screen.active')?.id);
const radio = (pg, n, v) => pg.check(`input[name=${n}][value=${v}]`, { force: true });
const entrar = async pg => { await pg.fill('#inputClaveInterna', FUNC); await pg.press('#inputClaveInterna', 'Enter'); await pg.waitForTimeout(900); };
const panel = async pg => { await pg.click('.admin-link'); await pg.fill('#inputClave', ENC); await pg.click('#ovClave .btn-pri'); await pg.waitForTimeout(900); };
const enviar = async pg => { await pg.click('#ficha button[type=submit]'); await pg.waitForTimeout(1000); };
async function llenar(pg, o) {
  const set = (id, v) => /_nombre$/.test(id) ? ayuda.llenaNombre(pg, '#' + id.replace(/_nombre$/, ''), v) : /_comuna$/.test(id) ? ayuda.llenaComuna(pg, '#' + id, v) : pg.fill('#' + id, v);
  await set('e_nombre', o.nombre); await set('e_rut', o.rut); await pg.press('#e_rut', 'Tab'); await set('e_fnac', '10-05-2010'); await set('e_dir', 'Calle Ficticia 123 TEST'); await set('e_comuna', 'Comuna TEST'); await set('e_nacionalidad', 'Chilena'); await set('e_cel', '+56 9 0000 0000');
  await set('e_procedencia', 'Colegio TEST'); await pg.selectOption('#e_cursoNuevo', o.curso);
  if (o.esp) await pg.selectOption('#e_especialidad', o.esp); if (o.mencion) await pg.selectOption('#e_mencion', o.mencion);
  await radio(pg, 'rep', 'no'); await radio(pg, 'pie', o.pie || 'no'); if (o.pie === 'si') { await set('e_pieDiag', 'DIAGNOSTICO-SECRETO'); await radio(pg, 'pieDoc', 'si'); }
  if (await pg.isVisible('.bloque-rel')) await radio(pg, 'rel', 'no'); await radio(pg, 'salud', 'no');
  await set('a_nombre', 'Apoderado TEST'); await set('a_rut', o.rutA); await pg.press('#a_rut', 'Tab'); await set('a_edad', '40'); await set('a_dir', 'Calle Ficticia 123 TEST'); await set('a_comuna', 'Comuna TEST'); await set('a_nacionalidad', 'Chilena'); await set('a_cel', '+56 9 0000 0001'); await set('a_mail', o.mailA || '');
  await pg.selectOption('#a_parentesco', { index: 1 }); await pg.check('#consent_datos'); if (o.pie === 'si') await pg.check('#consent_sensibles'); await pg.selectOption('#a_nivel', { index: 1 }); await pg.selectOption('#a_laboral', { index: 1 });
}
async function finalizar(pg) { await pg.evaluate(() => { window.print = () => {}; imprimirMemos(); document.getElementById('inMatriculador').value='Ana Prueba'; confirmarMatriculador(); }); await pg.waitForSelector('#ovFirma.show', { timeout: 15000 }); await pg.click('#btnFinalizar'); await pg.click('#btnRecordatorioOk'); await pg.waitForTimeout(2500); }

(async () => {
  sec('0) Instalación (como en el contenedor de la base) y puesta en marcha de la API y del sitio');
  for (const f of ['schema.sql', 'migraciones/002_matricula_multiple.sql', 'migraciones/003_cifrado.sql', 'migraciones/004_promedio_egreso_8vo.sql', 'migraciones/005_sin_detalle_sensible.sql', 'migraciones/006_especialidad.sql', 'migraciones/007_nombre_social.sql', 'migraciones/008_nombres_separados.sql', 'migraciones/009_religion.sql', 'migraciones/010_interruptor_bloqueo_login.sql', 'migraciones/011_bloqueo_5_minutos.sql', 'migraciones/012_nomina_estudiantes.sql', 'migraciones/013_clave_para_eliminar.sql', 'migraciones/014_control_folios.sql', 'migraciones/015_matricular_en_folio_faltante.sql', 'migraciones/016_reenviar_correo_enviado.sql']) psql(path.join(RAIZ, 'supabase', f));
  await pool.query(`update public.config set modo_transicion = false, exigir_cifrado = false`);
  await pool.query(`update public.config set clave_interna_hash = extensions.crypt('${FUNC}', extensions.gen_salt('bf')), clave_hash = extensions.crypt('${ENC}', extensions.gen_salt('bf')), clave_script_hash = extensions.crypt('${SECRETO}', extensions.gen_salt('bf')) where id`);
  await pool.query('delete from public.intentos; delete from public.sesiones; delete from public.matriculas; delete from public.prematriculas');
  const api = construir({ pool, confiarProxy: true }); await api.ready();
  const sitio = armarSitio(); const srv = await servir(sitio, api); const base = `http://127.0.0.1:${srv.address().port}`;
  const appjs = fs.readFileSync(path.join(sitio, 'js/app.js'), 'utf8'), html = fs.readFileSync(path.join(sitio, 'index.html'), 'utf8');
  ok('la página queda apuntando a su propio dominio y sin ninguna referencia a Supabase', /const SUPABASE_URL = location\.origin;/.test(appjs) && !/supabase\.co/.test(appjs + html));
  gs = crearEntorno({ codigo: CODIGO, props: PROPS, sync });
  navegador = await ayuda.sinMayusculas(await chromium.launch());

  sec('1) Personal de mesón: ingresa con su clave y matricula (3° Medio, Administración no pide mención)');
  let pg = await abrir(base, '/index.html');
  ok('la página carga sin errores de JavaScript ni violaciones de la política de seguridad', pg.errores.length === 0 && (await pg.evaluate(() => window.__csp.length)) === 0, pg.errores.join('|'));
  await pg.fill('#inputClaveInterna', 'clave-equivocada'); await pg.press('#inputClaveInterna', 'Enter'); await pg.waitForTimeout(900);
  ok('una clave equivocada no deja entrar', (await pant(pg)) !== 'scr-home');
  await entrar(pg);
  ok('con la clave correcta entra al inicio (sesión creada por la API)', (await pant(pg)) === 'scr-home', await pant(pg));
  await pg.click('.card-btn:nth-child(1)');
  const R1 = rut(51000001), RA = rut(20000001);
  await llenar(pg, { nombre: 'Estudiante TEST Uno', rut: R1, rutA: RA, mailA: DEST, curso: '4° Medio', esp: 'Administración', mencion: 'Logística', pie: 'si' });
  await enviar(pg);
  ok('con todo completo genera los documentos', (await pant(pg)) === 'scr-memos', await pant(pg));
  const txt = await pg.evaluate(() => document.getElementById('printArea').innerText + document.getElementById('memosPantalla').innerText);
  ok('la ficha impresa trae la especialidad, la mención y el diagnóstico escrito en el mesón', /Administración/.test(txt) && /Logística/.test(txt) && /DIAGNOSTICO-SECRETO/.test(txt));
  await finalizar(pg);
  const filas = (await pool.query(`select folio, datos from public.matriculas where datos->'estudiante'->>'nombre' = 'Estudiante TEST Uno'`)).rows;
  ok('la matrícula quedó guardada en la base con su folio', filas.length === 1 && /Ficha \d+/.test(await pg.textContent('#folioTxt')), await pant(pg));
  ok('quedó con la especialidad y la mención', filas[0] && filas[0].datos.estudiante.especialidad === 'Administración' && filas[0].datos.estudiante.mencion === 'Logística');
  ok('el diagnóstico del PIE NO quedó guardado (solo Sí/No)', filas[0] && filas[0].datos.estudiante.pie === 'si' && filas[0].datos.estudiante.pieDiagnostico === '' && !JSON.stringify(filas[0].datos).includes('DIAGNOSTICO-SECRETO'));
  ok('el correo se envió una vez (simulado) a la dirección de prueba', gs.enviados.length === 1 && gs.enviados[0].to === DEST, JSON.stringify(gs.llamadas.map(l => l.nombre)) + ' ' + JSON.stringify(respuestasGs));
  ok('la página solo habló con su propio servidor (y con Google para el correo y las tipografías), nunca con Supabase', [...pg.hosts].every(h => ['127.0.0.1', 'script.google.com', 'fonts.googleapis.com'].includes(h)), [...pg.hosts].join(','));
  ok('sin errores de JavaScript ni violaciones de la política de seguridad en todo el flujo', pg.errores.length === 0 && (await pg.evaluate(() => window.__csp.length)) === 0, pg.errores.join('|') + ' ' + await pg.evaluate(() => window.__csp.join(',')));
  await pg.context().close();

  sec('2) Apoderado (enlace del QR): pre-matrícula y carga por el personal');
  const ap = await abrir(base, '/index.html?apoderado');
  await ap.click('.card-btn:nth-child(1)');
  ok('el apoderado ve el aviso de que el diagnóstico lo registra el funcionario y no ve el campo', await ap.evaluate(() => getComputedStyle(document.querySelector('.nota-apoderado')).display !== 'none' && getComputedStyle(document.querySelector('#est1 .solo-meson')).display === 'none'));
  await llenar(ap, { nombre: 'Prematricula TEST Alfa', rut: rut(52000002), rutA: RA, mailA: 'apo.alfa@example.invalid', curso: '3° Medio', esp: 'Conectividad y Redes', pie: 'no' });
  await enviar(ap);
  const cod = (await ap.textContent('#codigoGrande')).trim();
  ok('recibe su código de pre-matrícula', (await pant(ap)) === 'scr-codigo' && /^[A-HJ-NP-Z2-9]{3}-[A-HJ-NP-Z2-9]{3}$/.test(cod), cod);
  const pm = (await pool.query(`select datos from public.prematriculas`)).rows;
  ok('la pre-matrícula quedó en la base con su especialidad', pm.length === 1 && pm[0].datos.estudiante.especialidad === 'Conectividad y Redes');
  await ap.context().close();
  pg = await abrir(base, '/index.html'); await entrar(pg);
  await pg.click('.pre-row .btn-gold'); await pg.waitForTimeout(400);
  await pg.fill('#inputCodigo', cod); await pg.press('#inputCodigo', 'Enter'); await pg.waitForTimeout(1200);
  ok('el personal carga la pre-matrícula con el código y los datos aparecen en el formulario', (await pant(pg)) === 'scr-form' && (await pg.inputValue('#e_nombre')) === 'Prematricula TEST Alfa' && (await pg.inputValue('#e_especialidad')) === 'Conectividad y Redes', await pant(pg));
  await pg.context().close();

  sec('3) Panel de encargados');
  pg = await abrir(base, '/index.html'); await entrar(pg); await panel(pg);
  ok('el panel abre y lista la matrícula guardada', (await pant(pg)) === 'scr-admin' && (await pg.evaluate(() => document.querySelectorAll('#tbodyAdmin tr').length)) === 1, await pant(pg));
  ok('sin errores de JavaScript ni violaciones de la política de seguridad en el panel', pg.errores.length === 0 && (await pg.evaluate(() => window.__csp.length)) === 0, pg.errores.join('|'));
  await pg.context().close();

  await navegador.close(); await api.close(); srv.close(); await pool.end();
  console.log(`\nResultado: ${P} comprobaciones correctas, ${F} fallidas`);
  process.exit(F ? 1 : 0);
})().catch(e => { console.log('✘ Error inesperado: ' + (e && e.stack || e)); process.exit(1); });

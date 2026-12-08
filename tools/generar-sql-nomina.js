// Convierte la nómina Excel del colegio en un archivo SQL para cargar en la tabla `nomina` (migración 012).
// Uso:  node tools/generar-sql-nomina.js  "Base_de_Datos_Matricula_2027_OFICIAL.xls"  salida.sql
// ⚠️ El SQL generado contiene datos personales: NO lo subas al repositorio ni lo publiques. Ejecútalo en el SQL Editor de
//    Supabase y bórralo. (El .gitignore del proyecto ya ignora nomina-*.sql.)
// Formato esperado de cada hoja: N° | RUT | … | «NOMBRES APELLIDO-PATERNO APELLIDO-MATERNO» | Especialidad | … | Estado | Apoderado | Celular | Correo
const fs = require('fs');
const X = require('xlsx');

const PARTICULAS = new Set(['DE', 'DEL', 'LA', 'LAS', 'LOS', 'SAN', 'SANTA', 'VAN', 'VON', 'DA', 'DI', 'MC', 'MAC']);
// «JUAN PABLO DE LA CRUZ SOTO» → nombres «JUAN PABLO», paterno «DE LA CRUZ», materno «SOTO». Las dos últimas palabras (con partículas) son apellidos.
function separarNombre(txt) {
  const t = String(txt || '').trim().replace(/\s+/g, ' ').split(' ').filter(Boolean);
  if (t.length === 0) return ['', '', ''];
  if (t.length === 1) return [t[0], '', ''];
  const tomar = () => { const p = [t.pop()]; while (t.length > 1 && PARTICULAS.has(t[t.length - 1].toUpperCase())) p.unshift(t.pop()); return p.join(' '); };
  const mat = tomar();
  if (t.length === 1) return [t[0], mat, ''];           // «NOMBRE APELLIDO»: solo un apellido
  const pat = tomar();
  return [t.join(' '), pat, mat];
}
const limpiaRut = r => { const s = String(r || '').replace(/[^0-9kK]/g, '').toUpperCase(); return s.length >= 8 ? s.slice(0, -1) + '-' + s.slice(-1) : ''; };
// Celular chileno: 8 dígitos (falta el 9 inicial) o 9 dígitos que empiezan con 9 → «+56 9 XXXXXXXX»; otro formato se deja como viene.
function celular(v) {
  const d = String(v || '').replace(/\D/g, '');
  if (d.length === 8) return '+56 9 ' + d;
  if (d.length === 9 && d[0] === '9') return '+56 9 ' + d.slice(1);
  if (d.length === 11 && d.startsWith('569')) return '+56 9 ' + d.slice(3);
  return String(v || '').trim();
}
const q = v => (v === undefined || v === null || (String(v).trim() === '' && v !== '') ? 'null' : "'" + String(v).trim().replace(/'/g, "''") + "'");
const ESP = { 'Contabilidad': ['Contabilidad', ''], 'Conectividad y Redes': ['Conectividad y Redes', ''], 'Administración': ['Administración', ''],
  'Logística': ['Administración', 'Logística'], 'Recursos Humanos': ['Administración', 'Recursos Humanos'] };
const ESTADOS = { 'nuevo': 'Nuevo', 'continúa': 'Continúa', 'continua': 'Continúa', 'se va': 'Se va' };

function generar(archivo) {
  const wb = X.readFile(archivo);
  const filas = hoja => X.utils.sheet_to_json(wb.Sheets[hoja], { header: 1, defval: '' });
  const esRut = v => /^\d{7,9}-[\dkK]$/.test(String(v).trim());
  const estados = {};
  for (const h of wb.SheetNames) for (const f of (wb.Sheets[h] ? filas(h) : [])) {
    if (!esRut(f[1])) continue;
    const e = ESTADOS[String(f[6]).trim().toLowerCase()]; if (e) estados[limpiaRut(f[1])] = e;
  }
  if (wb.Sheets['Se Va']) for (const f of filas('Se Va')) { const r = f.find(esRut); if (r) estados[limpiaRut(r)] = 'Se va'; }
  const alumnos = new Map();
  for (const h of ['1° Medio', '2° Medio', '3° Medio', '4° Medio']) {
    if (!wb.Sheets[h]) continue;
    for (const f of filas(h)) {
      if (!esRut(f[1])) continue;
      const rut = limpiaRut(f[1]);
      const [nom, pat, mat] = separarNombre(f[3]);
      const [aN, aP, aM] = separarNombre(f[7]);
      const [esp, men] = ESP[String(f[4]).trim()] || ['', ''];
      const reg = { rut, nom, pat, mat, curso: h, esp, men, estado: estados[rut] || '', aN, aP, aM,
        cel: celular(f[8]), correo: String(f[9]).trim().toLowerCase() };
      const previo = alumnos.get(rut);
      if (!previo || (!previo.esp && reg.esp) || (!previo.aN && reg.aN)) alumnos.set(rut, { ...previo, ...reg });
    }
  }
  return [...alumnos.values()];
}

function sql(alumnos) {
  const l = ['-- Nómina 2027 (datos personales: no publicar). Requiere la migración 012.', 'begin;'];
  for (const a of alumnos) {
    l.push(`insert into public.nomina (rut, nombres, apellido_pat, apellido_mat, curso, especialidad, mencion, estado, apod_nombres, apod_ap_pat, apod_ap_mat, apod_celular, apod_correo) values (${[a.rut, a.nom || '', a.pat || '', a.mat || '', a.curso, a.esp, a.men, a.estado, a.aN, a.aP, a.aM, a.cel, a.correo].map(q).join(', ')}) on conflict (rut) do update set nombres = excluded.nombres, apellido_pat = excluded.apellido_pat, apellido_mat = excluded.apellido_mat, curso = excluded.curso, especialidad = excluded.especialidad, mencion = excluded.mencion, estado = excluded.estado, apod_nombres = excluded.apod_nombres, apod_ap_pat = excluded.apod_ap_pat, apod_ap_mat = excluded.apod_ap_mat, apod_celular = excluded.apod_celular, apod_correo = excluded.apod_correo;`);
  }
  l.push('commit;', `select count(*) as estudiantes_cargados from public.nomina;`);
  return l.join('\n') + '\n';
}

if (require.main === module) {
  const [entrada, salida] = process.argv.slice(2);
  if (!entrada || !salida) { console.error('Uso: node tools/generar-sql-nomina.js nomina.xls salida.sql'); process.exit(1); }
  const a = generar(entrada);
  fs.writeFileSync(salida, sql(a));
  console.log(`${a.length} estudiantes → ${salida}`);
}
module.exports = { separarNombre, generar, sql };

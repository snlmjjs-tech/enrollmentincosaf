/* ==========================================================
   ⚙️ CONFIGURACIÓN — completa estos datos antes de usar
   ========================================================== */
const NOMBRE_COLEGIO = "Instituto Comercial Alberto Valenzuela Llanos de San Fernando";
const CONTACTO_COLEGIO = { correo: "lissette.maldonado@slepcolchagua.cl", telefono: "72 2847263", direccion: "Av. Manso de Velasco 389, San Fernando" };
const LOGO_SRC = document.querySelector(".logo-header").src; // reutiliza el mismo logo del encabezado en los documentos impresos
// jsPDF necesita el logo como imagen ya cargada: se prepara una vez al iniciar
const LOGO_IMG = new Image();
LOGO_IMG.src = LOGO_SRC;

// 1) Supabase: pega aquí la URL y la clave PÚBLICA (anon) de TU proyecto
//    (Supabase → Project Settings → API). Nunca pegues aquí la clave service_role.
//    La base se crea ejecutando supabase/schema.sql en el SQL Editor; la clave del
//    panel de encargados se define ahí y se valida en el servidor.
const SUPABASE_URL = "https://mtlunrefaxsagfkphvvw.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_bjKNRfhy3hQgXnE8wzvDSw_6Wpfu1CI"; // clave pública (publishable): segura en el navegador porque las tablas no son accesibles directamente

// 2) Envío del comprobante al apoderado (Google Apps Script + Gmail).
//    Aquí va SOLO la dirección del script. No hay ningún secreto en este archivo: el script comprueba
//    que quien lo llama tenga una sesión de funcionario válida (ver apps-script/Code.gs).
const APPS_SCRIPT_URL = "https://script.google.com/macros/s/AKfycbyuK1KURduUz0Nvrodo_fT4gkMI-Sy4Wn9AUg7yN12QYa-8sIfU8T-XvkA4E-f2QCJHtw/exec";
/* ========================================================== */

let sb = null;
try {
  if (!SUPABASE_URL.includes("PEGA_AQUI") && !SUPABASE_ANON_KEY.includes("PEGA_AQUI")) {
    sb = supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
  }
} catch(e){ console.error("Supabase:", e); }

/* ---------- Seguridad: texto seguro en la página ----------
   Todo dato que viene de personas (nombres, direcciones, observaciones, mensajes del servidor…) se trata
   como TEXTO. Nunca se inserta como HTML sin pasar por esc() o por la plantilla h`...`, que escapa
   automáticamente cada valor interpolado. */
class Seguro { constructor(t){ this.t = t; } toString(){ return this.t; } }
const ESCAPES = { "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" };
function esc(v){ return String(v ?? "").replace(/[&<>"']/g, c => ESCAPES[c]); }
function h(partes, ...valores){
  let out = partes[0];
  valores.forEach((v, i) => {
    const t = v instanceof Seguro ? v.t
            : Array.isArray(v) ? v.map(x => x instanceof Seguro ? x.t : esc(x)).join("")
            : esc(v);
    out += t + partes[i + 1];
  });
  return new Seguro(out);
}
// Crea un elemento con texto seguro (para armar tablas y listas sin innerHTML)
function el(etiqueta, props = {}, ...hijos){
  const e = document.createElement(etiqueta);
  for (const [k, v] of Object.entries(props)){
    if (k === "texto") e.textContent = v;
    else if (k === "datos") for (const [d, dv] of Object.entries(v)) e.dataset[d] = dv;
    else e.setAttribute(k, v);
  }
  hijos.forEach(x => e.append(x));
  return e;
}

/* ---------- Varios estudiantes en una solicitud: ayudantes ----------
   El estudiante 1 usa los campos de siempre (e_nombre, e_rut…). Los estudiantes 2 a 5 son copias de ese bloque con
   los campos renombrados (e2_nombre, e2_rut…). Los datos del apoderado y del suplente existen una sola vez. */
const $ = id => document.getElementById(id);
const eid = (n, campo) => n === 1 ? `e_${campo}` : `e${n}_${campo}`;          // id de un campo del estudiante n
const gname = (n, grupo) => n === 1 ? grupo : `${grupo}${n}`;                   // nombre del grupo de radios (rep, pie, pieDoc, salud)
const bloques = () => [...document.querySelectorAll("#ficha .est-bloque")].map(b => +b.dataset.n);   // estudiantes en pantalla, en orden
const tipoDe = n => document.querySelector(`input[name="tipo_${n}"]:checked`)?.value || "";
const PARENTESCOS = ["Madre", "Padre", "Abuelo(a)", "Hermano(a)", "Tío(a)", "Tutor(a) legal", "Otro"];

// Mensajes del servidor que sí se muestran tal cual (están escritos para el usuario). Cualquier otro
// error de la base se registra en la consola y al usuario se le muestra un mensaje general.
const MENSAJES_SERVIDOR = /(folio_invalido|folio_en_uso|folio_duplicado|dato_invalido|demasiados_intentos|demasiadas_solicitudes|solicitud_invalida|cifrado_obligatorio|matricula_no_encontrada): (.*)/s;

// Llama a una función de la base (ver supabase/schema.sql) y lanza un Error legible si falla
async function rpc(nombre, args){
  if (!sb) throw new Error("Supabase no está configurado. Pega la URL y la clave anon al inicio de js/app.js.");
  const { data, error } = await sb.rpc(nombre, args || {});
  if (error) {
    const msg = String(error.message || "");
    if (/clave_incorrecta/.test(msg)) throw new Error("La sesión no es válida o venció. Cierra el acceso y vuelve a ingresar la clave.");
    const m = MENSAJES_SERVIDOR.exec(msg);
    if (m) throw new Error(m[2].trim());
    if (/sin_codigos_disponibles/.test(msg)) throw new Error("No hay códigos disponibles por ahora. Acércate al mesón de matrícula.");
    console.error("Error del servidor:", error);
    throw new Error("Ocurrió un problema al comunicarse con el servidor. Inténtalo nuevamente en unos minutos.");
  }
  return data;
}
// Sesiones. Las claves se cambian por un token al ingresar; la clave no se guarda ni se vuelve a enviar.
//  · tokenAdmin: panel de encargados (solo en memoria; dura 3 horas).
//  · tokenInterno: funcionarios (se guarda solo en esta pestaña; dura 12 horas).
let tokenAdmin = null;
let tokenInterno = null;
try{ tokenInterno = sessionStorage.getItem("tokenInterno"); }catch(e){}

const correoListo = !APPS_SCRIPT_URL.includes("PEGA_AQUI");

// Límites de la solicitud y del correo. Deben ser iguales a los del servidor (supabase/migraciones/002 y apps-script/Code.gs);
// aquí se comprueban ANTES de enviar para avisar de inmediato. Justificación: docs/multiple/LIMITES.md
const MAX_ESTUDIANTES = 5;
const MAX_PDF_BASE64 = 250000;       // por certificado (un certificado comprimido mide ≈ 120 000)
const MAX_TOTAL_BASE64 = 1000000;    // suma de los certificados de una solicitud

let tipoEstudiante = "nuevo";       // condición (nuevo / antiguo) del estudiante 1
let fichaActual = null;             // = fichasActuales[0] (se mantiene por compatibilidad)
let fichasActuales = [];            // una ficha por estudiante de la solicitud en curso
let boxPorTerminar = false;         // matrícula finalizada cuyo módulo aún no se libera (se libera al volver al menú principal)
let folioFaltante = null;           // N° de ficha faltante que se está completando desde «Control de folios» (solo 1 estudiante)
let solicitudActual = null;         // { id, cantidad, folios, guardada }: el id permite reintentar sin duplicar
let solicitudGuardada = null;       // { id, fichas } tras guardar (para reintentar el correo)
let solicitudPendiente = null;      // datos de la solicitud mientras se muestra el resumen
let proximoN = 2;                   // número interno del siguiente estudiante adicional
let quitarPendiente = null;
let finalizando = false;
let yaImprimio = false;
let codigoPreCargado = null;
let registros = [];
let registrosVisibles = [];
let claveEliminarPendiente = null;
let editandoKey = null;
let editandoOriginal = null;
let editandoCifrada = false;       // la matrícula en edición está (o se guardará) cifrada
let filasCrudas = [];              // lo que devolvió el servidor al listar (para el respaldo cifrado y la conversión)
let llaveColegio = null;           // llave privada del colegio YA ABIERTA (solo en memoria, no exportable)
let temporizadorLlave = null;      // bloqueo automático por inactividad

// Comunas de la Región de O'Higgins (el colegio está en San Fernando): se escribe y se elige de la lista, sin errores de tipeo
const COMUNAS_REGION = ["San Fernando", "Chépica", "Chimbarongo", "Codegua", "Coinco", "Coltauco", "Doñihue", "Graneros", "La Estrella", "Las Cabras", "Litueche", "Lolol", "Machalí", "Malloa", "Marchihue", "Mostazal", "Nancagua", "Navidad", "Olivar", "Palmilla", "Paredones", "Peralillo", "Peumo", "Pichidegua", "Pichilemu", "Placilla", "Pumanque", "Quinta de Tilcoco", "Rancagua", "Rengo", "Requínoa", "San Vicente", "Santa Cruz"];
const sinTildes = t => String(t || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase().replace(/\s+/g, " ");
// Devuelve el nombre oficial de la comuna si lo escrito coincide (sin importar mayúsculas ni tildes), o "" si no es de la lista
function comunaOficial(txt){ const k = sinTildes(txt), c = COMUNAS_REGION.find(c => sinTildes(c) === k); return c ? (window.FORZAR_MAYUSCULAS === false ? c : c.toUpperCase()) : ""; }
document.getElementById("listaComunas").replaceChildren(...COMUNAS_REGION.map(c => el("option", { value: c })));
document.addEventListener("change", ev => {
  if (/^(e\d*|a|s)_comuna$/.test(ev.target.id || "")){ const o = comunaOficial(ev.target.value); if (o) ev.target.value = o; }
});
// Todo se escribe en MAYÚSCULAS (texto del formulario; el correo y el celular no cambian)
const mayusActivas = () => window.FORZAR_MAYUSCULAS !== false;
function aMayusculas(campo){
  if (!mayusActivas() || !(campo.tagName === "TEXTAREA" || campo.type === "text")) return;
  const v = campo.value, u = v.toUpperCase();
  if (v !== u){ const a = campo.selectionStart, b = campo.selectionEnd; campo.value = u; try{ campo.setSelectionRange(a, b); }catch(e){} }
}
document.getElementById("ficha").addEventListener("input", ev => aMayusculas(ev.target));
const todoMayusculas = () => document.querySelectorAll("#ficha input[type=text], #ficha textarea").forEach(aMayusculas);
// Asigna un valor a un campo; si es una lista de comunas y el valor no está (datos antiguos), lo agrega para no perderlo
function ponerValor(campo, val){
  val = val || "";
  if (campo.tagName === "SELECT" && val && ![...campo.options].some(o => o.value === val)) campo.append(el("option", { value: val, texto: val }));
  campo.value = val;
  aMayusculas(campo);
}
// Nombres y apellidos por separado; el nombre completo («nombre») se compone solo y es el que usan el resto de las pantallas
function componerNombre(pref){
  const g = c => { const x = document.getElementById(`${pref}_${c}`); return x ? x.value.trim().replace(/\s+/g, " ") : ""; };
  const completo = [g("nombres"), g("apPat"), g("apMat")].filter(Boolean).join(" ");
  const oculto = document.getElementById(`${pref}_nombre`);
  if (oculto && oculto.value !== completo){ oculto.value = completo; oculto.dispatchEvent(new Event("input", { bubbles: true })); }
  return completo;
}
document.addEventListener("input", ev => {
  const m = /^(e\d*|a|s)_(nombres|apPat|apMat)$/.exec(ev.target.id || "");
  if (m) componerNombre(m[1]);
});
// Asigna nombres/apellidos de una persona guardada (si solo tiene el nombre completo antiguo, queda en «Nombres»)
function ponerNombrePersona(pref, P){
  P = P || {};
  const tiene = P.nombres || P.apellidoPaterno || P.apellidoMaterno;
  ponerValor(document.getElementById(`${pref}_nombres`), tiene ? P.nombres : P.nombre);
  ponerValor(document.getElementById(`${pref}_apPat`), tiene ? P.apellidoPaterno : "");
  ponerValor(document.getElementById(`${pref}_apMat`), tiene ? P.apellidoMaterno : "");
  ponerValor(document.getElementById(`${pref}_nombre`), P.nombre);
}
// «El apoderado vive con el estudiante»: copia dirección y comuna del estudiante 1 al apoderado y las mantiene al día
function sincronizarViveApoderado(){
  const cb = document.getElementById("e_viveApod");
  if (!cb || !cb.checked) return;
  ponerValor(document.getElementById("a_dir"), document.getElementById("e_dir").value);
  ponerValor(document.getElementById("a_comuna"), document.getElementById("e_comuna").value);
}
document.getElementById("e_viveApod").addEventListener("change", () => {
  if (document.getElementById("e_viveApod").checked){
    setRadio("a_vive", "si"); sincronizarViveApoderado();
  } else { document.querySelectorAll('input[name="a_vive"]').forEach(r => { if (r.value === "si") r.checked = false; }); }
});
["e_dir", "e_comuna"].forEach(id => document.getElementById(id).addEventListener("input", sincronizarViveApoderado));

/* ---------- Nómina 2027: autocompletar al escribir el RUT o el nombre (solo personal) ----------
   La nómina vive en una tabla privada de la base (migración 012). La búsqueda exige la sesión de funcionarios: las familias que
   usan el enlace de pre-matrícula no la tienen. Solo se completan los campos VACÍOS (no se pisa lo que la persona ya escribió). */
document.getElementById("e_comuna").addEventListener("change", sincronizarViveApoderado);

let nominaDisponible = true;          // pasa a false si la base aún no tiene la migración 012 (la página sigue funcionando igual)
const nominaBusqueda = {};            // última consulta por estudiante, para no repetirla
function nominaNombreCompleto(a){ return [a.nombres, a.apellidoPaterno, a.apellidoMaterno].filter(Boolean).join(" "); }
function nominaLlenarVacio(id, val){
  const c = $(id); if (!c || !val || String(c.value || "").trim().replace(SIN_CEL, "")) return;
  ponerValor(c, esCampoCelular(c) ? formatearCelular(val) : String(val));
}
function nominaAplicar(n, a, pisarNombre){
  const pref = eid(n, "nombre").replace(/_nombre$/, "");
  if (pisarNombre || !$(`${pref}_nombres`).value.trim()) ponerNombrePersona(pref, { nombres: a.nombres, apellidoPaterno: a.apellidoPaterno, apellidoMaterno: a.apellidoMaterno, nombre: nominaNombreCompleto(a) });
  componerNombre(pref);
  const eRut = $(eid(n, "rut"));
  if (a.rut && (pisarNombre || !eRut.value.trim())) eRut.value = formatearRut(a.rut);
  const campoCurso = $(eid(n, tipoDe(n) === "antiguo" ? "cursoAnt" : "cursoNuevo"));
  if (campoCurso && a.curso && !campoCurso.value){ campoCurso.value = a.curso; actualizarEspecialidad(n); }
  if (a.especialidad && ["3° Medio", "4° Medio"].includes(cursoElegido(n))){
    const esp = $(eid(n, "especialidad")); if (esp && !esp.value){ esp.value = a.especialidad; actualizarEspecialidad(n); }
    const men = $(eid(n, "mencion")); if (men && a.mencion && !men.value && !men.closest(".bloque-mencion").hidden) men.value = a.mencion;
  }
  const p = a.apoderado || {};
  if (p.nombres || p.apellidoPaterno){
    if (!$("a_nombres").value.trim() && !$("a_apPat").value.trim()) ponerNombrePersona("a", { nombres: p.nombres, apellidoPaterno: p.apellidoPaterno, apellidoMaterno: p.apellidoMaterno, nombre: nominaNombreCompleto(p) });
    componerNombre("a");
  }
  nominaLlenarVacio("a_cel", p.celular); nominaLlenarVacio("a_mail", p.correo);
}
function nominaMensaje(n, a){
  const hint = $(eid(n, "nomina_hint")); if (!hint) return;
  const retirado = a.estado === "Se va";
  hint.classList.toggle("err", retirado);
  hint.textContent = `📋 Encontrado en la nómina 2027: ${nominaNombreCompleto(a)} — Curso: ${a.curso || "—"}${a.especialidad ? " · " + a.especialidad : ""}${a.estado ? " — " + a.estado : ""}`
    + (retirado ? " — ⚠️ Figura como que SE VA del colegio." : "") + " · Revisa y corrige lo que haga falta.";
}
async function buscarEnNomina(n = 1){
  if (!tokenInterno || MODO_APODERADO || !nominaDisponible || !$(eid(n, "rut"))) return;
  const hint = $(eid(n, "nomina_hint"));
  const rutTxt = $(eid(n, "rut")).value.trim();
  const pref = eid(n, "nombre").replace(/_nombre$/, "");
  const texto = [`${pref}_nombres`, `${pref}_apPat`, `${pref}_apMat`].map(i => $(i).value.trim()).filter(Boolean).join(" ");
  const usaRut = rutValido(rutTxt);
  if (!usaRut && texto.replace(/\s/g, "").length < 4) return;
  const clave = usaRut ? "R" + limpiarRut(rutTxt) : "T" + texto;
  if (nominaBusqueda[n] === clave) return;
  nominaBusqueda[n] = clave;
  let lista;
  try{ lista = await rpc("buscar_nomina", { p_clave: tokenInterno, p_rut: usaRut ? rutTxt : null, p_texto: usaRut ? null : texto }); }
  catch(err){
    if (/buscar_nomina|schema cache|does not exist/i.test(String(err && err.message))) nominaDisponible = false;
    console.error("Nómina:", err); return;
  }
  if (!Array.isArray(lista) || !lista.length){
    if (hint){ hint.classList.remove("err"); hint.textContent = usaRut ? "No aparece en la nómina 2027: completa los datos a mano." : ""; }
    return;
  }
  if (lista.length === 1){ nominaAplicar(n, lista[0], !usaRut); nominaMensaje(n, lista[0]); return; }
  if (!hint) return;
  hint.classList.remove("err");
  hint.replaceChildren(el("span", { texto: "📋 Hay varios en la nómina 2027, elige uno: " }),
    ...lista.map(a => el("button", { type: "button", class: "btn-mini", texto: `${nominaNombreCompleto(a)} (${a.curso || "—"})` })));
  [...hint.querySelectorAll("button")].forEach((b, i) => b.addEventListener("click", () => { nominaAplicar(n, lista[i], true); nominaMensaje(n, lista[i]); }));
}
function engancharNomina(n){
  $(eid(n, "rut")).addEventListener("blur", () => buscarEnNomina(n));
  const pref = eid(n, "nombre").replace(/_nombre$/, "");
  [`${pref}_nombres`, `${pref}_apPat`, `${pref}_apMat`].forEach(i => $(i).addEventListener("blur", () => buscarEnNomina(n)));
}
engancharNomina(1);

// Modo apoderado: se activa al abrir el link con ?apoderado (desde el QR)
const MODO_APODERADO = new URLSearchParams(location.search).has("apoderado");
if (MODO_APODERADO){
  document.addEventListener("DOMContentLoaded", ()=>{
    document.body.classList.add("modo-apoderado");          // el apoderado solo marca Sí/No en PIE y salud; el detalle lo escribe el funcionario
    document.querySelector(".pre-row").style.display = "none";
    document.querySelector(".admin-link").style.display = "none";
    document.getElementById("btnSalir").style.display = "none";
    document.querySelector('#ficha button[type="submit"]').textContent = "Enviar pre-matrícula →";
    document.querySelector("header.app .brand p").textContent = "San Fernando · Pre-matrícula del apoderado";
  });
}

/* ---------- Navegación ---------- */
function mostrar(id){
  if (id === "scr-home" || id === "scr-acceso") bloquearLlave(true);          // al salir del panel se vuelve a bloquear
  document.querySelectorAll(".screen").forEach(s=>s.classList.remove("active"));
  document.getElementById(id).classList.add("active");
  window.scrollTo({top:0});
  // Matrícula finalizada: el módulo queda DISPONIBLE solo cuando el funcionario vuelve al menú principal
  if (id === "scr-home" && boxPorTerminar){ boxPorTerminar = false; boxTerminarMatricula().then(() => refrescarBox()); }
}
function cerrar(id){ document.getElementById(id).classList.remove("show"); if (id === "ovClave") ponerVistaClave("inputClave", false); }
function abrir(id){ document.getElementById(id).classList.add("show"); }
// Muestra un aviso. «x» es TEXTO (o un resultado de h`...` cuando necesita negritas).
function aviso(t,x){
  document.getElementById("avisoTitulo").textContent = t;
  const cuerpo = document.getElementById("avisoTexto");
  if (x instanceof Seguro) cuerpo.innerHTML = x.t; else cuerpo.textContent = String(x ?? "");
  abrir("ovAviso");
}

function iniciarFicha(tipo){
  tipoEstudiante = tipo;
  codigoPreCargado = null;
  editandoKey = null;
  editandoOriginal = null;
  editandoCifrada = false;
  solicitudActual = null; solicitudGuardada = null; solicitudPendiente = null;
  quitarEstudiantesExtra();
  document.getElementById("ficha").reset();
  actualizarLugarTrabajo();
  document.querySelectorAll(".subfields").forEach(s=>s.classList.remove("show"));
  document.querySelectorAll("#ficha .bad").forEach(i=>i.classList.remove("bad"));
  ocultarErrores();
  document.getElementById("e_nomina_hint").textContent = "";
  document.getElementById("e_nomina_hint").classList.remove("err");
  fijarTipo(1, tipo);
  yaImprimio = false;
  actualizarEtiquetas();
  mostrar("scr-form");
  boxEmpezarMatricula();            // el box pasa a MATRICULANDO (turnos)
}
function volverInicio(){ mostrar("scr-home"); }
// «← Volver a la ficha»: si la matrícula ya se guardó al imprimir, ya no se edita aquí (se corrige desde el panel de encargados)
function volverALaFicha(){
  if (solicitudActual && solicitudActual.guardada){
    aviso("La matrícula ya está guardada", "Ya se guardó al imprimir. Para corregir un dato, termina esta matrícula con «Finalizar» y edítala después desde el panel de encargados (✏️).");
    return;
  }
  mostrar("scr-form");
}
function nuevaMatricula(){ mostrar("scr-home"); }

// «¿Dónde trabaja principalmente?» solo aparece si la persona trabaja
function actualizarLugarTrabajo(){
  const trabaja = document.getElementById("a_laboral").value.startsWith("Trabaja");
  document.getElementById("a_lugar_wrap").style.display = trabaja ? "" : "none";
  if (!trabaja) document.querySelectorAll('input[name="a_lugar"]').forEach(r => r.checked = false);
}

// Especialidad: se pide solo al matricularse en 3° o 4° Medio; en 4° Medio, si elige Administración, también la mención (Logística o Recursos Humanos)
function cursoElegido(n){ return ($(eid(n, tipoDe(n) === "antiguo" ? "cursoAnt" : "cursoNuevo")) || { value: "" }).value; }
function actualizarEspecialidad(n){
  const b = $("est" + n); if (!b) return;
  const curso = cursoElegido(n);
  // La letra del curso solo se pide a los estudiantes antiguos que se matriculan en 4° Medio (de 1° a 3° no se pide)
  const campoLetra = $(eid(n, "letraAnt"));
  if (campoLetra){ const pideLetra = tipoDe(n) === "antiguo" && curso === "4° Medio"; campoLetra.hidden = !pideLetra; if (!pideLetra) campoLetra.value = ""; }
  // La pregunta de religión solo se hace a quienes se matriculan en 1° o 2° Medio
  const bRel = b.querySelector(".bloque-rel");
  if (bRel){ const pideRel = curso === "1° Medio" || curso === "2° Medio"; bRel.hidden = !pideRel; if (!pideRel) b.querySelectorAll(`input[name="${gname(n, "rel")}"]`).forEach(r => r.checked = false); }
  const pide = curso === "3° Medio" || curso === "4° Medio";
  const esp = b.querySelector(".bloque-esp"), men = b.querySelector(".bloque-mencion");
  esp.hidden = !pide;
  if (!pide) $(eid(n, "especialidad")).value = "";
  const pideMen = curso === "4° Medio" && $(eid(n, "especialidad")).value === "Administración";
  men.hidden = !pideMen;
  if (!pideMen) $(eid(n, "mencion")).value = "";
}
document.addEventListener("change", e => {
  const m = /^e(\d*)_(cursoNuevo|cursoAnt|especialidad)$/.exec(e.target.id || "");
  if (m) actualizarEspecialidad(m[1] ? +m[1] : 1);
});
// Nombre social: al marcar la casilla se muestra el cuadro para escribirlo
function actualizarNombreSocial(n){
  const b = $("est" + n); if (!b) return;
  const si = $(eid(n, "tieneSocial")).checked;
  b.querySelector(".bloque-social").hidden = !si;
  if (!si) $(eid(n, "nombreSocial")).value = "";
}
document.addEventListener("change", e => {
  const m = /^e(\d*)_tieneSocial$/.exec(e.target.id || "");
  if (m) actualizarNombreSocial(m[1] ? +m[1] : 1);
});
function toggleSub(grupo){
  const val = document.querySelector(`input[name="${grupo}"]:checked`)?.value;
  document.getElementById("sub_"+grupo).classList.toggle("show", val==="si");
}

/* ---------- Varios estudiantes: condición, añadir y quitar ---------- */
// Muestra los campos que corresponden a la condición del estudiante n (nuevo o antiguo)
function aplicarTipo(n, tipo){
  const b = $("est" + n);
  b.querySelectorAll(".solo-nuevo").forEach(x => x.style.display = tipo === "nuevo" ? "" : "none");
  b.querySelectorAll(".solo-antiguo").forEach(x => x.style.display = tipo === "antiguo" ? "" : "none");
  actualizarEspecialidad(n);
  if (n === 1){
    tipoEstudiante = tipo || tipoEstudiante;
    $("tipoLabel").textContent = tipo === "nuevo" ? "Estudiante nuevo" : tipo === "antiguo" ? "Estudiante antiguo" : "";
  }
}
function fijarTipo(n, tipo){ setRadio(`tipo_${n}`, tipo); aplicarTipo(n, tipoDe(n)); }
function cambiarTipo(n){
  aplicarTipo(n, tipoDe(n));
  marcarGrupo(`tipo_${n}`, false);
  const hint = $(eid(n, "nomina_hint")); if (hint){ hint.textContent = ""; hint.classList.remove("err"); }
  buscarEnNomina(n);
}
// Resalta (o no) un grupo de botones de opción obligatorio
function marcarGrupo(nombre, malo){
  const r = document.querySelector(`input[name="${nombre}"]`);
  if (r) r.closest(".radio-row").classList.toggle("bad", malo);
}

function etiquetaEst(n){
  const i = bloques().indexOf(n) + 1;
  const nombre = ($(eid(n, "nombre")) || {}).value?.trim();
  return `Estudiante ${i}` + (nombre ? ` (${nombre})` : "");
}

// Crea la ficha del estudiante n copiando el bloque del estudiante 1 (sin sus datos) con los campos renombrados
function crearBloqueEstudiante(n){
  const c = $("est1").cloneNode(true);
  c.id = "est" + n; c.dataset.n = String(n); c.classList.add("est-extra");
  c.querySelectorAll("datalist").forEach(d => d.remove());
  c.querySelectorAll("input[type=tel]").forEach(t => { t.value = "+569 "; });
  c.querySelectorAll(".solo-primero").forEach(d => d.remove());
  c.querySelectorAll("[id]").forEach(x => { x.id = x.id.replace(/^e_/, `e${n}_`).replace(/^sub_(rep|pie|salud)$/, `sub_$1${n}`); });
  c.querySelectorAll("input[name]").forEach(x => {
    if (/^(rep|pie|pieDoc|salud|rel)$/.test(x.name)) x.name += n;
    else if (x.name === "tipo_1") x.name = "tipo_" + n;
  });
  c.querySelectorAll("[data-args]").forEach(x => {
    try{
      const a = JSON.parse(x.dataset.args);
      x.dataset.args = JSON.stringify(a.map(v => (v === "rep" || v === "pie" || v === "salud") ? v + n : (x.dataset.change === "cambiarTipo" ? n : v)));
    }catch(e){}
  });
  // sin datos: vacío, sin marcas de error y con los sub-campos cerrados
  c.querySelectorAll("input,select,textarea").forEach(x => {
    if (x.type === "radio" || x.type === "checkbox") x.checked = false;
    else if (x.tagName === "SELECT") x.selectedIndex = 0;
    else x.value = "";
  });
  c.querySelectorAll(".bad").forEach(x => x.classList.remove("bad"));
  c.querySelectorAll(".subfields").forEach(x => x.classList.remove("show"));
  c.querySelectorAll(".bloque-esp,.bloque-mencion,.bloque-social").forEach(x => { x.hidden = true; });
  c.querySelectorAll(".hint").forEach(x => { if (/nomina_hint$/.test(x.id)) { x.textContent = ""; x.classList.remove("err"); } });
  // encabezado propio con el botón «Quitar»
  const leyenda = c.querySelector("legend");
  leyenda.replaceChildren(el("b", { class: "est-titulo", texto: `Estudiante ${n}` }));
  const cab = el("div", { class: "est-cab" },
    el("span", { class: "est-nombre-vista", id: `est${n}_vista`, texto: "" }),
    el("button", { type: "button", class: "est-quitar", texto: "Quitar este estudiante", datos: { click: "pedirQuitarEstudiante", args: JSON.stringify([n]) } }));
  leyenda.after(cab);
  // el parentesco y «vive con» pueden ser distintos para cada estudiante
  const grid = c.querySelector(".grid.c2");
  const selParent = el("select", { id: `e${n}_parentesco` },
    el("option", { value: "", texto: "Igual al indicado en los datos del apoderado" }), ...PARENTESCOS.map(x => el("option", { value: x, texto: x })));
  const selVive = el("select", { id: `e${n}_vive` },
    el("option", { value: "", texto: "Igual al indicado en los datos del apoderado" }), el("option", { value: "si", texto: "Sí" }), el("option", { value: "no", texto: "No" }));
  grid.append(
    el("div", { class: "field" }, el("label", { texto: "Parentesco del apoderado con este estudiante" }), selParent),
    el("div", { class: "field" }, el("label", { texto: "¿Vive con este estudiante?" }), selVive));
  $("estudiantesExtra").append(c);
  const rutInp = $(eid(n, "rut"));
  rutInp.addEventListener("input", () => { rutInp.value = formatearRut(rutInp.value); });
  engancharNomina(n);
  $(eid(n, "nombre")).addEventListener("input", () => { const v = $(`est${n}_vista`); if (v) v.textContent = $(eid(n, "nombre")).value.trim(); });
  aplicarTipo(n, "");
  return n;
}
function anadirEstudiante(){
  if (editandoKey || bloques().length >= MAX_ESTUDIANTES) return;
  const n = crearBloqueEstudiante(proximoN++);
  actualizarEtiquetas();
  $("est" + n).scrollIntoView({ behavior: "smooth", block: "start" });
  $(eid(n, "nombre")).focus({ preventScroll: true });
}
function pedirQuitarEstudiante(n){
  if (!$("est" + n)) return;
  quitarPendiente = n;
  $("nombreQuitarEst").textContent = etiquetaEst(n);
  abrir("ovQuitarEst");
}
function confirmarQuitarEstudiante(){
  if (quitarPendiente && quitarPendiente !== 1 && $("est" + quitarPendiente)) $("est" + quitarPendiente).remove();
  quitarPendiente = null;
  cerrar("ovQuitarEst");
  actualizarEtiquetas();
}
function quitarEstudiantesExtra(){ $("estudiantesExtra").replaceChildren(); proximoN = 2; quitarPendiente = null; }

// ¿Algún estudiante del formulario declara PIE o un problema de salud? (pide la autorización expresa aparte)
function hayDatosSensiblesEnFormulario(){
  return [...document.querySelectorAll('#ficha input[type="radio"]:checked')].some(r => /^(pie|salud)\d*$/.test(r.name) && r.value === "si");
}
function actualizarConsentimientoSensible(){
  $("fsPrivacidad").style.display = editandoKey ? "none" : "";
  const hay = hayDatosSensiblesEnFormulario();
  $("consent_sens_wrap").style.display = hay ? "" : "none";
  if (!hay) $("consent_sensibles").checked = false;
}
document.addEventListener("change", e => { if (e.target.matches && e.target.matches('#ficha input[type="radio"]')) actualizarConsentimientoSensible(); });
function verPrivacidad(){ abrir("ovPrivacidad"); }
(function(){
  const C = CONTACTO_COLEGIO, poner = (id, t) => { const el = document.getElementById(id); if (el) el.textContent = t; };
  poner("privColegio", NOMBRE_COLEGIO); poner("privCorreo", C.correo); poner("privTelefono", C.telefono); poner("privDireccion", C.direccion);
})();

// Títulos «Estudiante N», contador, botón de añadir y texto del botón de envío
function actualizarEtiquetas(){
  document.body.classList.toggle("editando", !!editandoKey);
  actualizarConsentimientoSensible();
  const ns = bloques();
  ns.forEach((n, i) => {
    const t = document.querySelector(`#est${n} .est-titulo`);
    if (t) t.textContent = n === 1 ? (ns.length > 1 ? "Estudiante 1" : "Datos del estudiante") : `Estudiante ${i + 1}`;
  });
  const lleno = ns.length >= MAX_ESTUDIANTES;
  $("estAdd").style.display = editandoKey ? "none" : "";
  $("btnAddEst").disabled = lleno;
  $("estAddHint").textContent = lleno
    ? `Se alcanzó el máximo de ${MAX_ESTUDIANTES} estudiantes por solicitud. Para más hermanos, haz una solicitud nueva.`
    : ns.length > 1
      ? `Estudiantes en esta solicitud: ${ns.length} de ${MAX_ESTUDIANTES}. Los datos del apoderado se piden una sola vez, más abajo.`
      : `Si el apoderado tiene más hijos, puede matricularlos en esta misma solicitud (hasta ${MAX_ESTUDIANTES}). Los datos del apoderado se piden una sola vez.`;
  refrescarBotonEnviar();
}
function refrescarBotonEnviar(){
  const b = document.querySelector('#ficha button[type="submit"]');
  if (!b) return;
  b.textContent = editandoKey ? "Guardar cambios ✓"
    : MODO_APODERADO ? "Enviar pre-matrícula →"
    : bloques().length > 1 ? "Revisar la solicitud →"
    : "Generar documentos de matrícula →";
}
// Aviso de errores: indica el estudiante y los campos a corregir (los datos de los demás no se tocan)
function mostrarErrores(problemas){
  $("bannerDetalle").replaceChildren(...problemas.map(t => el("li", { texto: t })));
  $("bannerErr").classList.add("show");
}
function ocultarErrores(){ $("bannerDetalle").replaceChildren(); $("bannerErr").classList.remove("show"); }

/* ---------- RUT chileno: formato + dígito verificador ---------- */
function limpiarRut(r){ return r.replace(/[^0-9kK]/g,"").toUpperCase(); }
function formatearRut(r){
  r = limpiarRut(r);
  if (r.length<2) return r;
  const cuerpo = r.slice(0,-1), dv = r.slice(-1);
  return cuerpo.replace(/\B(?=(\d{3})+(?!\d))/g,".") + "-" + dv;
}
// Celular: siempre empieza con «+569» y se escribe como +569 1234 5678 (así todos quedan iguales). Solo prefijo = vacío.
const SIN_CEL = /^\+569\s*$/;
function formatearCelular(txt){
  let d = String(txt || "").replace(/\D/g, "");
  if (d.startsWith("569")) d = d.slice(3);
  else if (d.startsWith("56")) d = d.slice(2);
  else if (d.length === 9 && d.startsWith("9")) d = d.slice(1);
  // número completo escrito a continuación del «+569» que ya venía puesto: se quita el prefijo repetido
  if (d.length > 8 && d.startsWith("569")) d = d.slice(3);
  else if (d.length > 8 && d.startsWith("56")) d = d.slice(2);
  d = d.slice(0, 8);
  return "+569 " + d.slice(0, 4) + (d.length > 4 ? " " + d.slice(4) : "");
}
const esCampoCelular = x => x && x.tagName === "INPUT" && /(^|_)cel$/.test(x.id || "");
document.addEventListener("input", ev => { if (esCampoCelular(ev.target)) ev.target.value = formatearCelular(ev.target.value); });
document.addEventListener("focusin", ev => { if (esCampoCelular(ev.target) && !ev.target.value.trim()) ev.target.value = "+569 "; });
// Promedio de egreso: se escriben solo los dígitos y la coma aparece sola (70 → 7,0 · 58 → 5,8 · 685 → 6,85)
function formatearPromedio(txt){
  const d = String(txt || "").replace(/\D/g, "").slice(0, 3);
  return d.length < 2 ? d : d[0] + "," + d.slice(1);
}
document.addEventListener("input", ev => { if (ev.target && /(^|_)prom8$/.test(ev.target.id || "")) ev.target.value = formatearPromedio(ev.target.value); });
// Fecha de nacimiento: se escribe DÍA-MES-AÑO (los números y los guiones aparecen solos: 15032012 → 15-03-2012).
// En el sistema se guarda como AAAA-MM-DD (así la ordena y la valida la base); en pantalla, impresos y Excel se muestra DD-MM-AAAA.
function formatearFecha(txt){
  const d = String(txt || "").replace(/\D/g, "").slice(0, 8);
  return d.length <= 2 ? d : d.length <= 4 ? d.slice(0, 2) + "-" + d.slice(2) : d.slice(0, 2) + "-" + d.slice(2, 4) + "-" + d.slice(4);
}
function fechaAISO(txt){
  const m = /^(\d{2})-(\d{2})-(\d{4})$/.exec(String(txt || "").trim());
  if (!m) return "";
  const dia = +m[1], mes = +m[2], anio = +m[3], f = new Date(anio, mes - 1, dia);
  if (f.getFullYear() !== anio || f.getMonth() !== mes - 1 || f.getDate() !== dia) return "";
  if (anio < 1990 || f > new Date()) return "";
  return `${m[3]}-${m[2]}-${m[1]}`;
}
const fechaCL = iso => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || "")); return m ? `${m[3]}-${m[2]}-${m[1]}` : String(iso || ""); };
document.addEventListener("input", ev => { if (ev.target && /(^|_)fnac$/.test(ev.target.id || "")) ev.target.value = formatearFecha(ev.target.value); });
// Promedio de egreso de 8° básico: opcional; si se escribe debe ser una nota de 1,0 a 7,0 (coma o punto, hasta 2 decimales). Se guarda con coma.
function parsePromedio(txt){
  const t = String(txt || "").trim().replace(",", ".");
  if (!t) return { vacio: true };
  if (!/^\d(\.\d{1,2})?$/.test(t)) return { malo: true };
  const n = parseFloat(t);
  if (n < 1 || n > 7) return { malo: true };
  return { valor: t.replace(".", ",") };
}
// El diagnóstico del PIE y el detalle de salud se escriben en el mesón y se IMPRIMEN en la ficha, pero NO se guardan en el sistema
// (ni siquiera cifrados): en la base solo queda si pertenece al PIE y si tiene un problema de salud (Sí/No).
function sinDetalleSensible(f){ return { ...f, estudiante: { ...f.estudiante, pieDiagnostico: "", saludDetalle: "" } }; }
function rutValido(r){
  r = limpiarRut(r);
  if (r.length<7) return false;
  const cuerpo = r.slice(0,-1), dv = r.slice(-1);
  let suma=0, mult=2;
  for (let i=cuerpo.length-1;i>=0;i--){ suma += parseInt(cuerpo[i])*mult; mult = mult===7?2:mult+1; }
  const res = 11-(suma%11);
  const dvCalc = res===11?"0":res===10?"K":String(res);
  return dv===dvCalc;
}
["e_rut","a_rut","s_rut"].forEach(id=>{
  const inp=document.getElementById(id);
  inp.addEventListener("input",()=>{ inp.value = formatearRut(inp.value); });
});

/* ---------- Datos de prueba: escribir 2179 en el RUT del estudiante y salir del campo (profesores y apoderados) ---------- */
function llenarDatosPrueba(){
  const set = (id,val)=>{ ponerValor(document.getElementById(id), val); };
  set("e_nombres","Prueba"); set("e_apPat","Matrículas"); set("e_apMat","Demo"); componerNombre("e"); set("e_rut","11.111.111-1"); set("e_fnac","15-03-2012");
  set("e_dir","Calle de Prueba 393"); set("e_comuna","San Fernando"); set("e_nacionalidad","Chilena");
  set("e_cel","393893"); set("e_mail","");
  if (tipoEstudiante==="nuevo"){ set("e_procedencia","Colegio de Prueba"); set("e_prom8","5,8"); }
  else { set("e_cursoAnt","1° Medio"); }
  ["rep","pie","salud"].forEach(g=>{ setRadio(g,"no"); toggleSub(g); }); setRadio("rel","no");
  set("e_obs","Matrícula de prueba — borrar");
  set("a_nombres","Apoderado"); set("a_apPat","de"); set("a_apMat","Prueba"); componerNombre("a"); set("a_rut","12.345.678-5"); set("a_edad","40");
  set("a_dir","Calle de Prueba 393"); set("a_comuna","San Fernando"); set("a_nacionalidad","Chilena");
  set("a_cel","393893"); set("a_mail","");
  set("a_parentesco","Madre"); setRadio("a_vive","si"); set("a_nivel","4° año de educación media Científico Humanista");
  set("a_laboral","Trabaja jornada completa (todo el día)"); actualizarLugarTrabajo(); setRadio("a_lugar","Fuera del hogar");
  setRadio("sup","si"); toggleSub("sup");
  set("s_nombres","Suplente"); set("s_apPat","de"); set("s_apMat","Prueba"); componerNombre("s"); set("s_rut","18.516.142-0"); set("s_edad","38");
  set("s_dir","Calle de Prueba 393"); set("s_comuna","San Fernando"); set("s_nacionalidad","Chilena");
  set("s_cel","393893"); set("s_mail",""); set("s_parentesco","Padre"); setRadio("s_vive","no");
  document.querySelectorAll("input.bad,select.bad").forEach(i=>i.classList.remove("bad"));
  document.getElementById("e_nomina_hint").textContent = MODO_APODERADO
    ? "🧪 Datos de prueba cargados. Pulsa «Enviar pre-matrícula» al final para probar."
    : "🧪 Datos de prueba cargados. Escribe un correo en el apoderado para probar el envío del certificado.";
}
document.getElementById("e_rut").addEventListener("blur", ()=>{
  if (limpiarRut(document.getElementById("e_rut").value)==="2179") llenarDatosPrueba();
});

/* ---------- Validación ---------- */
function marcar(el, malo){ el.classList.toggle("bad", malo); return !malo; }

// Valida los campos del estudiante n; devuelve la lista de campos con problema (y los marca en rojo)
function validarEstudiante(n){
  const v = c => $(eid(n, c)).value.trim().replace(SIN_CEL, "");
  const malos = [];
  const chk = (campo, etiqueta, malo) => { marcar($(eid(n, campo)), malo); if (malo) malos.push(etiqueta); };
  const grupo = (nombre, etiqueta) => {
    const falta = !document.querySelector(`input[name="${nombre}"]:checked`);
    marcarGrupo(nombre, falta); if (falta) malos.push(etiqueta);
  };
  const tipo = tipoDe(n);
  grupo(`tipo_${n}`, "Condición (nuevo o antiguo)");
  chk("nombres", "Nombres", !v("nombres"));
  chk("apPat", "Apellido paterno", !v("apPat"));
  if ($(eid(n, "tieneSocial")).checked) chk("nombreSocial", "Nombre social", !v("nombreSocial"));
  chk("rut", "RUT", !rutValido(v("rut")));
  chk("fnac", "Fecha de nacimiento (día-mes-año, por ejemplo 15-03-2012)", !fechaAISO(v("fnac")));
  chk("dir", "Dirección", !v("dir"));
  chk("comuna", "Comuna (elige una de la lista)", !comunaOficial(v("comuna")));
  chk("nacionalidad", "Nacionalidad", !v("nacionalidad"));
  chk("cel", "Celular", !v("cel"));
  if (tipo === "nuevo"){
    chk("procedencia", "Colegio de procedencia", !v("procedencia"));
    chk("prom8", "Promedio de egreso de 8° (una nota de 1,0 a 7,0)", !!parsePromedio(v("prom8")).malo);
  } else if (tipo === "antiguo"){
    chk("cursoAnt", "Curso", !v("cursoAnt"));
    if (v("cursoAnt") === "4° Medio") chk("letraAnt", "Letra del curso", !v("letraAnt"));
  }
  const cursoSel = cursoElegido(n);
  if (cursoSel === "3° Medio" || cursoSel === "4° Medio") chk("especialidad", "Especialidad", !v("especialidad"));
  if (cursoSel === "4° Medio" && v("especialidad") === "Administración") chk("mencion", "Mención de Administración", !v("mencion"));
  // Radios obligatorios
  grupo(gname(n, "rep"), "¿Ha repetido algún curso?");
  grupo(gname(n, "pie"), "PIE");
  grupo(gname(n, "salud"), "¿Problema de salud?");
  if (cursoElegido(n) === "1° Medio" || cursoElegido(n) === "2° Medio") grupo(gname(n, "rel"), "Religión (Sí o No)");
  const radio = g => document.querySelector(`input[name="${gname(n, g)}"]:checked`)?.value;
  if (radio("rep") === "si"){
    chk("repCurso", "Curso que repitió", !v("repCurso"));
    chk("repAnio", "Año en que repitió", !v("repAnio"));
  }
  const pideDetalle = !MODO_APODERADO && !editandoKey;     // el detalle se escribe en el mesón para imprimirlo; en la pre-matrícula y al editar no se pide
  if (radio("pie") === "si"){
    if (pideDetalle) chk("pieDiag", "Diagnóstico PIE", !v("pieDiag"));
    grupo(gname(n, "pieDoc"), "Documentación PIE");
  }
  if (radio("salud") === "si" && pideDetalle) chk("saludDet", "Problema de salud", !v("saludDet"));
  return malos;
}

// Valida toda la solicitud. Devuelve { ok, problemas }: cada problema nombra al estudiante (o al apoderado) y los campos.
function validarFicha(){
  const problemas = [];
  bloques().forEach(n => { const m = validarEstudiante(n); if (m.length) problemas.push(`${etiquetaEst(n)}: ${m.join(", ")}`); });

  const v = id => document.getElementById(id).value.trim().replace(SIN_CEL, "");
  const malosA = [];
  const chk = (id, etiqueta, malo, lista) => { marcar(document.getElementById(id), malo); if (malo) lista.push(etiqueta); };
  chk("a_nombres", "Nombres", !v("a_nombres"), malosA);
  chk("a_apPat", "Apellido paterno", !v("a_apPat"), malosA);
  chk("a_rut", "RUT", !rutValido(v("a_rut")), malosA);
  chk("a_edad", "Edad", !v("a_edad"), malosA);
  chk("a_dir", "Dirección", !v("a_dir"), malosA);
  chk("a_comuna", "Comuna (elige una de la lista)", !comunaOficial(v("a_comuna")), malosA);
  chk("a_nacionalidad", "Nacionalidad", !v("a_nacionalidad"), malosA);
  chk("a_cel", "Celular", !v("a_cel"), malosA);
  chk("a_parentesco", "Parentesco", !v("a_parentesco"), malosA);
  if (malosA.length) problemas.push(`Apoderado titular: ${malosA.join(", ")}`);
  // Protección de datos: el aviso y la autorización son obligatorios (la de datos sensibles solo si se informa PIE o salud)
  // (al editar una matrícula ya guardada no se vuelve a pedir: la autorización se dio al matricular)
  const faltaConsent = [];
  if (!editandoKey && !$("consent_datos").checked) faltaConsent.push("marcar que leyó el Aviso de privacidad y autoriza el tratamiento de los datos");
  if (!editandoKey && hayDatosSensiblesEnFormulario() && !$("consent_sensibles").checked) faltaConsent.push("autorizar expresamente el tratamiento de los datos de salud/PIE informados");
  if (faltaConsent.length) problemas.push(`Protección de datos: falta ${faltaConsent.join(" y ")}`);

  // Suplente (si se registra)
  if (document.querySelector('input[name="sup"]:checked')?.value==="si"){
    const malosS = [];
    chk("s_nombres", "Nombres", !v("s_nombres"), malosS);
    chk("s_apPat", "Apellido paterno", !v("s_apPat"), malosS);
    chk("s_rut", "RUT", !rutValido(v("s_rut")), malosS);
    chk("s_edad", "Edad", !v("s_edad"), malosS);
    chk("s_dir", "Dirección", !v("s_dir"), malosS);
    chk("s_comuna", "Comuna (elige una de la lista)", !comunaOficial(v("s_comuna")), malosS);
    chk("s_nacionalidad", "Nacionalidad", !v("s_nacionalidad"), malosS);
    chk("s_cel", "Celular", !v("s_cel"), malosS);
    chk("s_parentesco", "Parentesco", !v("s_parentesco"), malosS);
    if (malosS.length) problemas.push(`Apoderado suplente: ${malosS.join(", ")}`);
  }
  // Caracteres no permitidos (< >): el servidor también los rechaza, pero así se avisa ANTES de generar los documentos
  const conSimbolos = new Map();
  document.querySelectorAll('#ficha input[type="text"], #ficha input[type="tel"], #ficha input[type="email"], #ficha textarea').forEach(campo => {
    const malo = /[<>]/.test(campo.value);
    if (campo.id === "sitio_web") return;
    if (!malo) return;
    campo.classList.add("bad");
    const bloque = campo.closest(".est-bloque");
    const quien = bloque ? etiquetaEst(+bloque.dataset.n) : /^s_/.test(campo.id) ? "Apoderado suplente" : "Apoderado titular";
    conSimbolos.set(quien, (conSimbolos.get(quien) || 0) + 1);
  });
  conSimbolos.forEach((n, quien) => problemas.push(`${quien}: los símbolos < y > no están permitidos (${n} campo${n > 1 ? "s" : ""})`));
  // RUT repetido entre estudiantes de la misma solicitud
  const vistos = new Map();
  bloques().forEach(n => {
    const r = limpiarRut($(eid(n, "rut")).value);
    if (r.length >= 7 && vistos.has(r)){ marcar($(eid(n, "rut")), true); problemas.push(`${etiquetaEst(n)}: el RUT está repetido (ya se usó en ${etiquetaEst(vistos.get(r))})`); }
    else if (r.length >= 7) vistos.set(r, n);
  });
  return { ok: problemas.length === 0, problemas };
}

/* ---------- Generar ficha + memos ---------- */
// Datos de un estudiante (n) tal como se guardan
function leerEstudiante(n){
  const v = c => $(eid(n, c)).value.trim().replace(SIN_CEL, "");
  const radio = g => document.querySelector(`input[name="${gname(n, g)}"]:checked`)?.value || "";
  const tipo = tipoDe(n);
  return {
    tipo,
    estudiante: {
      nombre: componerNombre(eid(n, "nombre").replace(/_nombre$/, "")), nombres: v("nombres"), apellidoPaterno: v("apPat"), apellidoMaterno: v("apMat"), nombreSocial: $(eid(n, "tieneSocial")).checked ? v("nombreSocial") : "", rut: v("rut"), fnac: fechaAISO(v("fnac")), direccion: v("dir"),
      comuna: comunaOficial(v("comuna")) || v("comuna"), nacionalidad: v("nacionalidad"),
      celular: v("cel"), correo: v("mail"),
      procedencia: tipo==="nuevo" ? v("procedencia") : "",
      promedio8: tipo==="nuevo" ? (parsePromedio(v("prom8")).valor || "") : "",
      cursoMatricula: tipo==="antiguo" ? (v("cursoAnt") + (v("cursoAnt") === "4° Medio" && v("letraAnt") ? " " + v("letraAnt").toUpperCase() : "")) : v("cursoNuevo"),
      especialidad: v("especialidad"), mencion: v("mencion"),
      repitencia: radio("rep"), repCurso: v("repCurso"), repAnio: v("repAnio"),
      pie: radio("pie"), pieDiagnostico: v("pieDiag"), pieDocumentacion: radio("pieDoc"),
      salud: radio("salud"), saludDetalle: v("saludDet"), religion: radio("rel"),
      observaciones: v("obs")
    }
  };
}
function leerApoderado(){
  const v = id => document.getElementById(id).value.trim().replace(SIN_CEL, "");
  const radio = n => document.querySelector(`input[name="${n}"]:checked`)?.value || "";
  return { nombre: componerNombre("a"), nombres: v("a_nombres"), apellidoPaterno: v("a_apPat"), apellidoMaterno: v("a_apMat"), rut: v("a_rut"), edad: v("a_edad"), direccion: v("a_dir"), comuna: comunaOficial(v("a_comuna")) || v("a_comuna"), nacionalidad: v("a_nacionalidad"), celular: v("a_cel"), correo: v("a_mail"),
    parentesco: v("a_parentesco"), viveConEstudiante: radio("a_vive"), nivelEducacional: v("a_nivel"),
    situacionLaboral: v("a_laboral"), lugarTrabajo: v("a_laboral").startsWith("Trabaja") ? radio("a_lugar") : "" };
}
function leerSuplente(){
  const v = id => document.getElementById(id).value.trim().replace(SIN_CEL, "");
  const radio = n => document.querySelector(`input[name="${n}"]:checked`)?.value || "";
  return radio("sup")==="si" ? { nombre: componerNombre("s"), nombres: v("s_nombres"), apellidoPaterno: v("s_apPat"), apellidoMaterno: v("s_apMat"), rut: v("s_rut"), edad: v("s_edad"), direccion: v("s_dir"), comuna: comunaOficial(v("s_comuna")) || v("s_comuna"), nacionalidad: v("s_nacionalidad"), celular: v("s_cel"), correo: v("s_mail"), parentesco: v("s_parentesco"), viveConEstudiante: radio("s_vive") } : null;
}
// Ficha de UN estudiante (estudiante 1): la usan la edición desde el panel y la pre-matrícula individual
function recolectarDatos(){
  return { ...leerEstudiante(1), apoderado: leerApoderado(), suplente: leerSuplente() };
}
// Solicitud completa: apoderado y suplente una sola vez + lista de estudiantes
function recolectarSolicitud(){
  return {
    apoderado: leerApoderado(),
    suplente: leerSuplente(),
    estudiantes: bloques().map(n => {
      const e = leerEstudiante(n);
      const x = { tipo: e.tipo, estudiante: e.estudiante };
      if (n !== 1){
        const p = $(eid(n, "parentesco")).value, vv = $(eid(n, "vive")).value;
        if (p) x.parentesco = p;
        if (vv) x.viveConEstudiante = vv;
      }
      return x;
    })
  };
}
// Fichas individuales (una por estudiante) a partir de la solicitud. Misma regla que la base de datos.
function fichasDeSolicitud(sol){
  return sol.estudiantes.map(x => {
    const apoderado = { ...sol.apoderado };
    if (x.parentesco) apoderado.parentesco = x.parentesco;
    if (x.viveConEstudiante) apoderado.viveConEstudiante = x.viveConEstudiante;
    return { tipo: x.tipo, estudiante: x.estudiante, apoderado, suplente: sol.suplente };
  });
}
function nuevoUuid(){
  if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16)); b[6] = (b[6] & 15) | 64; b[8] = (b[8] & 63) | 128;
  const h = [...b].map(x => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0,8)}-${h.slice(8,12)}-${h.slice(12,16)}-${h.slice(16,20)}-${h.slice(20)}`;
}

document.getElementById("ficha").addEventListener("submit", async e=>{
  todoMayusculas();
  e.preventDefault();
  const val = validarFicha();
  if (!val.ok){
    mostrarErrores(val.problemas);
    window.scrollTo({top:0,behavior:"smooth"});
    return;
  }
  ocultarErrores();
  const boton = e.target.querySelector('button[type="submit"]');

  // Modo edición: actualizar UNA matrícula existente (no se tocan sus hermanos)
  if (editandoKey){
    const datos = recolectarDatos();
    boton.disabled = true; boton.textContent = "Guardando…";
    try{
      const ficha = sinDetalleSensible({ ...editandoOriginal, ...datos });
      if (editandoCifrada || cifradoActivo()){
        // matrícula cifrada (o que pasa a estarlo): se vuelve a cifrar con la llave pública; la base no ve el contenido
        const cifrado = await Cifrado.cifrarFicha(ficha, window.LLAVE_PUBLICA_COLEGIO, "matricula:" + editandoKey);
        await rpc("actualizar_matricula_cifrada", { p_clave: tokenAdmin, p_id: editandoKey, p_tipo: ficha.tipo, p_fecha: ficha.fechaRegistro, p_cifrado: cifrado });
      } else {
        await rpc("actualizar_matricula", { p_clave: tokenAdmin, p_id: editandoKey, p_ficha: ficha });
      }
      aviso("Cambios guardados", "Se actualizaron los datos de la matrícula.");
      editandoKey = null;
      editandoOriginal = null;
      cargarAdmin();
    }catch(err){
      aviso("No se pudo guardar", err.message);
    }finally{
      boton.disabled = false; refrescarBotonEnviar();
    }
    return;
  }

  const sol = recolectarSolicitud();

  // Modo apoderado: guardar pre-matrícula y mostrar código
  if (MODO_APODERADO){
    await guardarPrematricula(sol, boton);
    return;
  }

  // Varios estudiantes: primero el resumen para revisar
  if (sol.estudiantes.length > 1){ mostrarResumen(sol); return; }
  await prepararDocumentos(sol, boton);
});

// Pide los folios (uno por estudiante) y arma los documentos. Con el mismo id de solicitud los folios se reutilizan.
async function prepararDocumentos(sol, boton){
  const textoOriginal = boton.textContent;
  boton.disabled = true; boton.textContent = "Generando ficha…";
  try{
    const n = sol.estudiantes.length;
    if (!solicitudActual || solicitudActual.cantidad !== n || solicitudActual.guardada){
      solicitudActual = { id: nuevoUuid(), cantidad: n, folios: null, guardada: false };
    }
    if (folioFaltante && n !== 1){
      aviso("Un solo estudiante", `El N° ${folioFaltante} es de UNA ficha. Deja un solo estudiante en esta solicitud, o cancela el N° faltante (botón rojo arriba) para matricular de forma normal.`);
      return;
    }
    const r = folioFaltante
      ? await rpc("reservar_folio_faltante", { p_clave: tokenAdmin, p_solicitud: solicitudActual.id, p_folio: folioFaltante })
      : await rpc("reservar_folios", { p_clave: tokenInterno, p_solicitud: solicitudActual.id, p_cantidad: n });
    solicitudActual.folios = r.folios;
    const fecha = new Date().toLocaleString("es-CL");
    fichasActuales = fichasDeSolicitud(sol).map((f, i) => ({ folio: String(r.folios[i]), fechaRegistro: fecha, ...f }));
    fichaActual = fichasActuales[0];
    yaImprimio = false; matriculadoPor = "";
    renderMemos();
    mostrar("scr-memos");
  }catch(err){
    console.error("Folio:", err);
    aviso("No se pudo generar el número de ficha", "No fue posible pedir el folio a la base de datos. " + err.message);
  }finally{
    boton.disabled = false; boton.textContent = textoOriginal;
  }
}

/* ---------- Resumen de una solicitud con varios estudiantes ---------- */
function filaResumen(etiqueta, valor){
  return el("div", { class: "resumen-fila" }, el("b", { texto: etiqueta + ":" }), el("span", { texto: valor || "—" }));
}
function mostrarResumen(sol){
  solicitudPendiente = sol;
  const A = sol.apoderado;
  $("resumenApoderado").replaceChildren(el("div", { class: "resumen-card" },
    el("h3", { texto: "Apoderado titular (datos compartidos por todos los estudiantes)" }),
    filaResumen("Nombre", A.nombre), filaResumen("RUT", A.rut), filaResumen("Celular", A.celular),
    filaResumen("Correo (aquí llegará UN solo correo con todos los certificados)", A.correo || "No registrado: no se enviará correo"),
    filaResumen("Parentesco (general)", A.parentesco), sol.suplente ? filaResumen("Suplente", sol.suplente.nombre) : ""));
  const fichas = fichasDeSolicitud(sol), ns = bloques();
  $("resumenEstudiantes").replaceChildren(...sol.estudiantes.map((x, i) => {
    const E = x.estudiante, F = fichas[i];
    const pie = E.pie === "si" ? (E.pieDocumentacion === "si" ? "Documentación PIE entregada" : "Documentación PIE pendiente de entregar") : "No pertenece al PIE";
    return el("div", { class: "resumen-card" },
      el("h3", {}, el("span", { texto: `Estudiante ${i + 1}` }), document.createTextNode(E.nombre)),
      filaResumen("RUT", E.rut),
      el("div", { class: "resumen-fila" }, el("b", { texto: "Condición:" }), el("span", { class: "pill " + x.tipo, texto: x.tipo })),
      filaResumen("Curso 2027", (E.cursoMatricula || "No indicado") + (E.especialidad ? " — " + E.especialidad + (E.mencion ? " (" + E.mencion + ")" : "") : "")),
      x.tipo === "nuevo" ? filaResumen("Colegio de procedencia", E.procedencia) : "",
      x.tipo === "nuevo" && E.promedio8 ? filaResumen("Promedio de egreso de 8°", E.promedio8) : "",
      filaResumen("Parentesco con este estudiante", F.apoderado.parentesco),
      filaResumen("Documentos requeridos", `3 autorizaciones, compromiso del apoderado, consentimiento de datos, ficha de antecedentes y certificado PDF (se generan al continuar). ${pie}.`),
      el("div", { class: "resumen-fila" }, el("b", { texto: "Validación:" }), el("span", { class: "estado ok", texto: "✔ Campos obligatorios completos" })),
      el("div", { class: "resumen-acciones" }, el("button", { type: "button", class: "btn btn-ghost", texto: "✏️ Editar este estudiante", datos: { click: "editarEstudianteResumen", args: JSON.stringify([ns[i]]) } })));
  }));
  mostrar("scr-resumen");
}
function editarEstudianteResumen(n){
  mostrar("scr-form");
  const b = $("est" + n);
  if (b) b.scrollIntoView({ behavior: "smooth", block: "start" });
}
async function confirmarResumen(){
  if (!solicitudPendiente) return;
  await prepararDocumentos(solicitudPendiente, $("btnConfirmarResumen"));
}

/* ---------- Pre-matrícula (apoderados vía QR) ---------- */
async function guardarPrematricula(sol, btn){
  btn.disabled = true; btn.textContent = "Enviando…";
  try{
    // Un estudiante: formato de siempre. Varios: una sola solicitud con todos (un solo código).
    const datos = sol.estudiantes.length === 1 ? fichasDeSolicitud(sol)[0] : sol;
    // «_hp» es un campo trampa invisible: las personas lo dejan vacío, algunos robots lo llenan
    const codigo = await rpc("crear_prematricula", { p_datos: { ...datos, _hp: document.getElementById("sitio_web").value } });
    // 6 caracteres se muestran como XXX-XXX; los códigos antiguos de 4 dígitos se muestran igual
    document.getElementById("codigoGrande").textContent = /^[A-Z2-9]{6}$/.test(codigo) ? codigo.slice(0,3) + "-" + codigo.slice(3) : codigo;
    mostrar("scr-codigo");
  }catch(err){
    aviso("No se pudo enviar", err.message);
  }finally{
    btn.disabled = false; refrescarBotonEnviar();
  }
}

function abrirCargarCodigo(){
  document.getElementById("inputCodigo").value = "";
  abrir("ovCodigo");
  setTimeout(()=>document.getElementById("inputCodigo").focus(),100);
}
document.getElementById("inputCodigo").addEventListener("keydown",e=>{ if(e.key==="Enter") cargarPrematricula(); });

async function cargarPrematricula(){
  const codigo = document.getElementById("inputCodigo").value.trim().toUpperCase().replace(/[\s-]/g, "");
  if (!/^([0-9]{4}|[A-Z0-9]{6})$/.test(codigo)){ aviso("Código inválido","Escribe el código completo que trae el apoderado (4 dígitos o 6 caracteres)."); return; }
  const btn = document.getElementById("btnBuscarCodigo");
  btn.disabled = true; btn.textContent = "Buscando…";
  try{
    const datos = await rpc("cargar_prematricula", { p_clave: tokenInterno, p_codigo: codigo });
    if (!datos){ aviso("Código no encontrado", h`No existe una pre-matrícula con el código <b>${codigo}</b>. Verifica con el apoderado.`); return; }
    cerrar("ovCodigo");
    llenarFicha(datos);
    codigoPreCargado = codigo;
  }catch(err){
    aviso("Error al buscar", err.message);
  }finally{
    btn.disabled = false; btn.textContent = "Cargar datos";
  }
}

function setRadio(nombre, valor){
  if (!valor) return;
  const el = document.querySelector(`input[name="${nombre}"][value="${valor}"]`);
  if (el){ el.checked = true; }
}
// Una ficha de siempre o una solicitud con varios estudiantes → siempre { apoderado, suplente, estudiantes:[…] }
function normalizarSolicitud(d){
  if (Array.isArray(d.estudiantes)) return { apoderado: d.apoderado || {}, suplente: d.suplente || null, estudiantes: d.estudiantes.slice(0, MAX_ESTUDIANTES) };
  return { apoderado: d.apoderado || {}, suplente: d.suplente || null, estudiantes: [{ tipo: d.tipo, estudiante: d.estudiante || {} }] };
}
// Rellena los campos del estudiante n con los datos x = { tipo, estudiante, parentesco?, viveConEstudiante? }
function llenarEstudiante(n, x){
  const E = x.estudiante || {};
  const set = (c, val) => { ponerValor($(eid(n, c)), val); };
  fijarTipo(n, x.tipo);
  ponerNombrePersona(eid(n, "nombre").replace(/_nombre$/, ""), E); $(eid(n, "tieneSocial")).checked = !!E.nombreSocial; actualizarNombreSocial(n); set("nombreSocial", E.nombreSocial); set("rut", E.rut); set("fnac", fechaCL(E.fnac)); set("dir", E.direccion);
  set("comuna", E.comuna); set("nacionalidad", E.nacionalidad);
  set("cel", E.celular); set("mail", E.correo); set("obs", E.observaciones);
  if (x.tipo === "nuevo"){ set("procedencia", E.procedencia); set("prom8", E.promedio8); set("cursoNuevo", E.cursoMatricula); }
  else {
    const curso = (E.cursoMatricula || E.cursoAnterior || "").trim();
    const partes = curso.split(" ");
    const letra = partes.length>2 ? partes.pop() : "";
    set("cursoAnt", partes.join(" ")); actualizarEspecialidad(n); set("letraAnt", partes.join(" ") === "4° Medio" ? letra : "");
  }
  actualizarEspecialidad(n); set("especialidad", E.especialidad || ""); actualizarEspecialidad(n); set("mencion", E.mencion || "");
  const g = gname;
  setRadio(g(n,"rep"), E.repitencia); toggleSub(g(n,"rep")); set("repCurso", E.repCurso); set("repAnio", E.repAnio);
  setRadio(g(n,"pie"), E.pie); toggleSub(g(n,"pie")); set("pieDiag", E.pieDiagnostico); setRadio(g(n,"pieDoc"), E.pieDocumentacion);
  setRadio(g(n,"salud"), E.salud); toggleSub(g(n,"salud")); set("saludDet", E.saludDetalle); setRadio(g(n,"rel"), E.religion);
  if (n !== 1){ $(eid(n, "parentesco")).value = x.parentesco || ""; $(eid(n, "vive")).value = x.viveConEstudiante || ""; const v = $(`est${n}_vista`); if (v) v.textContent = E.nombre || ""; }
}
function llenarFicha(d, mensaje){
  const sol = normalizarSolicitud(d);
  iniciarFicha(sol.estudiantes[0].tipo);
  const set = (id,val)=>{ ponerValor(document.getElementById(id), val); };
  const A=sol.apoderado, S=sol.suplente;
  // estudiante 1 y los adicionales (si la pre-matrícula trae varios)
  for (let i = 1; i < sol.estudiantes.length; i++) crearBloqueEstudiante(proximoN++);
  const ns = bloques();
  sol.estudiantes.forEach((x, i) => llenarEstudiante(ns[i], x));
  ponerNombrePersona("a", A); set("a_rut",A.rut); set("a_edad",A.edad); set("a_dir",A.direccion);
  set("a_comuna",A.comuna); set("a_nacionalidad",A.nacionalidad);
  set("a_cel",A.celular); set("a_mail",A.correo);
  set("a_parentesco",A.parentesco); setRadio("a_vive",A.viveConEstudiante); set("a_nivel",A.nivelEducacional);
  set("a_laboral",A.situacionLaboral); actualizarLugarTrabajo(); setRadio("a_lugar",A.lugarTrabajo);
  { const E1 = (sol.estudiantes[0] || {}).estudiante || {};
    document.getElementById("e_viveApod").checked = A.viveConEstudiante === "si" && !!A.direccion && A.direccion === E1.direccion && A.comuna === E1.comuna; }
  setRadio("sup", S ? "si" : "no"); toggleSub("sup");
  if (S){
    ponerNombrePersona("s", S); set("s_rut",S.rut); set("s_edad",S.edad);
    set("s_dir",S.direccion); set("s_comuna",S.comuna); set("s_nacionalidad",S.nacionalidad);
    set("s_cel",S.celular); set("s_mail",S.correo); set("s_parentesco",S.parentesco); setRadio("s_vive",S.viveConEstudiante);
  }
  actualizarEtiquetas();
  aviso("Datos cargados", mensaje || (sol.estudiantes.length > 1
    ? `Se cargaron los datos de la pre-matrícula (${sol.estudiantes.length} estudiantes). Revísalos junto al apoderado antes de continuar.`
    : "Se cargaron los datos de la pre-matrícula. Revísalos junto al apoderado antes de generar los documentos."));
}

// Edita UNA matrícula (un estudiante). Sus hermanos de la misma solicitud no se tocan.
function editarMatricula(key){
  const r = registros.find(x => x._key === key);
  if (!r) return;
  llenarFicha(
    { tipo: r.tipo, estudiante: r.estudiante, apoderado: r.apoderado, suplente: r.suplente },
    "Se cargaron los datos de esta matrícula para editar. Corrige lo necesario y presiona «Guardar cambios»."
  );
  editandoKey = key;
  editandoCifrada = !!r._cifrada;
  editandoOriginal = { folio: r.folio, fechaRegistro: r.fechaRegistro };
  actualizarEtiquetas();
}

function mostrarQR(){
  const url = location.origin + location.pathname + "?apoderado";
  const box = document.getElementById("qrBox");
  box.replaceChildren();
  if (location.protocol === "file:"){
    box.append(el("p", { style: "font-size:.8rem;color:var(--error)", texto: "⚠️ Estás abriendo el archivo localmente. El QR funcionará cuando la página esté subida a internet (GitHub Pages)." }));
  } else {
    new QRCode(box, { text: url, width: 200, height: 200 });
  }
  const link = document.getElementById("qrUrl");
  link.textContent = url;
  link.href = url;
  abrir("ovQR");
}

function copiarLinkApoderado(){
  const url = document.getElementById("qrUrl").textContent;
  const btn = document.getElementById("btnCopiarLink");
  const marcarCopiado = () => { const t = btn.textContent; btn.textContent = "✅ Copiado"; setTimeout(()=>btn.textContent = t, 1800); };
  if (navigator.clipboard && window.isSecureContext){
    navigator.clipboard.writeText(url).then(marcarCopiado).catch(()=> aviso("No se pudo copiar", "Copia el link manualmente: " + url));
  } else {
    const tmp = document.createElement("textarea");
    tmp.value = url; tmp.style.position = "fixed"; tmp.style.opacity = "0";
    document.body.appendChild(tmp); tmp.select();
    try { document.execCommand("copy"); marcarCopiado(); }
    catch(e){ aviso("No se pudo copiar", "Copia el link manualmente: " + url); }
    document.body.removeChild(tmp);
  }
}

// Compromisos del apoderado: un solo texto para la pantalla, la hoja impresa y el PDF que va por correo
// Normas esenciales de convivencia (extracto del Reglamento Interno): reemplazan al «compromiso del apoderado». Las firman el apoderado y el estudiante.
const NORMAS = {"titulo": "NORMAS ESENCIALES DE CONVIVENCIA PARA ESTUDIANTES Y APODERADOS", "sub": "Extracto del Reglamento Interno y de Convivencia Educativa 2026–2030 · San Fernando", "secciones": [{"t": "1. Uso del uniforme y calzado (Arts. 104° a 109°)", "tabla": {"cab": ["Prenda", "Damas", "Varones"], "filas": [["Parte superior", "Polera blanca de piqué institucional con insignia bordada y chaqueta azul institucional.", "Polera blanca de piqué institucional con insignia bordada y chaqueta institucional."], ["Parte inferior", "Falda plomo con tablas; en otoño-invierno, pantalón azul marino. Calcetines azules o pantis azules de un solo color.", "Pantalón plomo."], ["Calzado", "Zapatos negros o zapatillas completamente negras. No se permiten detalles de color, terraplén, bototos, botines ni taco.", "Zapatos negros o zapatillas completamente negras, sin logotipos ni detalles de color."], ["Otoño-invierno", "Parka o soft shell azul marino; gorro (solo en espacios abiertos), bufanda y guantes azules de un solo color.", "Parka o soft shell azul marino; gorro (solo en espacios abiertos), bufanda y guantes azules de un solo color."]]}, "puntos": [{"t": "Uso correcto", "d": "uniforme completo, limpio y en buen estado durante toda la jornada y en actividades oficiales, sin combinarlo con prendas de otros colores o modelos. El gorro se retira al ingresar a salas, talleres y actos."}, {"t": "Educación Física", "d": "buzo azul institucional, polera deportiva oficial y zapatillas deportivas, solo los días de la asignatura o con autorización de Inspectoría General."}, {"t": "Garantías", "d": "el uniforme puede comprarse donde convenga al presupuesto familiar. Su incumplimiento no impide el ingreso ni se sanciona con suspensión o devolución al hogar; se aborda con diálogo formativo y comunicación al apoderado."}]}, {"t": "2. Presentación personal (Art. 110°)", "puntos": [{"t": "Aseo", "d": "higiene personal diaria; uñas cortas y limpias (damas, sin esmalte)."}, {"t": "Cabello y rostro", "d": "cabello limpio y tomado; sin tinturas de colores llamativos (rosado, azul, verde, rojo fuerte, blanco ni decolorado amarillo). Damas: maquillaje sutil. Varones: rasurado o afeitado."}, {"t": "Accesorios", "d": "no se permiten piercing ni expansiones dentro del establecimiento, ni jockey, collares a la vista, pulseras, aros grandes, anillos, gargantillas u otros accesorios que defina Inspectoría General."}]}, {"t": "3. Puntualidad, atrasos e inasistencias (Arts. 59°, 75° a 81°)", "intro": "El ingreso es desde las 07:30 horas y las clases comienzan a las 08:10 horas; todo ingreso posterior es atraso. El estudiante atrasado no es devuelto a su hogar: se registra y se autoriza su ingreso. Gestión por semestre:", "tabla": {"cab": ["N° de atrasos", "Acción"], "filas": [["3 atrasos", "Diálogo formativo con el estudiante y registro en la hoja de vida."], ["5 atrasos", "Comunicación escrita al apoderado y compromiso del estudiante."], ["7 atrasos", "Citación del apoderado por Inspectoría General y compromiso escrito."], ["10 o más", "Derivación a Orientación o equipo psicosocial; puede considerarse falta leve reiterada."]]}, "puntos": [{"t": "Inasistencias", "d": "el apoderado debe justificarlas al reintegro y a más tardar dentro de 48 horas; el certificado médico se entrega en Inspectoría General dentro de cinco días hábiles. Para ser promovido se exige a lo menos un 85% de asistencia."}, {"t": "Retiros", "d": "solo por el apoderado titular, el suplente o un adulto autorizado por escrito en la ficha de matrícula, con cédula de identidad y firma en Inspectoría General. No se aceptan retiros por teléfono, mensajes o correo, salvo casos excepcionales calificados por Inspectoría General."}]}, {"t": "4. Comportamiento dentro del establecimiento (Arts. 42°, 60°, 80°, 133° a 139°, 172° a 174°)", "puntos": [{"t": "Permanencia", "d": "una vez ingresado, el estudiante no puede salir sin autorización de Inspectoría General. En recreos debe permanecer en patios y espacios habilitados."}, {"t": "Clases", "d": "respetar las instrucciones de docentes y funcionarios, presentarse con materiales, no interrumpir la clase y no quedarse fuera del aula estando en el establecimiento (\"cimarra interna\")."}, {"t": "Celulares (Ley N° 21.801)", "d": "prohibido su uso durante toda la jornada, incluidos recreos y almuerzo; deben permanecer apagados o en silencio y guardados. Si no se cumple, el dispositivo se retira en sobre sellado y se devuelve al final de la jornada o, si se reitera, al apoderado."}, {"t": "Cuidado y seguridad", "d": "cuidar mobiliario, infraestructura y equipos; cumplir las normas de seguridad en talleres y laboratorios; no vender productos sin autorización. El apoderado responde por los daños que cause su pupilo."}, {"t": "Prohibiciones gravísimas", "d": "portar armas o réplicas; portar, consumir o distribuir drogas o alcohol, o presentarse bajo sus efectos; fumar o usar vaporizadores (falta grave); hurtar; falsificar documentos o justificativos."}]}, {"t": "5. Buen trato a toda la comunidad educativa (Arts. 42°, 44°, 45°, 139°, 156°, 173° y 174°)", "puntos": [{"t": "Estudiantes", "d": "deben tratar con dignidad y respeto, sin discriminar, a compañeros, docentes, asistentes y directivos, dentro y fuera del establecimiento y por cualquier medio, incluidas las redes sociales. Los insultos, garabatos dirigidos y burlas son faltas graves; la agresión física, el acoso o ciberacoso, las amenazas a funcionarios y grabar o difundir imágenes sin consentimiento son faltas gravísimas."}, {"t": "Apoderados", "d": "deben brindar trato respetuoso a todos los integrantes de la comunidad, presencialmente y en redes sociales; no intervenir directamente en conflictos entre estudiantes ni increpar a estudiantes o funcionarios, y canalizar sus inquietudes por las vías formales. Ante agresiones, amenazas o maltrato grave, la Dirección puede exigir el cambio de apoderado o restringir su ingreso, sin afectar la matrícula del estudiante."}, {"t": "Denuncias", "d": "toda situación de violencia, acoso o discriminación puede informarse de forma confidencial a cualquier funcionario, Inspectoría General, Convivencia Educativa o Dirección."}, {"t": "Medidas", "d": "son formativas y proporcionales, y van desde la amonestación y citación al apoderado hasta la condicionalidad, suspensión de hasta cinco días hábiles o, excepcionalmente, la cancelación de matrícula o expulsión, siempre con derecho a descargos y reconsideración."}]}], "toma": "Declaramos haber recibido y leído estas normas, y nos comprometemos a respetarlas y cumplirlas, sin perjuicio de las demás disposiciones del Reglamento Interno, disponible en el establecimiento."};
const COMPROMISO_REUNIONES = "Me comprometo además a asistir a las reuniones de apoderados y a las citaciones que el establecimiento me comunique durante el año escolar 2027.";
function textoTomaConocimiento(f){
  const A = f.apoderado, E = f.estudiante;
  return `${NORMAS.toma} ${COMPROMISO_REUNIONES} Estudiante: ${E.nombre}, RUT ${E.rut}, curso ${E.cursoMatricula || "por confirmar"}. Apoderado(a) titular: ${A.nombre}, RUT ${A.rut}.`;
}
function htmlNormas(f){
  const A = f.apoderado, E = f.estudiante;
  return h`<div class="normas"><p class="normas-sub">${NORMAS.sub}</p>${NORMAS.secciones.map(s => h`<h4>${s.t}</h4>${s.intro ? h`<p>${s.intro}</p>` : ""}${s.tabla ? h`<table class="normas-tabla"><thead><tr>${s.tabla.cab.map(c => h`<th>${c}</th>`)}</tr></thead><tbody>${s.tabla.filas.map(fila => h`<tr>${fila.map((c, k) => k === 0 ? h`<th>${c}</th>` : h`<td>${c}</td>`)}</tr>`)}</tbody></table>` : ""}${s.puntos.length ? h`<ul>${s.puntos.map(p => h`<li><b>${p.t}:</b> ${p.d}</li>`)}</ul>` : ""}`)}<p class="normas-toma"><b>TOMA DE CONOCIMIENTO.</b> ${NORMAS.toma} ${COMPROMISO_REUNIONES}<br>Estudiante: <b>${E.nombre}</b> · RUT <b>${E.rut}</b> · Curso: <b>${E.cursoMatricula || "por confirmar"}</b> · Apoderado(a): <b>${A.nombre}</b> · RUT <b>${A.rut}</b></p></div>`;
}

// Consentimiento para el tratamiento de datos personales (pantalla, hoja impresa y PDF del correo usan el mismo texto)
const CONSENTIMIENTO_PUNTOS = [
  { t:"Responsable y finalidad.", d:`Los datos serán tratados por el ${NOMBRE_COLEGIO} únicamente para gestionar el proceso de matrícula 2027, cumplir sus fines educativos y las obligaciones que la normativa educacional le impone.` },
  { t:"Veracidad.", d:"Declaro que los datos entregados son verídicos y me comprometo a informar cualquier cambio." },
  { t:"Uso interno y comunicación.", d:"Los datos son de uso interno del establecimiento y solo los conoce el personal autorizado. No se entregarán a terceros, salvo a organismos públicos cuando la ley lo exija (por ejemplo, el Ministerio de Educación) y a los proveedores tecnológicos que alojan el sistema y envían el correo, bajo medidas de seguridad." },
  { t:"Seguridad y conservación.", d:"Los datos se resguardan con medidas de seguridad técnicas y organizativas" + (cifradoActivo() ? " (las matrículas se guardan cifradas)" : "") + " y se conservarán mientras el estudiante esté matriculado y durante los plazos que exija la normativa." },
  { t:"Mis derechos.", d:`Puedo solicitar acceso, rectificación, supresión u oposición al tratamiento de los datos, en los casos que la ley lo permite, escribiendo a ${CONTACTO_COLEGIO.correo} o en ${CONTACTO_COLEGIO.direccion}.` }
];
const TEXTO_SENSIBLES = "Datos de salud y apoyo educativo. Autorizo expresamente el tratamiento de los datos de salud y/o diagnóstico del estudiante informados en la ficha, con la única finalidad de brindar apoyo educativo y resguardar su bienestar. El diagnóstico o detalle se imprime en la ficha y no se guarda en este sistema.";
const TEXTO_CIERRE_CONSENTIMIENTO = "Declaro haber leído y comprendido este documento y el Aviso de privacidad del establecimiento, y lo firmo de manera voluntaria.";
function tieneDatosSensibles(f){ return f.estudiante.pie === "si" || f.estudiante.salud === "si"; }
function textoIntroConsentimiento(f){
  const A = f.apoderado, E = f.estudiante;
  return `Yo, ${A.nombre}, RUT ${A.rut}, apoderado(a) titular del(la) estudiante ${E.nombre}, RUT ${E.rut}, declaro haber sido informado(a) sobre el tratamiento de los datos personales de mi pupilo(a) y de los míos, y manifiesto lo siguiente:`;
}

function textosMemos(f){
  const A = f.apoderado, E = f.estudiante;
  const hoy = new Date().toLocaleDateString("es-CL",{day:"numeric",month:"long",year:"numeric"});
  return [
    { titulo:"Autorización de uso de imagen",
      cuerpo:h`Yo, <b>${A.nombre}</b>, RUT <b>${A.rut}</b>, en mi calidad de apoderado(a) titular del(la) estudiante <b>${E.nombre}</b>, RUT <b>${E.rut}</b>, autorizo expresamente al <b>${NOMBRE_COLEGIO}</b> a captar, utilizar y difundir la imagen de mi pupilo(a) en fotografías y registros audiovisuales tomados en el contexto de actividades académicas, deportivas, culturales y extraprogramáticas del establecimiento, para ser publicados en medios institucionales tales como la página web oficial, redes sociales, murales, boletines y material de difusión educativa.<br><br>Esta autorización se otorga de manera gratuita y voluntaria, exclusivamente con fines educativos e institucionales, y tendrá vigencia durante el año escolar 2027. Declaro conocer que puedo revocarla en cualquier momento mediante comunicación escrita dirigida a la Dirección del establecimiento.` },
    { titulo:"Aceptación del Reglamento Interno",
      cuerpo:h`Yo, <b>${A.nombre}</b>, RUT <b>${A.rut}</b>, apoderado(a) titular del(la) estudiante <b>${E.nombre}</b>, RUT <b>${E.rut}</b>, declaro haber tomado conocimiento del <b>Reglamento Interno y de Convivencia Escolar</b> del <b>${NOMBRE_COLEGIO}</b>, disponible en el establecimiento y en sus medios oficiales, y manifiesto mi plena conformidad y adhesión a sus normas, protocolos, derechos y deberes.<br><br>Me comprometo, junto a mi pupilo(a), a respetar y cumplir sus disposiciones durante el año escolar 2027, colaborando con el establecimiento en la formación integral del(la) estudiante y en la sana convivencia de la comunidad educativa.` },
    { titulo:"Autorización de salidas pedagógicas",
      cuerpo:h`Yo, <b>${A.nombre}</b>, RUT <b>${A.rut}</b>, apoderado(a) titular del(la) estudiante <b>${E.nombre}</b>, RUT <b>${E.rut}</b>, autorizo a mi pupilo(a) a participar en las <b>salidas pedagógicas</b> organizadas por el <b>${NOMBRE_COLEGIO}</b> durante el año escolar 2027, dentro y fuera de la comuna, siempre que estas cuenten con la supervisión de docentes y/o asistentes de la educación del establecimiento y se realicen en el marco de los objetivos de aprendizaje del plan de estudios.<br><br>Declaro que seré oportunamente informado(a) de cada salida (fecha, lugar y horario) a través de los canales oficiales del establecimiento.` },
    { titulo:"Normas esenciales de convivencia", compacto:true, clase:"memo-normas", cuerpo:htmlNormas(f),
      firmaDoble:h`<div class="firma-doble"><div class="firma"><span class="linea-firma">${A.nombre} — RUT ${A.rut}<br>Firma del apoderado(a) titular</span></div><div class="firma"><span class="linea-firma">${E.nombre} — RUT ${E.rut}<br>Firma del estudiante</span></div></div>` },
    { titulo:"Consentimiento para el tratamiento de datos personales", compacto:true,
      cuerpo:h`${textoIntroConsentimiento(f)}<ol class="compromisos">${CONSENTIMIENTO_PUNTOS.map(c => h`<li><b>${c.t}</b> ${c.d}</li>`)}</ol>${tieneDatosSensibles(f) ? h`<p><b>Datos de salud y apoyo educativo.</b> ${TEXTO_SENSIBLES.replace("Datos de salud y apoyo educativo. ", "")}</p>` : ""}<p>${TEXTO_CIERRE_CONSENTIMIENTO}</p>` }
  ].map(m=>({...m, fecha:`San Fernando, ${hoy}.`,
    firma:h`${A.nombre} — RUT ${A.rut}<br>Firma del apoderado(a) titular`}));
}

function filaDato(label, valor){
  return h`<div class="dato"><span class="label">${label}</span><span class="valor">${valor || "—"}</span></div>`;
}

function calcularEdad(fechaNacimiento){
  if (!fechaNacimiento) return "";
  const nac = new Date(fechaNacimiento);
  if (isNaN(nac)) return "";
  const hoy = new Date();
  let edad = hoy.getFullYear() - nac.getFullYear();
  const aunNoCumple = (hoy.getMonth() < nac.getMonth()) ||
    (hoy.getMonth() === nac.getMonth() && hoy.getDate() < nac.getDate());
  if (aunNoCumple) edad--;
  return edad >= 0 ? `${edad} años` : "";
}

function fichaAntecedentesInterior(f){
  const E = f.estudiante, A = f.apoderado, S = f.suplente;
  const filaEsp = E.especialidad ? h`${filaDato("Especialidad", E.especialidad)}${E.mencion ? filaDato("Mención", E.mencion) : ""}` : "";
  const cursoOProcedencia = f.tipo==="antiguo"
    ? h`${filaDato("Curso 2027", E.cursoMatricula || E.cursoAnterior || "—")}${filaEsp}`
    : h`${filaDato("Colegio de procedencia", E.procedencia)}${E.promedio8 ? filaDato("Promedio de egreso de 8° básico", E.promedio8) : ""}${E.cursoMatricula ? filaDato("Curso 2027", E.cursoMatricula) : ""}${filaEsp}`;
  return h`
    <h2 class="ficha-h2">Ficha de Antecedentes del Estudiante</h2>
    <div class="ficha-top">
      <div class="ficha-datos">
        ${filaDato("Fecha de matrícula", f.fechaRegistro)}
        ${filaDato("Nombre del estudiante", E.nombre)}
        ${E.nombreSocial ? filaDato("Nombre social", E.nombreSocial) : ""}
        ${filaDato("RUT", E.rut)}
        ${filaDato("Fecha de nacimiento", fechaCL(E.fnac))}
        ${filaDato("Edad", calcularEdad(E.fnac))}
        ${filaDato("Tipo de estudiante", f.tipo==="nuevo" ? "Nuevo" : "Antiguo")}
        ${filaDato("Dirección", E.direccion)}
        ${filaDato("Comuna", E.comuna)}
        ${filaDato("Nacionalidad", E.nacionalidad)}
        ${filaDato("Celular", E.celular)}
        ${filaDato("Correo", E.correo)}
        ${cursoOProcedencia}
      </div>
      <div class="ficha-foto">Foto carnet</div>
    </div>
    <h3 class="ficha-subtitulo">Salud e integración</h3>
    <div class="ficha-datos">
      ${filaDato("Programa de Integración (PIE)", E.pie==="si" ? "Sí" : E.pie==="no" ? "No" : "")}
      ${E.pie==="si" ? h`${filaDato("Documentación PIE", E.pieDocumentacion==="si" ? "Entregada" : "Pendiente de entregar")}${filaDato("Diagnóstico", E.pieDiagnostico || "No se guarda en el sistema")}` : ""}
      ${filaDato("Problema de salud", E.salud==="si" ? "Sí" : E.salud==="no" ? "No" : "")}
      ${E.salud==="si" ? filaDato("Detalle de salud", E.saludDetalle || "No se guarda en el sistema") : ""}
      ${filaDato("Opta por religión (asignatura)", E.religion==="si" ? "Sí" : E.religion==="no" ? "No" : "")}
    </div>
    <h3 class="ficha-subtitulo">Apoderado titular</h3>
    <div class="ficha-datos">
      ${filaDato("Nombre", A.nombre)}
      ${filaDato("RUT", A.rut)}
      ${filaDato("Edad", A.edad ? A.edad+" años" : "")}
      ${filaDato("Dirección", A.direccion)}
      ${filaDato("Comuna", A.comuna)}
      ${filaDato("Nacionalidad", A.nacionalidad)}
      ${filaDato("Celular", A.celular)}
      ${filaDato("Correo", A.correo)}
      ${filaDato("Parentesco", A.parentesco)}
      ${filaDato("Vive con el estudiante", A.viveConEstudiante==="si" ? "Sí" : A.viveConEstudiante==="no" ? "No" : "")}
      ${filaDato("Último nivel educacional", A.nivelEducacional)}
      ${filaDato("Situación laboral", A.situacionLaboral)}
      ${A.lugarTrabajo ? filaDato("Dónde trabaja", A.lugarTrabajo) : ""}
    </div>
    ${S ? h`
    <h3 class="ficha-subtitulo">Apoderado suplente</h3>
    <div class="ficha-datos">
      ${filaDato("Nombre", S.nombre)}
      ${filaDato("RUT", S.rut)}
      ${filaDato("Edad", S.edad ? S.edad+" años" : "")}
      ${filaDato("Dirección", S.direccion)}
      ${filaDato("Comuna", S.comuna)}
      ${filaDato("Nacionalidad", S.nacionalidad)}
      ${filaDato("Celular", S.celular)}
      ${filaDato("Correo", S.correo)}
      ${filaDato("Parentesco", S.parentesco)}
      ${filaDato("Vive con el estudiante", S.viveConEstudiante==="si" ? "Sí" : S.viveConEstudiante==="no" ? "No" : "")}
    </div>` : ""}
    <div class="firma-doble">
      <div class="firma"><span class="linea-firma">${A.nombre} — RUT ${A.rut}<br>Firma del apoderado(a) titular</span></div>
      ${S ? h`<div class="firma"><span class="linea-firma">${S.nombre} — RUT ${S.rut}<br>Firma del apoderado(a) suplente</span></div>` : ""}
    </div>
    ${matriculadoPor ? h`<div class="firma-doble"><div class="firma"><span class="linea-firma">${matriculadoPor}<br>Firma de quien realizó la matrícula</span></div></div>` : ""}`;
}

// Documentos en pantalla de UN estudiante (3 autorizaciones + ficha de antecedentes)
function htmlMemosPantalla(f){
  const memos = textosMemos(f);
  return h`${memos.map(m => h`
    <div class="memo-card">
      <h3>${m.titulo}</h3>
      <div>${m.cuerpo}</div>
      <p style="margin-top:16px">${m.fecha}</p>
      ${m.firmaDoble || h`<div class="firma"><span class="linea-firma">${m.firma}</span></div>`}
    </div>`)}<div class="memo-card">${fichaAntecedentesInterior(f)}</div>`;
}
// Hojas de impresión de UN estudiante
function htmlMemosImpresion(f){
  const memos = textosMemos(f);
  return h`${memos.map(m => h`
    <div class="print-memo${m.compacto ? " memo-compacto" : ""}${m.clase ? " " + m.clase : ""}">
      <div class="encabezado">
        <div class="colegio">${NOMBRE_COLEGIO}</div>
        <div class="sub">Proceso de Matrícula 2027 — Ficha ${f.folio}</div>
      </div>
      <h2>${m.titulo}</h2>
      <div class="cuerpo">${m.cuerpo}</div>
      <p class="fecha">${m.fecha}</p>
      ${m.firmaDoble || h`<div class="firma"><span class="linea-firma">${m.firma}</span></div>`}
      <div class="pie-pagina">
        <img src="${LOGO_SRC}" alt="Logo">
        <div class="pie-texto">${NOMBRE_COLEGIO}<br>Proceso de Matrícula 2027 — Ficha ${f.folio}</div>
      </div>
    </div>`)}${htmlFichaImpresa(f)}`;
}
function renderMemos(){
  const fichas = fichasActuales;
  const varios = fichas.length > 1;
  document.getElementById("memosPantalla").innerHTML = String(h`${fichas.map((f, i) => h`${varios ? h`<h3 class="resumen-card" style="padding:12px 18px"><span class="sol-chip">Estudiante ${i + 1} de ${fichas.length}</span> ${f.estudiante.nombre} — Ficha ${f.folio}</h3>` : ""}${htmlMemosPantalla(f)}`)}`);
  document.getElementById("printArea").innerHTML = String(h`${fichas.map(f => htmlMemosImpresion(f))}`);
}

// Hoja impresa de la «Ficha de antecedentes del estudiante» (se usa al generar los documentos
// y al reimprimir una matrícula desde el panel)
function htmlFichaImpresa(f){
  return h`
    <div class="print-memo ficha-print">
      <div class="encabezado encabezado-ficha">
        <img src="${LOGO_SRC}" alt="Logo">
        <div>
          <div class="colegio">${NOMBRE_COLEGIO}</div>
          <div class="sub">Proceso de Matrícula 2027 — Ficha ${f.folio}${f.registradaEn ? h` · Registrada en el sistema el ${f.registradaEn}` : ""}</div>
        </div>
      </div>
      ${fichaAntecedentesInterior(f)}
      <div class="pie-pagina">
        <img src="${LOGO_SRC}" alt="Logo">
        <div class="pie-texto">${NOMBRE_COLEGIO}<br>Proceso de Matrícula 2027 — Ficha ${f.folio}</div>
      </div>
    </div>`;
}

// Nombre de la persona que realizó la matrícula: se pide antes de imprimir y sale en la ficha (no se guarda en la base)
let matriculadoPor = "";
let imprimiendo = false;
async function imprimirMemos(){
  if (!matriculadoPor){
    document.getElementById("inMatriculador").value = "";
    document.getElementById("errMatriculador").textContent = "";
    abrir("ovMatriculador");
    setTimeout(()=>document.getElementById("inMatriculador").focus(), 100);
    return;
  }
  if (imprimiendo) return;                                   // doble clic
  imprimiendo = true;
  const botones = document.querySelectorAll('[data-click="imprimirMemos"]');
  botones.forEach(b => { b.disabled = true; });
  try{
    // Primero se GUARDA la matrícula; solo si el guardado resulta bien se imprime. Así no puede haber papel sin registro.
    try{ await guardarSolicitudActual(); }
    catch(err){
      console.error("Guardar antes de imprimir:", err);
      aviso("NO se imprimió: la matrícula no se pudo guardar", (err && err.message ? err.message + " " : "") + "No se entregó ningún papel. Revisa la conexión e inténtalo de nuevo con «Imprimir documentos».");
      return;
    }
    renderMemos();                                            // vuelve a armar las hojas: la ficha ahora dice «Registrada en el sistema»
    window.print();
    yaImprimio = true;
    setTimeout(()=>abrir("ovFirma"), 400);
  } finally {
    imprimiendo = false; botones.forEach(b => { b.disabled = false; });
  }
}

// Una página de documento con logo, título, texto numerado, firma y pie (la usan el compromiso y el consentimiento)
function agregarPaginaDocumento(doc, f, d){
  const ancho = doc.internal.pageSize.getWidth();
  const A = f.apoderado, lh = d.tam * 0.5;
  const hoy = new Date().toLocaleDateString("es-CL", { day:"numeric", month:"long", year:"numeric" });
  doc.addPage();
  doc.addImage(LOGO_IMG, "PNG", (ancho-20)/2, 14, 20, 27.1);
  doc.setFont("helvetica", "bold"); doc.setFontSize(11); doc.setTextColor(0);
  doc.text(NOMBRE_COLEGIO, ancho/2, 49, { align: "center", maxWidth: ancho-40 });
  doc.setFontSize(d.titulo.length > 40 ? 12 : 15);
  doc.text(d.titulo, ancho/2, 58, { align: "center", maxWidth: ancho-30 });
  doc.setFont("helvetica", "normal"); doc.setFontSize(d.tam);
  let y = 70;
  const parrafo = (txt, x, w) => { const lin = doc.splitTextToSize(txt, w); doc.text(lin, x, y); y += lin.length*lh + 2.5; };
  parrafo(d.intro, 20, ancho-40);
  d.items.forEach((c, i) => parrafo(`${i+1}. ${c.t} ${c.d}`, 25, ancho-50));
  if (d.extra) parrafo(d.extra, 20, ancho-40);
  parrafo(d.cierre, 20, ancho-40);
  y += 4;
  doc.text(`San Fernando, ${hoy}.`, 20, y); y += 24;
  doc.line(20, y, 100, y);
  doc.setFontSize(9);
  doc.text(`${A.nombre} - RUT ${A.rut}`, 20, y+5, { maxWidth: 90 });
  doc.text("Firma del apoderado(a) titular", 20, y+10);
  doc.setTextColor(120);
  doc.text(`Ficha de matrícula ${f.folio}. Copia informativa del documento que se firma en el establecimiento.`, ancho/2, 275, { align:"center", maxWidth: ancho-30 });
  doc.setTextColor(0);
}

/* ---------- Comprobante de matrícula en PDF (para adjuntar al correo) ---------- */
// soloCertificado: el PDF que se descarga/imprime lleva únicamente el certificado (1 hoja); el que se adjunta al correo lleva además las normas y el consentimiento
function generarComprobantePDFBase64(f, soloCertificado){
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ unit: "mm", format: "letter", compress: true });   // compress: sin esto jsPDF 4.x triplica el tamaño
  const E = f.estudiante, A = f.apoderado;
  const ancho = doc.internal.pageSize.getWidth();

  doc.addImage(LOGO_IMG, "PNG", (ancho-20)/2, 16, 20, 27.1);

  doc.setFont("helvetica", "bold");
  doc.setFontSize(11);
  doc.text(NOMBRE_COLEGIO, ancho/2, 52, { align: "center", maxWidth: ancho-40 });

  doc.setFontSize(16);
  doc.text("CERTIFICADO DE MATRÍCULA", ancho/2, 64, { align: "center" });

  const cursoTxt = f.tipo === "antiguo"
    ? `en el curso ${E.cursoMatricula || E.cursoAnterior || "—"}`
    : `proveniente del establecimiento ${E.procedencia || "—"}` + (E.cursoMatricula ? `, para cursar ${E.cursoMatricula}` : "");
  const cuerpo =
`Se certifica que con fecha ${f.fechaRegistro}, el/la estudiante ${E.nombre}, RUT ${E.rut}, `+
`fue matriculado(a) en el Instituto Comercial Alberto Valenzuela Llanos de San Fernando, `+
`para el año escolar 2027, ${cursoTxt}, quedando bajo la responsabilidad de su apoderado(a) `+
`titular ${A.nombre}, RUT ${A.rut}.`;

  doc.setFont("helvetica", "normal");
  doc.setFontSize(11);
  const lineas = doc.splitTextToSize(cuerpo, ancho-40);
  doc.text(lineas, 20, 80);

  const yFolio = 80 + lineas.length*6 + 14;
  doc.setFontSize(10);
  doc.text(`Ficha de matrícula: ${f.folio}`, 20, yFolio);
  const hoy = new Date().toLocaleDateString("es-CL", { day:"numeric", month:"long", year:"numeric" });
  doc.text(`San Fernando, ${hoy}.`, 20, yFolio+8);

  doc.setFontSize(9);
  doc.setTextColor(120);
  doc.text("Este certificado acredita el registro de la matrícula en el sistema del establecimiento.", ancho/2, 275, { align:"center", maxWidth: ancho-30 });

  if (soloCertificado) return doc.output("datauristring").split(",")[1];

  // Página 2: normas de convivencia (toma de conocimiento) · Página 3: consentimiento de datos (mismo texto que las hojas impresas; esta copia llega por correo)
  agregarPaginaDocumento(doc, f, { titulo: "NORMAS ESENCIALES DE CONVIVENCIA", intro: textoTomaConocimiento(f), items: [], extra: "El texto completo de las Normas Esenciales de Convivencia (extracto del Reglamento Interno) se entrega impreso en el establecimiento y está disponible allí.", cierre: "", tam: 11 });
  agregarPaginaDocumento(doc, f, { titulo: "CONSENTIMIENTO PARA EL TRATAMIENTO DE DATOS PERSONALES", intro: textoIntroConsentimiento(f), items: CONSENTIMIENTO_PUNTOS,
    extra: tieneDatosSensibles(f) ? TEXTO_SENSIBLES : "", cierre: TEXTO_CIERRE_CONSENTIMIENTO, tam: 9.5 });

  return doc.output("datauristring").split(",")[1];
}

/* ---------- Finalizar: guardar + correo ---------- */
// Mensajes para el personal según la respuesta del script de correo (apps-script/Code.gs)
const ERRORES_CORREO = {
  sesion_invalida: "La sesión venció. Cierra el acceso, vuelve a ingresar y reintenta el envío.",
  solicitud_invalida: "La solicitud no es válida.",
  certificados_invalidos: "Los certificados PDF no tienen el formato esperado.",
  demasiados_certificados: "Hay más certificados que el máximo permitido por correo.",
  pdf_invalido: "Uno de los certificados PDF no es un archivo válido.",
  pdf_demasiado_grande: "Un certificado PDF supera el tamaño permitido.",
  adjuntos_excedidos: "Los certificados superan el tamaño total permitido para un solo correo.",
  certificados_no_coinciden: "Los certificados no coinciden con las matrículas guardadas de la solicitud.",
  limite_diario: "Se alcanzó el límite de correos del día. Reintenta mañana.",
  limite_destinatario: "Ya se enviaron los correos permitidos hoy a esa dirección. Reintenta mañana.",
  destinatario_no_autorizado: "El destinatario no está autorizado en este entorno de pruebas.",
  correo_invalido: "El correo del apoderado no es válido. Corrígelo desde el panel y reintenta.",
  en_proceso: "Ya hay un envío en curso para esta solicitud. Espera unos minutos y reintenta.",
  demasiados_reintentos: "Se alcanzó el máximo de reintentos para esta solicitud. Avisa a la administración.",
  servicio_no_disponible: "El servicio de matrículas no respondió. Reintenta en unos minutos.",
  envio_fallido: "El servicio de correo no pudo enviar el mensaje. Reintenta en unos minutos.",
  sin_correo: "El apoderado no registró correo.",
  configuracion: "El envío de correos no está bien configurado. Avisa a la administración.",
  solicitud_no_guardada: "La solicitud aún no está guardada."
};

// Genera un certificado PDF por estudiante y envía UN solo correo con todos. Las matrículas ya están guardadas:
// si algo falla aquí NO se pierde nada y se puede reintentar sin duplicar (la solicitud lleva su identificador).
async function enviarCorreoSolicitud(solicitudId, fichas, token, cifrada, reenvio){
  const correo = fichas[0].apoderado.correo;
  const n = fichas.length;
  if (!correo) return { estado: "sin_correo", msg: "El apoderado no registró correo, por lo que no se envió comprobante por email." };
  if (!correoListo) return { estado: "no_configurado", msg: "Los datos se guardaron. El envío automático de correos no está configurado todavía." };
  // 1) un PDF independiente por estudiante; si falla uno, no se envía ninguno
  let certificados;
  try{
    certificados = fichas.map(f => ({ folio: String(f.folio), pdfBase64: generarComprobantePDFBase64(f) }));
  }catch(err){
    console.error("Comprobante PDF:", err);
    return { estado: "pdf", reintentable: true, msg: "Las matrículas se guardaron, pero no se pudo generar uno de los certificados PDF. No se envió ningún correo. Puedes reintentar el envío." };
  }
  // 2) tamaños comprobados ANTES de enviar
  const total = certificados.reduce((a, c) => a + c.pdfBase64.length, 0);
  if (certificados.some(c => c.pdfBase64.length > MAX_PDF_BASE64) || total > MAX_TOTAL_BASE64){
    return { estado: "tamano", msg: "Las matrículas se guardaron, pero los certificados superan el tamaño permitido para un correo. No se envió ninguno. Avisa a la administración." };
  }
  // 2b) matrículas cifradas: la base no puede leerlas, así que se le deja el paquete TEMPORAL con los datos del correo (se borra al enviarse)
  if (cifrada){
    try{
      const p = await rpc("preparar_correo", { p_clave: token, p_solicitud: solicitudId, p_paquete: paqueteCorreo(fichas) });
      if (p && p.ya_enviado) return { estado: "enviado", msg: "El correo de esta solicitud ya se había enviado antes; no se repitió. Destinatario: " + correo + "." };
    }catch(err){
      return { estado: "error", reintentable: true, msg: "Las matrículas se guardaron, pero no se pudieron preparar los datos del correo: " + err.message + " Puedes reintentar sin duplicar nada." };
    }
  }
  // 3) envío (el script comprueba la sesión, las matrículas guardadas y los límites)
  try{
    const resp = await fetch(APPS_SCRIPT_URL, { method: "POST", body: JSON.stringify(reenvio ? { token, solicitudId, certificados, reenvio: true } : { token, solicitudId, certificados }) });
    const data = await resp.json();
    if (data.ok){
      return { estado: "enviado", msg: data.ya_enviado
        ? "El correo de esta solicitud ya se había enviado antes; no se repitió. Destinatario: " + correo + "."
        : n > 1 ? `Se envió UN correo con los ${n} certificados de matrícula (PDF adjuntos) al correo ${correo}.`
                : "Se envió el certificado de matrícula (con PDF adjunto) al correo " + correo + "." };
    }
    if (data.error === "ya_enviado") return { estado: "enviado", msg: "El correo de esta solicitud ya se había enviado antes; no se repitió. Destinatario: " + correo + "." };
    console.error("Correo:", data.error);
    return { estado: "error", reintentable: true, msg: "Las matrículas se guardaron, pero el correo NO se envió. " + (ERRORES_CORREO[data.error] || "Ocurrió un problema con el envío.") + " Puedes reintentar sin duplicar nada." };
  }catch(err){
    console.error(err);
    return { estado: "error", reintentable: true, msg: "Las matrículas se guardaron, pero el correo NO se envió (no hubo respuesta del servicio de correo). Puedes reintentar sin duplicar nada." };
  }
}

function confirmarMatriculador(){
  const nombre = document.getElementById("inMatriculador").value.trim().replace(/\s+/g, " ");
  if (nombre.length < 3){ document.getElementById("errMatriculador").textContent = "Escribe el nombre de quien realizó la matrícula."; return; }
  matriculadoPor = nombre;
  cerrar("ovMatriculador");
  imprimirMemos();
}

// Guarda la solicitud (todas las matrículas o ninguna). Con el mismo id de solicitud un reintento devuelve lo ya guardado.
// Se llama al IMPRIMIR: si no se puede guardar, no se imprime nada. Es seguro llamarla más de una vez.
async function guardarSolicitudActual(){
  if (solicitudActual.guardada && solicitudActual.resultadoGuardado) return solicitudActual.resultadoGuardado;
  const cifrar = cifradoActivo();
  const aGuardar = fichasActuales.map(sinDetalleSensible);          // el diagnóstico/detalle de salud ya salió impreso; no se guarda
  const guardado = cifrar
    ? await rpc("guardar_solicitud_cifrada", { p_clave: tokenInterno, p_solicitud: solicitudActual.id, p_matriculas: await matriculasCifradas(solicitudActual, aGuardar), p_paquete: paqueteCorreo(fichasActuales) })
    : await rpc("guardar_solicitud", { p_clave: tokenInterno, p_solicitud: solicitudActual.id, p_fichas: aGuardar });
  solicitudActual.guardada = true; solicitudActual.resultadoGuardado = guardado;
  if (folioFaltante){ folioFaltante = null; pintarFolioFaltante(); }       // el N° faltante ya quedó ocupado
  const cuando = new Date().toLocaleString("es-CL");
  fichasActuales.forEach(f => { f.registradaEn = cuando; });          // la ficha impresa dice «Registrada en el sistema el…»
  solicitudGuardada = { id: solicitudActual.id, fichas: fichasActuales.slice(), cifrada: cifrar };
  return guardado;
}

// «Ding dong» sin voz (dos notas) para llamar la atención; si el navegador no permite audio, simplemente no suena
function dingDong(){
  try{
    const Ctx = window.AudioContext || window.webkitAudioContext; if (!Ctx) return;
    const ctx = new Ctx(), t0 = ctx.currentTime;
    [[659.25, 0], [523.25, 0.55]].forEach(([f, d]) => {       // mi y do: «ding… dong»
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = "sine"; o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, t0 + d); g.gain.exponentialRampToValueAtTime(0.5, t0 + d + 0.03); g.gain.exponentialRampToValueAtTime(0.0001, t0 + d + 1.2);
      o.connect(g); g.connect(ctx.destination); o.start(t0 + d); o.stop(t0 + d + 1.25);
    });
    setTimeout(() => { try{ ctx.close(); }catch(e){} }, 2200);
  }catch(e){ /* sin sonido */ }
}
// Al pulsar «Finalizar»: primero el recordatorio rojo (con «ding dong»); recién al confirmarlo se finaliza
function pedirFinalizar(){
  document.getElementById("recFolio").textContent = (fichasActuales || []).map(f => "N° " + f.folio).join(" y ");
  abrir("ovRecordatorio"); dingDong();
}

async function finalizarMatricula(){
  if (finalizando) return;                                   // doble clic
  cerrar("ovRecordatorio");
  const btn = document.getElementById("btnFinalizar");
  finalizando = true; btn.disabled = true; btn.textContent = "Guardando…";
  try{
    const guardado = await guardarSolicitudActual();          // normalmente ya se guardó al imprimir
    if (!solicitudActual.boxAvisado){ solicitudActual.boxAvisado = true; boxPorTerminar = true; }   // el box pasa a DISPONIBLE (y recibe el siguiente número) recién al volver al menú principal

    // Si venía de una pre-matrícula, eliminarla (el código ya se usó)
    if (codigoPreCargado){
      try{ await rpc("eliminar_prematricula", { p_clave: tokenInterno, p_codigo: codigoPreCargado }); }catch(e){ console.error(e); }
      codigoPreCargado = null;
    }

    const resultado = await enviarCorreoSolicitud(solicitudGuardada.id, solicitudGuardada.fichas, tokenInterno, solicitudGuardada.cifrada);
    mostrarFinal(resultado, guardado);
  }catch(err){
    aviso("No se pudo guardar", err.message);
  }finally{
    finalizando = false; btn.disabled=false; btn.textContent="Finalizar ✓";
  }
}

function listaFolios(fichas){
  const f = fichas.map(x => x.folio);
  return f.length === 1 ? f[0] : f.slice(0, -1).join(", ") + " y " + f[f.length - 1];
}
function mostrarFinal(resultado, guardado){
  const fichas = solicitudGuardada.fichas;
  document.getElementById("folioTxt").textContent = (fichas.length > 1 ? "Fichas " : "Ficha ") + listaFolios(fichas);
  document.getElementById("doneLista").replaceChildren(...(fichas.length > 1 ? fichas.map((f, i) =>
    el("div", { class: "resumen-card" },
      el("h3", {}, el("span", { texto: `Estudiante ${i + 1}` }), document.createTextNode(f.estudiante.nombre)),
      filaResumen("Ficha", f.folio), filaResumen("Curso 2027", f.estudiante.cursoMatricula || "No indicado"),
      filaResumen("Condición", f.tipo === "antiguo" ? "Estudiante antiguo" : "Estudiante nuevo"),
      el("div", { class: "resumen-fila" }, el("b", { texto: "Matrícula:" }), el("span", { class: "estado ok", texto: "Guardada" }),
        el("b", { texto: "Certificado:" }), el("span", { class: "estado " + (resultado.estado === "enviado" ? "ok" : "pend"), texto: resultado.estado === "enviado" ? "Enviado" : "Pendiente" })))) : []));
  document.getElementById("doneCertificados").replaceChildren(...fichas.map((f, i) =>
    el("button", { type: "button", class: "btn btn-ghost", texto: "📄 Certificado de matrícula (PDF)" + (fichas.length > 1 ? " — " + f.estudiante.nombre : ""), datos: { click: "certificadoPdfFinal", args: JSON.stringify([i]) } })));
  document.getElementById("doneMail").textContent = resultado.msg;
  document.getElementById("doneSpam").style.display = resultado.estado === "enviado" ? "" : "none";
  document.getElementById("btnReintentarCorreo").style.display = resultado.reintentable ? "" : "none";
  const adv = (guardado && guardado.advertencias) || [];
  document.getElementById("doneAdvertencia").textContent = adv.length
    ? "Aviso: " + adv.map(a => `el RUT de ${etiquetaFinal(fichas, a.orden)} ya figura en la ficha ${a.folio_existente} (otra solicitud)`).join("; ") + ". Revisa que no sea un duplicado."
    : "";
  cerrar("ovFirma");
  matriculadoPor = "";
  document.getElementById("doneAlertaFolio").textContent = fichas.map(f => "N° " + f.folio).join(" y ");
  mostrar("scr-done");
  dingDong();
}
function etiquetaFinal(fichas, orden){ const f = fichas[orden - 1]; return f ? f.estudiante.nombre : "un estudiante"; }

// Reintenta el correo de la solicitud recién guardada (no vuelve a guardar nada)
async function reintentarCorreo(){
  if (!solicitudGuardada) return;
  const btn = document.getElementById("btnReintentarCorreo");
  btn.disabled = true; btn.textContent = "Enviando…";
  try{
    const resultado = await enviarCorreoSolicitud(solicitudGuardada.id, solicitudGuardada.fichas, tokenInterno, solicitudGuardada.cifrada);
    document.getElementById("doneMail").textContent = resultado.msg;
    document.getElementById("doneSpam").style.display = resultado.estado === "enviado" ? "" : "none";
    btn.style.display = resultado.reintentable ? "" : "none";
  } finally { btn.disabled = false; btn.textContent = "✉️ Reintentar el envío del correo"; }
}

/* ---------- Panel admin ---------- */
/* Ojo para ver/ocultar la clave mientras se escribe. Vuelve a ocultarla al cerrar el cuadro. */
function ponerVistaClave(id, visible){
  const inp = document.getElementById(id); if (!inp) return;
  inp.type = visible ? "text" : "password";
  const b = inp.parentElement && inp.parentElement.querySelector(".ojo-clave");
  if (b){ b.setAttribute("aria-pressed", visible ? "true" : "false");
    const t = visible ? "Ocultar clave" : "Mostrar clave"; b.setAttribute("aria-label", t); b.title = t; }
}
function alternarClave(id){ const inp = document.getElementById(id); if (inp) ponerVistaClave(id, inp.type === "password"); }
function pedirClaveAdmin(){ ponerVistaClave("inputClave", false); document.getElementById("inputClave").value=""; abrir("ovClave"); setTimeout(()=>document.getElementById("inputClave").focus(),100); }
document.getElementById("inputClave").addEventListener("keydown",e=>{ if(e.key==="Enter") validarClave(); });
async function validarClave(){
  const clave = document.getElementById("inputClave").value;
  const btn = document.querySelector("#ovClave .btn-pri");
  btn.disabled = true;
  try{
    const r = await rpc("iniciar_sesion", { p_clave: clave, p_rol: "admin" });
    if (!r || !r.ok){
      if (r && r.motivo === "bloqueado") aviso("Demasiados intentos", "Se registraron demasiados intentos fallidos desde esta conexión. Espera " + (r.espera_minutos || 5) + " minutos e inténtalo de nuevo.");
      else aviso("Clave incorrecta","La clave ingresada no es válida.");
      return;
    }
    tokenAdmin = r.token;
  }catch(err){
    aviso("No se pudo verificar la clave", err.message); return;
  }finally{
    btn.disabled = false;
    document.getElementById("inputClave").value = "";
  }
  cerrar("ovClave");
  cargarAdmin();
}
async function cargarAdmin(){
  mostrar("scr-admin");
  const tb = document.getElementById("tbodyAdmin");
  if (!sb){ tb.replaceChildren(filaMensaje("Supabase no está configurado.")); return; }
  tb.replaceChildren(filaMensaje("Cargando…"));
  try{
    const filas = (await rpc("listar_matriculas", { p_clave: tokenAdmin })) || [];
    filasCrudas = filas;
    const hayCifradas = filas.some(v => v._cifrado);
    const meta = val => ({ _solicitud: val._solicitud ?? null, _orden: val._orden ?? null, _hermanos: val._hermanos ?? 1, _correo: val._correo ?? null });
    let noAbren = 0;
    registros = [];
    if (hayCifradas && !llaveColegio){
      // Datos cifrados y panel bloqueado: no se muestra nada hasta desbloquear con la llave del colegio
    } else {
      for (const val of filas){
        if (val._cifrado){
          try{
            const f = await Cifrado.descifrarFicha(val._cifrado, llaveColegio, "matricula:" + val._key);
            registros.push({ _key: val._key, folio: val.folio ?? "—", fechaRegistro: val.fechaRegistro ?? "—", tipo: val.tipo ?? "nuevo",
              estudiante: f.estudiante ?? {}, apoderado: f.apoderado ?? {}, suplente: f.suplente ?? null, _cifrada: true, ...meta(val) });
          }catch(e){ noAbren++; }
        } else {
          const { _key, _solicitud, _orden, _hermanos, _correo, ...cruda } = val;
          registros.push({ _key, folio: val.folio ?? "—", fechaRegistro: val.fechaRegistro ?? "—", tipo: val.tipo ?? "nuevo",
            estudiante: val.estudiante ?? {}, apoderado: val.apoderado ?? {}, suplente: val.suplente ?? null, _cifrada: false, _cruda: cruda, ...meta(val) });
        }
      }
    }
    // Orden ascendente 1, 2, 3... por folio (numérico si es posible, si no por fecha de registro)
    registros.sort((a,b)=>{
      const na = Number(a.folio), nb = Number(b.folio);
      if (!isNaN(na) && !isNaN(nb)) return na - nb;
      return (a.fechaRegistro > b.fechaRegistro) ? 1 : -1;
    });
    pintarAvisoCifrado({ hayCifradas, noAbren });
    poblarFiltroCursosAdmin();
    aplicarFiltrosAdmin();
    if (hayCifradas && !llaveColegio){ tb.replaceChildren(filaMensaje("🔒 Los datos están cifrados. Desbloquéalos con la llave del colegio para verlos.")); pedirLlave(); }
  }catch(err){
    console.error(err);
    tb.replaceChildren(filaMensaje("No se pudieron cargar las matrículas: " + err.message));
  }
}

/* ---------- Cifrado de las matrículas ---------- */
// Encendido solo si js/llave-publica.js trae la llave pública del colegio (si no, la página funciona como siempre).
function cifradoActivo(){ return !!(window.Cifrado && window.LLAVE_PUBLICA_COLEGIO && window.LLAVE_PUBLICA_COLEGIO.kid && window.LLAVE_PUBLICA_COLEGIO.publica); }

// Cifra cada ficha con la llave pública. El identificador de la matrícula se genera aquí y se conserva en los reintentos.
async function matriculasCifradas(solicitud, fichas){
  if (!solicitud.mids || solicitud.mids.length !== fichas.length) solicitud.mids = fichas.map(() => nuevoUuid());
  const filas = [];
  for (let i = 0; i < fichas.length; i++){
    const f = fichas[i], mid = solicitud.mids[i];
    filas.push({ id: mid, folio: Number(f.folio), tipo: f.tipo, fechaRegistro: f.fechaRegistro,
                 cifrado: await Cifrado.cifrarFicha(f, window.LLAVE_PUBLICA_COLEGIO, "matricula:" + mid) });
  }
  return filas;
}

// Datos TEMPORALES que necesita el correo (la base no puede leer las matrículas cifradas). Se borran al enviarse.
function paqueteCorreo(fichas){
  const correo = (fichas[0].apoderado.correo || "").trim();
  if (!correo) return null;
  return { destinatario: correo, apoderado: fichas[0].apoderado.nombre || "",
           estudiantes: fichas.map(f => ({ folio: String(f.folio), nombre: f.estudiante.nombre || "", rut: f.estudiante.rut || "",
                                           cursoMatricula: f.estudiante.cursoMatricula || "", procedencia: f.estudiante.procedencia || "" })) };
}

// Aviso del panel: bloqueado / desbloqueado / matrículas sin cifrar / matrículas que no abren
function pintarAvisoCifrado({ hayCifradas, noAbren }){
  const caja = document.getElementById("avisoCifrado");
  const sinCifrar = registros.filter(r => !r._cifrada).length;
  const partes = [];
  const boton = (texto, accion) => el("button", { class: "btn btn-ghost btn-chico", type: "button", texto, datos: { click: accion } });
  if (hayCifradas && !llaveColegio){
    partes.push(el("span", { texto: "🔒 Datos cifrados y bloqueados. " }), boton("Desbloquear con la llave", "pedirLlave"));
  } else if (llaveColegio){
    partes.push(el("span", { texto: "🔓 Desbloqueado: se vuelve a bloquear solo tras 10 minutos sin usar el panel. " }), boton("Bloquear ahora", "bloquearLlaveAhora"));
  }
  if (llaveColegio && cifradoActivo() && sinCifrar > 0){
    partes.push(el("br"), el("span", { class: "aviso-cifrado-alerta", texto: `⚠️ ${sinCifrar} matrícula(s) todavía sin cifrar. ` }), boton("Cifrar ahora", "abrirConvertir"));
  }
  if (noAbren > 0){
    partes.push(el("br"), el("span", { class: "aviso-cifrado-alerta", texto: `⚠️ ${noAbren} matrícula(s) no se pudieron abrir con esta llave (¿es otra llave, o los datos fueron alterados?).` }));
  }
  const dup = rutsRepetidos();
  if (dup.length){
    partes.push(el("br"), el("span", { class: "aviso-cifrado-alerta", texto: "⚠️ RUT repetido en distintas solicitudes: " + dup.join(", ") + "." }));
  }
  document.getElementById("btnRespaldoCifrado").hidden = !hayCifradas;
  caja.replaceChildren(...partes);
  caja.hidden = partes.length === 0;
}
// Con los datos cifrados la base ya no puede avisar de un RUT repetido: se revisa aquí, con los datos abiertos
function rutsRepetidos(){
  const vistos = new Map(), rep = new Set();
  for (const r of registros){
    const rut = limpiarRut(r.estudiante.rut || "");
    if (rut.length < 7) continue;
    if (vistos.has(rut) && vistos.get(rut) !== r._solicitud) rep.add(r.estudiante.rut);
    else if (!vistos.has(rut)) vistos.set(rut, r._solicitud);
  }
  return [...rep];
}

// Desbloqueo con el archivo (o el texto) de la llave y la clave de la persona. La llave privada queda solo en memoria.
const MENSAJES_LLAVE = { archivo_no_valido: "El archivo no es una llave del colegio válida.", clave_incorrecta: "Clave incorrecta, o el archivo de llave está dañado." };
function pedirLlave(){
  document.getElementById("msgLlave").textContent = "";
  document.getElementById("claveLlave").value = ""; ponerVistaClave("claveLlave", false);
  abrir("ovLlave");
}
async function desbloquearLlave(){
  const f = document.getElementById("archivoLlave").files[0], pegado = document.getElementById("pegarLlave").value.trim(), clave = document.getElementById("claveLlave").value;
  const msg = document.getElementById("msgLlave"), btn = document.getElementById("btnDesbloquear");
  if (!f && !pegado){ msg.textContent = "Elige el archivo de llave o pega su texto."; return; }
  if ((f && f.size > 20000) || pegado.length > 20000){ msg.textContent = MENSAJES_LLAVE.archivo_no_valido; return; }
  btn.disabled = true; msg.textContent = "Abriendo… (puede tardar un par de segundos)";
  try{
    llaveColegio = await Cifrado.abrirLlave(f ? await f.text() : pegado, clave);
    document.getElementById("claveLlave").value = ""; document.getElementById("pegarLlave").value = ""; document.getElementById("archivoLlave").value = "";
    msg.textContent = "";
    cerrar("ovLlave"); ponerVistaClave("claveLlave", false);
    reiniciarBloqueoLlave();
    cargarAdmin();
  }catch(e){
    llaveColegio = null;
    msg.textContent = MENSAJES_LLAVE[e.codigo] || "No se pudo abrir la llave.";
  }finally{ btn.disabled = false; }
}
const MINUTOS_BLOQUEO_LLAVE = 10;
function reiniciarBloqueoLlave(){ clearTimeout(temporizadorLlave); if (llaveColegio) temporizadorLlave = setTimeout(() => bloquearLlave(false), MINUTOS_BLOQUEO_LLAVE * 60000); }
["click", "keydown", "input"].forEach(ev => document.addEventListener(ev, reiniciarBloqueoLlave));
function bloquearLlave(silencioso){
  const estabaAbierta = !!llaveColegio;
  llaveColegio = null; clearTimeout(temporizadorLlave);
  if (!estabaAbierta) return;
  registros = []; registrosVisibles = []; filasCrudas = [];
  const tb = document.getElementById("tbodyAdmin"); if (tb) tb.replaceChildren();
  if (!silencioso && document.getElementById("scr-admin").classList.contains("active")) cargarAdmin();
}
function bloquearLlaveAhora(){ bloquearLlave(false); }

// Cifrar las matrículas que quedaron sin cifrar (las anteriores al cifrado). Cada una se comprueba antes de reemplazar la copia sin cifrar.
function abrirConvertir(){
  if (!llaveColegio || !cifradoActivo()) { aviso("Primero desbloquea", "Desbloquea los datos con la llave del colegio para poder cifrar las matrículas antiguas."); return; }
  const n = registros.filter(r => !r._cifrada).length;
  if (!n){ aviso("Nada que cifrar", "Todas las matrículas ya están cifradas."); return; }
  document.getElementById("textoConvertir").textContent = `Se cifrarán ${n} matrícula(s) que están guardadas sin cifrar.`;
  abrir("ovConvertir");
}
async function convertirAntiguas(){
  if (!llaveColegio || !cifradoActivo()) return;
  const lista = registros.filter(r => !r._cifrada);
  const btn = document.getElementById("btnConvertir");
  btn.disabled = true; let hechas = 0, omitidas = 0, fallas = 0;
  try{
    for (const r of lista){
      btn.textContent = `Cifrando ${hechas + omitidas + fallas + 1} de ${lista.length}…`;
      const ficha = r._cruda;
      try{
        const cifrado = await Cifrado.cifrarFicha(ficha, window.LLAVE_PUBLICA_COLEGIO, "matricula:" + r._key);
        const prueba = await Cifrado.descifrarFicha(cifrado, llaveColegio, "matricula:" + r._key);     // se comprueba ANTES de reemplazar
        if (JSON.stringify(prueba) !== JSON.stringify(JSON.parse(JSON.stringify(ficha)))) throw new Error("no coincide");
        const hecho = await rpc("convertir_matricula", { p_clave: tokenAdmin, p_id: r._key, p_cifrado: cifrado });
        if (hecho === false) omitidas++; else hechas++;
      }catch(e){ console.error(e); fallas++; }
    }
  } finally {
    btn.disabled = false; btn.textContent = "Cifrar ahora"; cerrar("ovConvertir");
  }
  aviso("Cifrado terminado", `Se cifraron ${hechas} matrícula(s)` + (omitidas ? `, ${omitidas} ya estaban cifradas` : "") + (fallas ? `, y ${fallas} no se pudieron cifrar (siguen sin cambios; reintenta)` : "") + ".");
  cargarAdmin();
}

// Respaldo: las matrículas TAL COMO están cifradas (no necesita la llave y se puede guardar sin riesgo)
function descargarRespaldoCifrado(){
  const cifradas = filasCrudas.filter(v => v._cifrado);
  if (!cifradas.length){ aviso("Sin datos cifrados", "No hay matrículas cifradas para respaldar."); return; }
  const respaldo = { tipo: "respaldo-matriculas-cifradas", v: 1, creado: new Date().toISOString(),
    filas: cifradas.map(v => ({ _key: v._key, folio: v.folio, fechaRegistro: v.fechaRegistro, tipo: v.tipo, _solicitud: v._solicitud ?? null, _orden: v._orden ?? null, _cifrado: v._cifrado })) };
  const url = URL.createObjectURL(new Blob([JSON.stringify(respaldo)], { type: "application/json" }));
  const a = document.createElement("a"); a.href = url; a.download = "Respaldo_cifrado_matriculas_INCOSAF_2027.json";
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 2000);
}

// Copiar la tabla (columnas separadas por tabulador) para pegarla en Excel o Numbers; sirve cuando no se pueden descargar archivos
async function copiarTabla(){
  if (!registrosVisibles.length){ aviso("Sin datos", "No hay matrículas para copiar con el filtro actual."); return; }
  const filas = filasParaExcel(registrosVisibles), cols = Object.keys(filas[0]);
  const limpia = v => String(v == null ? "" : v).replace(/[\t\r\n]+/g, " ");
  const tsv = [cols.join("\t")].concat(filas.map(f => cols.map(c => limpia(f[c])).join("\t"))).join("\n");
  try{ await navigator.clipboard.writeText(tsv); aviso("Tabla copiada", "Pégala en Excel o Numbers."); }
  catch(e){ document.getElementById("textoTabla").value = tsv; abrir("ovTabla"); document.getElementById("textoTabla").select(); }
}

function poblarFiltroCursosAdmin(){
  const sel = document.getElementById("fCurso");
  const actual = sel.value;
  const cursos = [...new Set(registros.map(r => r.estudiante.cursoMatricula || r.estudiante.cursoAnterior || "").filter(Boolean))].sort();
  sel.replaceChildren(el("option", { value: "", texto: "Todos los cursos" }), ...cursos.map(c => el("option", { value: c, texto: c })));
  if (cursos.includes(actual)) sel.value = actual;
}

function limpiarFiltrosAdmin(){
  document.getElementById("fBusqueda").value = "";
  document.getElementById("fTipo").value = "";
  document.getElementById("fCurso").value = "";
  document.getElementById("fDesde").value = "";
  document.getElementById("fHasta").value = "";
  aplicarFiltrosAdmin();
}

// La fecha se guarda con toLocaleString("es-CL"), ej: "16-07-2026, 9:56:05 p. m." — solo se usa la parte antes de la coma.
function parseFechaRegistro(str){
  const partes = (str || "").split(",")[0].trim().split("-");
  if (partes.length !== 3) return null;
  const [d, m, y] = partes.map(Number);
  if (!d || !m || !y) return null;
  return new Date(y, m-1, d);
}

function aplicarFiltrosAdmin(){
  const q = document.getElementById("fBusqueda").value.trim().toLowerCase();
  const tipo = document.getElementById("fTipo").value;
  const curso = document.getElementById("fCurso").value;
  const desde = document.getElementById("fDesde").value;
  const hasta = document.getElementById("fHasta").value;
  const filtrados = registros.filter(r=>{
    if (tipo && r.tipo !== tipo) return false;
    if (curso && (r.estudiante.cursoMatricula || r.estudiante.cursoAnterior || "") !== curso) return false;
    if (desde || hasta){
      const fecha = parseFechaRegistro(r.fechaRegistro);
      if (!fecha) return false;
      if (desde && fecha < new Date(desde+"T00:00:00")) return false;
      if (hasta && fecha > new Date(hasta+"T23:59:59")) return false;
    }
    if (q){
      const texto = [r.folio, r.estudiante.nombre, r.estudiante.rut, r.apoderado.nombre, r.apoderado.rut, r._solicitud ? r._solicitud.slice(0, 8) : ""].join(" ").toLowerCase();
      if (!texto.includes(q)) return false;
    }
    return true;
  });
  renderTablaAdmin(filtrados);
}

function renderTablaAdmin(lista){
  registrosVisibles = lista;
  const tb = document.getElementById("tbodyAdmin");
  document.getElementById("contador").textContent = (lista.length===registros.length)
    ? lista.length + " matrícula(s) registrada(s)."
    : lista.length + " de " + registros.length + " matrícula(s) (filtro aplicado).";
  const btnDesc = document.getElementById("btnDescargarExcel");
  btnDesc.textContent = (lista.length===registros.length) ? "⬇️ Descargar Excel" : "⬇️ Descargar Excel (filtrado)";
  if (!lista.length){
    tb.replaceChildren(filaMensaje(registros.length ? "Ninguna matrícula coincide con el filtro." : "Aún no hay matrículas registradas."));
    return;
  }
  tb.replaceChildren(...lista.map(filaMatricula));
}

function filaMensaje(texto){
  return el("tr", {}, el("td", { colspan: "10", texto }));
}

// Una fila del panel. Todo dato de la matrícula se inserta como texto (textContent), nunca como HTML.
function filaMatricula(r){
  const tipo = r.tipo === "antiguo" ? "antiguo" : "nuevo";
  const nombre = r.estudiante.nombre ?? "—";
  const boton = (titulo, icono, accion, args) =>
    el("button", { class: "btn-del", type: "button", title: titulo, texto: icono, datos: { click: accion, args: JSON.stringify(args) } });
  const acciones = el("div", { class: "acciones" },
    boton("Imprimir / descargar los documentos de matrícula (3 autorizaciones, normas, consentimiento y ficha)", "🖨️", "imprimirFichaMatricula", [r._key]),
    boton("Certificado de matrícula (PDF)", "📄", "certificadoPdfFicha", [r._key]),
    boton("Cambiar N° de ficha", "#", "abrirFolioFicha", [r._key]),
    boton("Editar matrícula", "✏️", "editarMatricula", [r._key]),
    boton("Eliminar matrícula", "🗑️", "confirmarEliminar", [r._key, r.estudiante.nombre ?? "este estudiante"]));
  return el("tr", {},
    el("td", { texto: r.folio }), el("td", { texto: r.fechaRegistro }),
    el("td", {}, el("span", { class: "pill " + tipo, texto: tipo })),
    el("td", { texto: nombre }), el("td", { texto: r.estudiante.rut ?? "—" }),
    el("td", { texto: tipo === "antiguo" ? (r.estudiante.cursoMatricula ?? r.estudiante.cursoAnterior ?? "—") : (r.estudiante.procedencia ?? "—") }),
    el("td", { texto: r.apoderado.nombre ?? "—" }), el("td", { texto: r.apoderado.celular ?? "—" }),
    celdaSolicitud(r),
    el("td", {}, acciones));
}

// Solicitud a la que pertenece la matrícula (hermanos que se inscribieron juntos) y estado del correo
const ESTADOS_CORREO = {
  enviado: ["ok", "Enviado", "Certificado generado y correo enviado"],
  pendiente: ["pend", "Pendiente", "Certificado pendiente: el correo aún no se envía"],
  enviando: ["pend", "Enviando", "Envío en curso"],
  error: ["err", "Error", "El correo no se pudo enviar: se puede reenviar"],
  sin_correo: ["neutro", "Sin correo", "El apoderado no registró correo"]
};
function celdaSolicitud(r){
  if (!r._solicitud) return el("td", { texto: "—" });
  const est = ESTADOS_CORREO[r._correo];
  const td = el("td", { class: "celda-sol" },
    el("span", { class: "sol-chip", title: "Solicitud " + r._solicitud, texto: `${r._solicitud.slice(0, 6).toUpperCase()} · ${r._orden}/${r._hermanos}` }));
  if (est){
    td.append(el("br"), el("span", { class: "estado " + est[0], title: est[2], texto: est[1] }));
    if (r._correo === "pendiente" || r._correo === "error"){
      td.append(el("button", { class: "btn-mail", type: "button", title: "Reenviar el correo con los certificados de la solicitud", texto: "✉️", datos: { click: "reenviarCorreo", args: JSON.stringify([r._solicitud]) } }));
    } else if (r._correo === "enviado"){
      td.append(el("button", { class: "btn-mail", type: "button", title: "Volver a enviar el correo con los certificados al apoderado", texto: "✉️ Reenviar", datos: { click: "confirmarReenvio", args: JSON.stringify([r._solicitud]) } }));
    }
  }
  return td;
}
// Reenvía el correo único de una solicitud (con los certificados de todos sus estudiantes vigentes). No duplica: el servidor lo impide.
async function reenviarCorreo(solicitudId){
  const hermanos = registros.filter(r => r._solicitud === solicitudId).sort((a, b) => (a._orden ?? 0) - (b._orden ?? 0));
  if (!hermanos.length) return;
  const fichas = hermanos.map(r => ({ folio: String(r.folio), fechaRegistro: r.fechaRegistro, tipo: r.tipo, estudiante: r.estudiante, apoderado: r.apoderado, suplente: r.suplente }));
  aviso("Reenviando correo", "Generando los certificados y enviando…");
  const resultado = await enviarCorreoSolicitud(solicitudId, fichas, tokenAdmin, hermanos.some(r => r._cifrada));
  aviso("Reenvío de correo", resultado.msg);
  cargarAdmin();
}

// Volver a enviar un correo que ya figura «Enviado» (el apoderado no lo recibió, se corrigió su correo, etc.)
let reenvioPendiente = null;
function confirmarReenvio(solicitudId){
  const hermanos = registros.filter(r => r._solicitud === solicitudId).sort((a, b) => (a._orden ?? 0) - (b._orden ?? 0));
  if (!hermanos.length) return;
  reenvioPendiente = solicitudId;
  document.getElementById("reenvioCorreo").textContent = hermanos[0].apoderado.correo || "(sin correo)";
  document.getElementById("reenvioAlumnos").textContent = hermanos.map(r => r.estudiante.nombre || "").filter(Boolean).join(", ");
  abrir("ovReenviar");
}
async function ejecutarReenvio(){
  const solicitudId = reenvioPendiente; if (!solicitudId) return;
  reenvioPendiente = null; cerrar("ovReenviar");
  const hermanos = registros.filter(r => r._solicitud === solicitudId).sort((a, b) => (a._orden ?? 0) - (b._orden ?? 0));
  if (!hermanos.length) return;
  aviso("Reenviando correo", "Generando los certificados y enviando…");
  try{
    await rpc("habilitar_reenvio", { p_clave: tokenAdmin, p_solicitud: solicitudId });
    const fichas = hermanos.map(r => ({ folio: String(r.folio), fechaRegistro: r.fechaRegistro, tipo: r.tipo, estudiante: r.estudiante, apoderado: r.apoderado, suplente: r.suplente }));
    const resultado = await enviarCorreoSolicitud(solicitudId, fichas, tokenAdmin, hermanos.some(r => r._cifrada), true);
    aviso("Reenvío de correo", resultado.msg);
  }catch(err){
    aviso("No se pudo reenviar", err.message);
  }
  cargarAdmin();
}

function confirmarEliminar(key, nombre){
  claveEliminarPendiente = key;
  document.getElementById("nombreEliminar").textContent = nombre;
  document.getElementById("inClaveBorrar").value = ""; document.getElementById("errClaveBorrar").textContent = "";
  abrir("ovEliminar");
}
async function eliminarMatricula(){
  if (!claveEliminarPendiente) return;
  const claveBorrar = document.getElementById("inClaveBorrar").value;
  if (!claveBorrar){ document.getElementById("errClaveBorrar").textContent = "Escribe la clave de borrado."; return; }
  const btn = document.getElementById("btnConfirmarEliminar");
  btn.disabled = true; btn.textContent = "Eliminando…";
  try{
    const ok = await rpc("eliminar_matricula", { p_clave: tokenAdmin, p_id: claveEliminarPendiente, p_clave_borrar: claveBorrar });
    if (!ok){ document.getElementById("errClaveBorrar").textContent = "Clave de borrado incorrecta. No se eliminó nada."; return; }   // el cuadro sigue abierto para reintentar
    claveEliminarPendiente = null;
    cerrar("ovEliminar");
    cargarAdmin();
  }catch(err){
    claveEliminarPendiente = null;
    aviso("No se pudo eliminar", err.message);
  }finally{
    btn.disabled = false; btn.textContent = "Eliminar definitivamente";
  }
}
// Filas del Excel principal (también las usa «Copiar tabla»)
function filasParaExcel(lista){
  return lista.map(r=>({
    "Ficha": r.folio, "Fecha registro": r.fechaRegistro,
    "Tipo estudiante": r.tipo==="nuevo"?"Nuevo":"Antiguo",
    "Nombre estudiante": r.estudiante.nombre, "Nombres estudiante": r.estudiante.nombres || "", "Apellido paterno estudiante": r.estudiante.apellidoPaterno || "", "Apellido materno estudiante": r.estudiante.apellidoMaterno || "", "Nombre social": r.estudiante.nombreSocial || "", "RUT estudiante": r.estudiante.rut,
    "Fecha nacimiento": fechaCL(r.estudiante.fnac), "Dirección": r.estudiante.direccion,
    "Comuna": r.estudiante.comuna, "Nacionalidad": r.estudiante.nacionalidad,
    "Celular estudiante": r.estudiante.celular, "Correo estudiante": r.estudiante.correo,
    "Colegio procedencia": r.estudiante.procedencia, "Promedio egreso 8° básico": r.estudiante.promedio8 || "", "Curso 2027": r.estudiante.cursoMatricula || r.estudiante.cursoAnterior || "", "Especialidad": r.estudiante.especialidad || "", "Mención": r.estudiante.mencion || "",
    "Repitencia": r.estudiante.repitencia, "Curso repetido": r.estudiante.repCurso, "Año repetido": r.estudiante.repAnio,
    "PIE": r.estudiante.pie, "Documentación PIE": r.estudiante.pieDocumentacion,
    "Problema de salud": r.estudiante.salud, "Opta por religión": r.estudiante.religion || "",
    "Observaciones": r.estudiante.observaciones,
    "Apoderado titular": r.apoderado.nombre, "RUT apoderado": r.apoderado.rut,
    "Edad apoderado": r.apoderado.edad, "Dirección apoderado": r.apoderado.direccion,
    "Comuna apoderado": r.apoderado.comuna, "Nacionalidad apoderado": r.apoderado.nacionalidad,
    "Celular apoderado": r.apoderado.celular, "Correo apoderado": r.apoderado.correo,
    "Parentesco apoderado": r.apoderado.parentesco, "Apoderado vive con el estudiante": r.apoderado.viveConEstudiante,
    "Nivel educacional apoderado": r.apoderado.nivelEducacional, "Situación laboral apoderado": r.apoderado.situacionLaboral,
    "Lugar de trabajo apoderado": r.apoderado.lugarTrabajo,
    "Apoderado suplente": r.suplente ? r.suplente.nombre : "", "RUT suplente": r.suplente ? r.suplente.rut : "",
    "Edad suplente": r.suplente ? r.suplente.edad : "", "Dirección suplente": r.suplente ? r.suplente.direccion : "",
    "Comuna suplente": r.suplente ? r.suplente.comuna : "", "Nacionalidad suplente": r.suplente ? r.suplente.nacionalidad : "",
    "Celular suplente": r.suplente ? r.suplente.celular : "", "Correo suplente": r.suplente ? r.suplente.correo : "",
    "Parentesco suplente": r.suplente ? r.suplente.parentesco : "", "Suplente vive con el estudiante": r.suplente ? r.suplente.viveConEstudiante : "",
    "Solicitud": r._solicitud ? r._solicitud.slice(0, 8).toUpperCase() : "", "N° en la solicitud": r._orden ?? "", "Estudiantes en la solicitud": r._solicitud ? r._hermanos : "",
    "Estado del correo": r._correo ? (ESTADOS_CORREO[r._correo] || [])[1] || r._correo : ""
  }));
}
function descargarExcel(){
  if (!registrosVisibles.length){ aviso("Sin datos","No hay matrículas para exportar con el filtro actual."); return; }
  const filas = filasParaExcel(registrosVisibles);
  const ws = XLSX.utils.json_to_sheet(filas);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Matrículas 2027");
  const filtrado = registrosVisibles.length !== registros.length;
  XLSX.writeFile(wb, filtrado ? "Matriculas_INCOSAF_2027_filtrado.xlsx" : "Matriculas_INCOSAF_2027.xlsx");
}

/* ---------- Descargar el Excel y vaciar la base (para no dejar datos guardados en Supabase) ----------
   Descarga TODAS las matrículas a un Excel y, solo después de que la persona confirme escribiendo VACIAR, borra de la base
   exactamente esas matrículas. El contador de folio NO se reinicia: las siguientes matrículas continúan la numeración. */
let vaciarPendiente = null;     // { claves: [...], cantidad, archivo }
function nombreArchivoVaciar(lista){
  const n = lista.map(r => Number(r.folio)).filter(x => !isNaN(x));
  const rango = n.length ? `_folios_${Math.min(...n)}-${Math.max(...n)}` : "";
  const d = new Date(), p = x => String(x).padStart(2, "0");
  return `Matriculas_INCOSAF_2027${rango}_${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}.xlsx`;
}
async function descargarYVaciar(){
  if (!registros.length){ aviso("Sin datos", "No hay matrículas en la base para descargar."); return; }
  if (filasCrudas.length !== registros.length){
    aviso("No se puede vaciar todavía", "Hay matrículas que no se pudieron abrir (llave del colegio bloqueada o incorrecta). Desbloquea los datos y vuelve a intentarlo: no se borra nada si el Excel no tiene todas.");
    return;
  }
  const lista = registros.slice();
  const archivo = nombreArchivoVaciar(lista);
  const ws = XLSX.utils.json_to_sheet(filasParaExcel(lista));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Matrículas 2027");
  XLSX.writeFile(wb, archivo);
  vaciarPendiente = { claves: lista.map(r => r._key), cantidad: lista.length, archivo };
  let sig = "";
  try{ sig = await rpc("ver_siguiente_folio", { p_clave: tokenAdmin }); }catch(e){ console.error(e); }
  document.getElementById("vaciarArchivo").textContent = archivo;
  document.getElementById("vaciarCantidad").textContent = String(lista.length);
  document.getElementById("vaciarSiguiente").textContent = sig ? `La próxima matrícula tendrá el folio N° ${sig}.` : "";
  document.getElementById("vaciarConfirmar").value = ""; document.getElementById("vaciarClaveBorrar").value = "";
  document.getElementById("vaciarEstado").textContent = "";
  document.getElementById("btnVaciarOk").disabled = false;
  abrir("ovVaciar");
}
async function confirmarVaciar(){
  if (!vaciarPendiente) return;
  const est = document.getElementById("vaciarEstado");
  if (document.getElementById("vaciarConfirmar").value.trim().toUpperCase() !== "VACIAR"){ est.textContent = "Escribe la palabra VACIAR para confirmar."; return; }
  const claveBorrar = document.getElementById("vaciarClaveBorrar").value;
  if (!claveBorrar){ est.textContent = "Escribe la clave de borrado."; return; }
  const btn = document.getElementById("btnVaciarOk"); btn.disabled = true;
  const { claves, cantidad } = vaciarPendiente;
  let hechas = 0, fallidas = 0;
  for (const k of claves){
    try{
      const ok = await rpc("eliminar_matricula", { p_clave: tokenAdmin, p_id: k, p_clave_borrar: claveBorrar });
      if (!ok){ est.textContent = "Clave de borrado incorrecta. No se borró nada."; btn.disabled = false; return; }
      hechas++;
    }catch(e){ console.error(e); fallidas++; }
    est.textContent = `Borrando… ${hechas + fallidas} de ${cantidad}`;
  }
  vaciarPendiente = null;
  cerrar("ovVaciar");
  await cargarAdmin();
  aviso(fallidas ? "Vaciado con avisos" : "Base vaciada", fallidas
    ? `Se borraron ${hechas} matrículas y ${fallidas} no se pudieron borrar (siguen en la base). Vuelve a intentarlo.`
    : `Se borraron ${hechas} matrículas de la base. Quedan solo en el Excel descargado: guárdalo en un lugar seguro.`);
}

// Mismas columnas y orden que la plantilla "Nómina" del colegio, para subir los estudiantes al libro digital
function descargarExcelLibro(){
  if (!registrosVisibles.length){ aviso("Sin datos","No hay matrículas para exportar con el filtro actual."); return; }
  const fechaIso = txt => { const m = /^(\d{1,2})-(\d{1,2})-(\d{4})/.exec(txt||""); return m ? `${m[3]}-${m[2].padStart(2,"0")}-${m[1].padStart(2,"0")}` : ""; };
  const filas = registrosVisibles.map(r=>{
    const E = r.estudiante, A = r.apoderado, S = r.suplente;
    return {
      "N° Matrícula": r.folio,
      "Curso": E.cursoMatricula || E.cursoAnterior || "", "Especialidad": [E.especialidad, E.mencion].filter(Boolean).join(" — "),
      "Nombre": (E.nombre||"").toUpperCase(),
      "RUN": E.rut,
      "Edad": parseInt(calcularEdad(E.fnac)) || "",
      "Comuna": (E.comuna||"").toUpperCase(),
      "Fecha ingreso": fechaIso(r.fechaRegistro),
      "Fecha retiro": "",
      "Estado": "Activo",
      "Dirección": E.direccion, "Fecha nacimiento": fechaCL(E.fnac), "Nacionalidad": E.nacionalidad,
      "Celular": E.celular, "Correo": E.correo, "Colegio procedencia": E.procedencia,
      "Curso próximo año": "",
      "Repitencia": E.repitencia, "PIE": E.pie, "Diagnóstico PIE": E.pieDiagnostico,
      "Problema de salud": E.salud, "Detalle salud": E.saludDetalle,
      "Observaciones matrícula": E.observaciones,
      "Apoderado titular": A.nombre, "RUT apoderado": A.rut, "Dirección apoderado": A.direccion,
      "Comuna apoderado": A.comuna, "Celular apoderado": A.celular, "Correo apoderado": A.correo,
      "Parentesco apoderado": A.parentesco, "Apoderado vive con el estudiante": A.viveConEstudiante,
      "Nivel educacional apoderado": A.nivelEducacional, "Situación laboral apoderado": A.situacionLaboral,
      "Lugar de trabajo apoderado": A.lugarTrabajo,
      "Apoderado suplente": S ? S.nombre : "", "RUT suplente": S ? S.rut : "",
      "Celular suplente": S ? S.celular : "", "Correo suplente": S ? S.correo : "",
      "Parentesco suplente": S ? S.parentesco : "", "Suplente vive con el estudiante": S ? S.viveConEstudiante : ""
    };
  });
  const ws = XLSX.utils.json_to_sheet(filas);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Nómina 2027");
  XLSX.writeFile(wb, "Nomina_INCOSAF_2027_libro_digital.xlsx");
}

/* ---------- Folios: contador y N° de ficha ---------- */
async function abrirContadorFolio(){
  const inp = document.getElementById("inputSiguienteFolio");
  inp.value = "";
  abrir("ovContadorFolio");
  try{ inp.value = await rpc("ver_siguiente_folio", { p_clave: tokenAdmin }); }
  catch(err){ cerrar("ovContadorFolio"); aviso("No se pudo leer el contador", err.message); return; }
  inp.focus(); inp.select();
}
async function guardarContadorFolio(){
  const valor = parseInt(document.getElementById("inputSiguienteFolio").value, 10);
  if (!Number.isInteger(valor) || valor < 1){ aviso("Número inválido","Escribe un número entero de 1 o más."); return; }
  const btn = document.getElementById("btnGuardarContador");
  btn.disabled = true; btn.textContent = "Guardando…";
  try{
    await rpc("establecer_siguiente_folio", { p_clave: tokenAdmin, p_valor: valor });
    cerrar("ovContadorFolio");
    aviso("Contador actualizado", h`La próxima ficha que se genere será la <b>N° ${valor}</b>.`);
  }catch(err){
    aviso("No se pudo cambiar el contador", err.message);
  }finally{
    btn.disabled = false; btn.textContent = "Guardar";
  }
}

let folioFichaKey = null;
function abrirFolioFicha(key){
  const r = registros.find(x => x._key === key);
  if (!r) return;
  folioFichaKey = key;
  document.getElementById("nombreFolioFicha").textContent = r.estudiante.nombre || "este estudiante";
  document.getElementById("inputFolioFicha").value = r.folio;
  abrir("ovFolioFicha");
  setTimeout(()=>{ const i = document.getElementById("inputFolioFicha"); i.focus(); i.select(); }, 100);
}
async function guardarFolioFicha(){
  const valor = parseInt(document.getElementById("inputFolioFicha").value, 10);
  if (!Number.isInteger(valor) || valor < 1){ aviso("Número inválido","Escribe un número entero de 1 o más."); return; }
  const btn = document.getElementById("btnGuardarFolioFicha");
  btn.disabled = true; btn.textContent = "Guardando…";
  try{
    await rpc("cambiar_folio_matricula", { p_clave: tokenAdmin, p_id: folioFichaKey, p_folio: valor });
    cerrar("ovFolioFicha");
    cargarAdmin();
  }catch(err){
    aviso("No se pudo cambiar el N° de ficha", err.message);
  }finally{
    btn.disabled = false; btn.textContent = "Guardar";
  }
}

/* ---------- Reimprimir la ficha de una matrícula desde el panel ---------- */
// Certificado de matrícula en PDF para entregar en papel (apoderado sin correo o que lo necesita impreso)
function descargarCertificadoPdf(f){
  try{
    const bin = atob(generarComprobantePDFBase64(f, true));
    const bytes = Uint8Array.from(bin, c => c.charCodeAt(0));
    const url = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
    const a = document.createElement("a");
    a.href = url; a.download = `Certificado de matricula ${f.folio} - ${(f.estudiante.nombre || "").replace(/[^\p{L}\p{N} ]/gu, "")}.pdf`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }catch(e){ console.error(e); aviso("No se pudo generar el certificado", "Intenta de nuevo. Si persiste, recarga la página (Ctrl + F5)."); }
}
function certificadoPdfFinal(i){ const f = solicitudGuardada && solicitudGuardada.fichas[i]; if (f) descargarCertificadoPdf(f); }
function certificadoPdfFicha(key){
  const r = registros.find(x => x._key === key);
  if (r) descargarCertificadoPdf({ folio: r.folio, fechaRegistro: r.fechaRegistro, tipo: r.tipo, estudiante: r.estudiante || {}, apoderado: r.apoderado || {}, suplente: r.suplente || null });
}
function imprimirFichaMatricula(key){
  const r = registros.find(x => x._key === key);
  if (!r) return;
  const f = { folio: r.folio, fechaRegistro: r.fechaRegistro, registradaEn: r.fechaRegistro, tipo: r.tipo,
              estudiante: r.estudiante || {}, apoderado: r.apoderado || {}, suplente: r.suplente || null };
  // Los mismos 6 documentos que se imprimen al matricular: 3 autorizaciones, normas de convivencia, consentimiento de datos y ficha
  document.getElementById("printArea").innerHTML = String(htmlMemosImpresion(f));
  // el nombre del archivo PDF sale del título de la página
  const tituloOriginal = document.title;
  document.title = ("Documentos matrícula " + f.folio + " - " + (f.estudiante.nombre || "")).trim();
  window.addEventListener("afterprint", () => { document.title = tituloOriginal; }, { once: true });
  window.print();
}

// Aviso al cerrar o recargar con documentos generados y la matrícula sin terminar
window.addEventListener("beforeunload", e => {
  const pantalla = document.getElementById("scr-memos");
  if (pantalla && pantalla.classList.contains("active")){ e.preventDefault(); e.returnValue = ""; }
});

/* ---------- Completar un N° de ficha faltante (el papel existe, el sistema no lo guardó) ---------- */
function pintarFolioFaltante(){
  document.querySelectorAll(".aviso-folio-faltante").forEach(c => {
    c.hidden = !folioFaltante;
    c.replaceChildren(...(folioFaltante ? [
      el("span", { texto: `Estás ingresando a un estudiante en el N° de ficha ${folioFaltante} (faltante en el sistema). Solo si existe la ficha en papel con ese número.` }),
      el("button", { class: "btn btn-ghost", type: "button", texto: "Cancelar N° " + folioFaltante, datos: { click: "cancelarFolioFaltante" } })] : []));
  });
}
function matricularEnFolio(n){
  if (!tokenAdmin){ aviso("Sesión del panel vencida", "Vuelve a entrar al panel de encargados e inténtalo de nuevo."); return; }
  folioFaltante = Number(n);
  cerrar("ovControlFolios");
  pintarFolioFaltante();
  mostrar("scr-home");
}
function cancelarFolioFaltante(){ folioFaltante = null; pintarFolioFaltante(); }

/* ---------- Control de folios (panel de encargados) ---------- */
async function abrirControlFolios(){
  const cuerpo = document.getElementById("controlFoliosCuerpo");
  cuerpo.replaceChildren(el("p", { class: "hint", texto: "Cargando…" }));
  abrir("ovControlFolios");
  try{
    const nums = filasCrudas.map(v => Number(v.folio)).filter(n => Number.isFinite(n) && n > 0);
    const desde = nums.length ? Math.min(...nums) : 1;
    const r = await rpc("control_folios", { p_clave: tokenAdmin, p_desde: desde });
    const ROT = { reservado: "Se entregó el número pero NUNCA se guardó la matrícula", eliminado: "Se guardó y luego se eliminó", sin_registro: "Sin registro (pudo cambiarse de número)" };
    const hora = m => { try{ return m ? new Date(m).toLocaleString("es-CL") : "—"; }catch(e){ return "—"; } };
    const huecos = r.huecos || [];
    cuerpo.replaceChildren(
      el("p", { texto: `Folios revisados: del ${r.desde} al ${r.ultimo} (último número entregado). ` + (huecos.length ? `Faltan ${huecos.length} en el sistema:` : "No falta ninguno: todos tienen su matrícula guardada ✓") }),
      ...(huecos.length ? [el("table", { class: "tabla-control" },
        el("thead", {}, el("tr", {}, el("th", { texto: "Folio" }), el("th", { texto: "Qué pasó" }), el("th", { texto: "Cuándo" }), el("th", { texto: "" }))),
        el("tbody", {}, ...huecos.map(x => el("tr", {}, el("td", { texto: String(x.folio) }), el("td", { texto: ROT[x.estado] || x.estado }), el("td", { texto: x.estado === "sin_registro" ? "—" : hora(x.momento) }),
          el("td", {}, el("button", { class: "btn btn-ghost", type: "button", texto: "➕ Agregar alumno", datos: { click: "matricularEnFolio", args: JSON.stringify([x.folio]) } }))))))] : []),
      el("p", { class: "hint", texto: "Compara esta lista con los papeles del día. SOLO si existe la ficha en papel de ese número y el sistema no la tiene, usa «Agregar alumno»: se abre la ficha para ingresar a ese estudiante con ESE número." }));
  }catch(e){
    cuerpo.replaceChildren(el("p", { texto: "No se pudo cargar el control de folios. " + (e.message || "") }));
  }
}

/* ---------- Mi módulo (sistema de turnos) ----------
   El funcionario elige su box y marca DISPONIBLE / Ocupado. Cuando hay números en espera, la base le asigna el
   siguiente («LLAMANDO»); al empezar la ficha el box pasa a MATRICULANDO y, al finalizar, vuelve a DISPONIBLE
   y recibe el siguiente número. Requiere supabase/011_turnos.sql (repositorio de turnos).
   La pantalla pública solo ve el número y el RUT parcialmente oculto; el RUT completo solo lo ve el funcionario aquí. */
const selBoxMeson = document.getElementById("boxMeson");
for (let i = 1; i <= 6; i++) selBoxMeson.add(new Option("Módulo " + i, String(i)));
try{ selBoxMeson.value = localStorage.getItem("incosaf_box_meson") || "1"; }catch(e){}
if (!selBoxMeson.value) selBoxMeson.value = "1";
let boxEstadoActual = null, boxOcupadoRpc = false;
const boxNumero = () => Number(selBoxMeson.value);
const boxEnUso = () => { try{ return sessionStorage.getItem("box_en_uso") === "1"; }catch(e){ return false; } };
const boxMarcarUso = () => { try{ sessionStorage.setItem("box_en_uso", "1"); }catch(e){} };
function guardarBoxMeson(){
  try{ localStorage.setItem("incosaf_box_meson", selBoxMeson.value); }catch(e){}
  document.getElementById("boxEstado").textContent = ""; boxEstadoActual = null; pintarBox(null); refrescarBox();
}
const BOX_ROTULO = { ocupado: "OCUPADO", disponible: "DISPONIBLE", llamando: "LLAMANDO", matriculando: "MATRICULANDO" };
function pintarBox(p){
  const badge = document.getElementById("boxBadge"), t = document.getElementById("boxTurno"), a = document.getElementById("boxAcciones");
  t.replaceChildren(); a.replaceChildren();
  if (!p){ badge.className = "bp-badge"; badge.textContent = "—"; return; }
  badge.className = "bp-badge " + p.estado; badge.textContent = BOX_ROTULO[p.estado] || p.estado;
  const tn = p.turno;
  if (tn){
    t.append(el("div", { class: "bp-t", texto: p.estado === "matriculando" ? "Está matriculando al N°" : "Debe atender al N°" }),
             el("div", { class: "bp-n", texto: String(tn.n) }),
             el("div", { class: "bp-d", texto: `${tn.rut} · ${tn.curso}` + (tn.nombre ? ` · ${tn.nombre}` : "") }));
    if (tn.apoderado) t.append(el("div", { class: "bp-s", texto: "Apoderado: " + tn.apoderado }));
  } else {
    t.append(el("div", { class: "bp-s", texto: p.siguiente ? `Siguiente en la fila: N° ${p.siguiente} (${p.en_espera} en espera)` : "No hay números en espera." }));
  }
  const btn = (txt, clase, fn, arg) => el("button", { class: "btn " + clase, type: "button", "data-click": fn, "data-args": JSON.stringify(arg ? [arg] : []), texto: txt });
  if (p.estado === "ocupado") a.append(btn("✔ DISPONIBLE", "btn-gold", "marcarBox", true));
  else if (p.estado === "disponible") a.append(btn("Ocupado", "btn-ghost", "marcarBox", false));
  else if (p.estado === "llamando") a.append(btn("🔔 Volver a llamar", "btn-gold", "accionBox", "rellamar"), btn("No se presentó", "btn-ghost", "accionBox", "ausente"), btn("Ocupado", "btn-ghost", "marcarBox", false));
  else if (p.estado === "matriculando"){
    a.append(btn("Cerrar turno y liberar módulo", "btn-ghost", "accionBox", "terminar"));
    t.append(el("div", { class: "bp-s", texto: "Al pulsar «Finalizar» en la matrícula, el módulo vuelve solo a DISPONIBLE." }));
  }
}
async function refrescarBox(){
  if (!tokenInterno || !document.getElementById("scr-home").classList.contains("active") || boxOcupadoRpc) return;
  boxOcupadoRpc = true;
  try{
    const p = await rpc("mi_box", { p_clave: tokenInterno, p_box: boxNumero() });
    boxEstadoActual = p; if (p.estado !== "ocupado") boxMarcarUso(); pintarBox(p);
  }catch(e){ document.getElementById("boxEstado").textContent = e.message || "No se pudo leer el estado del módulo."; }
  finally{ boxOcupadoRpc = false; }
}
async function llamarBox(nombreRpc, extra){
  const est = document.getElementById("boxEstado"); est.textContent = "Enviando…";
  try{
    const p = await rpc(nombreRpc, { p_clave: tokenInterno, p_box: boxNumero(), ...(extra || {}) });
    boxEstadoActual = p; est.textContent = ""; pintarBox(p); return p;
  }catch(e){ est.textContent = e.message || "No se pudo avisar. Inténtalo nuevamente."; return null; }
}
function marcarBox(disponible){ boxMarcarUso(); return llamarBox("marcar_box", { p_disponible: !!disponible }); }
function accionBox(cual){ return llamarBox({ rellamar: "box_rellamar", ausente: "box_ausente", terminar: "box_terminar" }[cual]); }
// Se llaman desde el flujo de matrícula; si el funcionario no usa los turnos, no hacen nada y nunca interrumpen la matrícula
function boxEmpezarMatricula(){ if (tokenInterno && boxEnUso()) rpc("box_matriculando", { p_clave: tokenInterno, p_box: boxNumero() }).catch(e => console.error(e)); }
function boxTerminarMatricula(){ return (tokenInterno && boxEnUso()) ? rpc("box_terminar", { p_clave: tokenInterno, p_box: boxNumero() }).catch(e => console.error(e)) : Promise.resolve(); }
setInterval(refrescarBox, 3000);
// Al volver a esta pestaña se actualiza al tiro el estado del módulo (en segundo plano el navegador frena el reloj)
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") refrescarBox(); });
// Si se cierra la pestaña con la matrícula ya finalizada y sin volver al menú, el módulo se libera igual (petición que sobrevive al cierre)
window.addEventListener("pagehide", () => {
  if (!boxPorTerminar || !tokenInterno || !boxEnUso()) return;
  boxPorTerminar = false;
  try{
    fetch(SUPABASE_URL + "/rest/v1/rpc/box_terminar", { method: "POST", keepalive: true,
      headers: { "Content-Type": "application/json", apikey: SUPABASE_ANON_KEY, Authorization: "Bearer " + SUPABASE_ANON_KEY },
      body: JSON.stringify({ p_clave: tokenInterno, p_box: boxNumero() }) }).catch(() => {});
  }catch(e){ /* sin conexión: queda como estaba */ }
});
pintarBox(null);

/* ---------- Acceso del personal (clave interna → token de sesión) ---------- */
// Los apoderados que llegan por el QR (?apoderado) no pasan por esta pantalla.
function cerrarAcceso(){
  // Se avisa al servidor para que invalide los tokens (si falla, igual vencen solos)
  for (const t of [tokenInterno, tokenAdmin]) if (t) rpc("cerrar_sesion", { p_token: t }).catch(() => {});
  tokenInterno = null; tokenAdmin = null;
  try{ sessionStorage.removeItem("tokenInterno"); }catch(e){}
  document.getElementById("inputClaveInterna").value = ""; ponerVistaClave("inputClaveInterna", false);
  document.getElementById("accesoError").textContent = "";
  mostrar("scr-acceso");
}
async function entrarConClave(clave){
  const err = document.getElementById("accesoError");
  const btn = document.getElementById("btnAcceso");
  err.textContent = "";
  btn.disabled = true; btn.textContent = "Verificando…";
  try{
    const r = await rpc("iniciar_sesion", { p_clave: clave, p_rol: "interna" });
    if (!r || !r.ok){
      err.textContent = r && r.motivo === "bloqueado"
        ? "Demasiados intentos fallidos desde esta conexión. Espera " + (r.espera_minutos || 5) + " minutos."
        : "Clave incorrecta.";
      return false;
    }
    tokenInterno = r.token;
    try{ sessionStorage.setItem("tokenInterno", r.token); }catch(e){}
    mostrar("scr-home");
    return true;
  }catch(e){
    err.textContent = "No se pudo verificar la clave: " + e.message;
    return false;
  }finally{
    btn.disabled = false; btn.textContent = "Entrar";
    document.getElementById("inputClaveInterna").value = ""; ponerVistaClave("inputClaveInterna", false);
  }
}
document.getElementById("formAcceso").addEventListener("submit", e=>{
  e.preventDefault();
  const clave = document.getElementById("inputClaveInterna").value;
  if (!clave){ document.getElementById("accesoError").textContent = "Escribe la clave."; return; }
  entrarConClave(clave);
});
if (MODO_APODERADO){
  mostrar("scr-home");
} else if (tokenInterno){
  // Había una sesión en esta pestaña: el servidor comprueba que siga vigente
  rpc("validar_token", { p_token: tokenInterno })
    .then(rol => { if (rol) mostrar("scr-home"); else cerrarAcceso(); })
    .catch(() => cerrarAcceso());
}

/* ---------- Eventos (sin manejadores en línea: la política de seguridad de contenido no los permite) ----------
   Los elementos declaran su acción con data-click / data-change / data-input (+ data-args en JSON).
   Solo se pueden invocar las funciones de esta lista. */
const ACCIONES = {
  abrirCargarCodigo, abrirContadorFolio, volverALaFicha, pedirFinalizar, abrirControlFolios, matricularEnFolio, cancelarFolioFaltante, actualizarLugarTrabajo, aplicarFiltrosAdmin, cargarPrematricula, cerrar, cerrarAcceso,
  copiarLinkApoderado, descargarYVaciar, confirmarVaciar, descargarExcel, descargarExcelLibro, eliminarMatricula, finalizarMatricula, guardarContadorFolio,
  guardarFolioFicha, certificadoPdfFinal, certificadoPdfFicha, imprimirMemos, confirmarMatriculador, iniciarFicha, limpiarFiltrosAdmin, mostrar, mostrarQR, nuevaMatricula, pedirClaveAdmin,
  toggleSub, validarClave, volverInicio, alternarClave, verPrivacidad,
  // varios estudiantes y correo
  anadirEstudiante, cambiarTipo, pedirQuitarEstudiante, confirmarQuitarEstudiante, confirmarResumen, editarEstudianteResumen,
  reintentarCorreo, reenviarCorreo, confirmarReenvio, ejecutarReenvio,
  // cifrado de las matrículas
  pedirLlave, desbloquearLlave, bloquearLlaveAhora, abrirConvertir, convertirAntiguas, descargarRespaldoCifrado, copiarTabla,
  // botones de las filas del panel
  imprimirFichaMatricula, abrirFolioFicha, editarMatricula, confirmarEliminar,
  // aviso de box disponible (turnos)
  guardarBoxMeson, marcarBox, accionBox
};
function despachar(evento, atributo){
  const origen = evento.target.closest ? evento.target.closest(`[data-${atributo}]`) : null;
  if (!origen) return;
  const f = Object.prototype.hasOwnProperty.call(ACCIONES, origen.dataset[atributo]) ? ACCIONES[origen.dataset[atributo]] : null;
  if (!f) return;
  let args = [];
  try{ args = origen.dataset.args ? JSON.parse(origen.dataset.args) : []; }catch(e){ return; }
  if (Array.isArray(args)) f(...args);
}
document.addEventListener("click", e => despachar(e, "click"));
document.addEventListener("change", e => despachar(e, "change"));
document.addEventListener("input", e => despachar(e, "input"));

// El aviso de privacidad solo dice que los datos se guardan cifrados cuando el cifrado está realmente encendido
{ const f = document.getElementById("privCifrado"); if (f) f.hidden = !cifradoActivo(); }

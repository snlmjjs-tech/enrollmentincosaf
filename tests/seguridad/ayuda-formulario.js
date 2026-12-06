// Ayudas para las pruebas del formulario: nombres/apellidos separados y comunas en lista desplegable
'use strict';
// Llena «Nombres», «Apellido paterno» y «Apellido materno» a partir de un nombre completo («Nombres ApPat ApMat»)
async function llenaNombre(p, pref, completo) {
  const w = String(completo).trim().split(/\s+/);
  const mat = w.length > 2 ? w.pop() : '';
  const pat = w.length > 1 ? w.pop() : 'TEST';
  await p.fill(pref + '_nombres', w.join(' ')); await p.fill(pref + '_apPat', pat); await p.fill(pref + '_apMat', mat);
}
// Escribe una comuna (solo valen las de la Región de O'Higgins; cualquier otro texto de prueba se cambia por «San Fernando»)
async function llenaComuna(p, sel, valor) {
  const ok = ['San Fernando', 'Chimbarongo', 'Nancagua', 'Placilla', 'Santa Cruz', 'Rancagua'].includes(valor);
  await p.fill(sel, ok ? valor : 'San Fernando');
}
// Las demás pruebas escriben texto en minúsculas y mayúsculas mezcladas: se desactiva solo el forzado a MAYÚSCULAS de la página
function sinMayusculas(nav) {
  const nc = nav.newContext.bind(nav);
  nav.newContext = async o => { const c = await nc(o); await c.addInitScript(() => { window.FORZAR_MAYUSCULAS = false; }); return c; };
  nav.newPage = async o => (await nav.newContext(o)).newPage();
  return nav;
}
module.exports = { llenaNombre, llenaComuna, sinMayusculas };

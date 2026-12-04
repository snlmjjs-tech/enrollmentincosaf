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
module.exports = { llenaNombre, llenaComuna };

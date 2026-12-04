// Ayudas para las pruebas del formulario: nombres/apellidos separados y comunas en lista desplegable
'use strict';
// Llena «Nombres», «Apellido paterno» y «Apellido materno» a partir de un nombre completo («Nombres ApPat ApMat»)
async function llenaNombre(p, pref, completo) {
  const w = String(completo).trim().split(/\s+/);
  const mat = w.length > 2 ? w.pop() : '';
  const pat = w.length > 1 ? w.pop() : 'TEST';
  await p.fill(pref + '_nombres', w.join(' ')); await p.fill(pref + '_apPat', pat); await p.fill(pref + '_apMat', mat);
}
// Elige una comuna (si no está en la lista de Chile, como «Comuna TEST», la agrega para la prueba)
async function llenaComuna(p, sel, valor) {
  await p.evaluate(([s, v]) => { const e = document.querySelector(s); if (![...e.options].some(o => o.value === v)) e.add(new Option(v, v)); e.value = v; e.dispatchEvent(new Event('change', { bubbles: true })); }, [sel, valor]);
}
module.exports = { llenaNombre, llenaComuna };

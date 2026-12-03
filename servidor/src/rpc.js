// Ejecuta una función pública de PostgreSQL igual que PostgREST (la API de Supabase):
//  · una transacción por solicitud, con el rol «anon» y la dirección de red del cliente disponible para la función,
//  · COMMIT si la función termina bien, ROLLBACK si lanza un error.
// Solo se pueden invocar las funciones a las que el rol «anon» tiene permiso de ejecución (los mismos permisos que ya
// controlan el acceso en Supabase); las internas (que empiezan con «_») nunca se exponen.
'use strict';

const TTL_MS = 60_000;

function crearEjecutor(pool) {
  let cache = { hasta: 0, funciones: new Map() };

  async function cargarFunciones() {
    if (Date.now() < cache.hasta) return cache.funciones;
    const r = await pool.query(`
      select p.proname as nombre, p.proargnames as nombres,
             array(select format_type(t, null) from unnest(string_to_array(p.proargtypes::text, ' ')::oid[]) t) as tipos,
             p.proretset as conjunto
        from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.prokind = 'f' and p.proname !~ '^_'
         and has_function_privilege('anon', p.oid, 'execute')`);
    const funciones = new Map();
    for (const f of r.rows) {
      if (!funciones.has(f.nombre)) funciones.set(f.nombre, []);
      funciones.get(f.nombre).push({ nombres: f.nombres || [], tipos: f.tipos, conjunto: f.conjunto });
    }
    cache = { hasta: Date.now() + TTL_MS, funciones };
    return funciones;
  }

  // Lista de nombres expuestos (para pruebas y diagnóstico)
  async function expuestas() { return [...(await cargarFunciones()).keys()].sort(); }

  async function ejecutar(nombre, args, ip) {
    const funciones = await cargarFunciones();
    const sobrecargas = funciones.get(nombre);
    if (!sobrecargas) { const e = new Error(`función no encontrada: ${nombre}`); e.http = 404; e.codigo = 'PGRST202'; throw e; }
    const claves = Object.keys(args).sort().join(',');
    const f = sobrecargas.find(s => s.nombres.slice().sort().join(',') === claves);
    if (!f) { const e = new Error(`parámetros incorrectos para ${nombre}`); e.http = 404; e.codigo = 'PGRST202'; throw e; }
    const params = f.nombres.map((n, i) => `${n} => $${i + 1}::${f.tipos[i]}`).join(', ');
    const valores = f.nombres.map(n => (args[n] !== null && typeof args[n] === 'object') ? JSON.stringify(args[n]) : args[n]);
    const cliente = await pool.connect();
    try {
      await cliente.query('begin');
      await cliente.query('set local role anon');
      // Cabecera construida aquí: nunca se reenvía nada que haya escrito el cliente
      await cliente.query(`select set_config('request.headers', $1, true)`, [JSON.stringify({ 'cf-connecting-ip': ip })]);
      const q = f.conjunto ? `select * from public.${nombre}(${params})` : `select public.${nombre}(${params}) as r`;
      const res = await cliente.query(q, valores);
      await cliente.query('commit');
      if (f.conjunto) return res.rows.map(r => r[nombre]);
      return res.rows[0].r === undefined ? null : res.rows[0].r;
    } catch (e) {
      await cliente.query('rollback').catch(() => {});
      throw e;
    } finally { cliente.release(); }
  }
  return { ejecutar, expuestas };
}
module.exports = { crearEjecutor };

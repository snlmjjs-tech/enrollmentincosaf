-- =====================================================================================================
-- MIGRACIÓN 014 — «Control de folios» para el panel de encargados
-- =====================================================================================================
-- Qué hace: agrega la función control_folios(p_clave, p_desde), que lista los folios que NO tienen matrícula guardada (huecos) entre
-- p_desde y el último folio entregado, y para cada uno dice qué pasó: «reservado» (se entregó el número pero nunca se guardó),
-- «eliminado» (se guardó y se eliminó; con la hora) o «sin_registro». Solo lee datos y exige la sesión de encargados.
-- Es ADITIVA, no toca datos y se puede ejecutar más de una vez.
-- Cuándo ejecutarla: después de schema.sql y de las migraciones 002 a 013.
-- =====================================================================================================

create or replace function public.control_folios(p_clave text, p_desde integer default 1)
returns jsonb
language plpgsql security definer
set search_path = public, extensions
as $$
declare v_ult integer; v_desde integer := greatest(coalesce(p_desde, 1), 1); v_huecos jsonb;
begin
  perform public._exigir_clave(p_clave);
  select case when is_called then last_value else last_value - 1 end into v_ult from public.folio_2027_seq;
  select coalesce(jsonb_agg(h order by (h->>'folio')::int), '[]'::jsonb) into v_huecos
  from (
    select jsonb_build_object(
             'folio', g,
             'estado', case
                         when exists (select 1 from public.solicitudes s where g = any(s.folios) and s.estado = 'reservada') then 'reservado'
                         when exists (select 1 from public.auditoria a where a.accion = 'eliminar_matricula' and a.detalle->>'folio' = g::text) then 'eliminado'
                         else 'sin_registro' end,
             'momento', coalesce(
                (select max(a.momento) from public.auditoria a where a.accion = 'eliminar_matricula' and a.detalle->>'folio' = g::text),
                (select max(s.creada) from public.solicitudes s where g = any(s.folios) and s.estado = 'reservada'))) as h
    from generate_series(v_desde, greatest(v_ult, v_desde - 1)) g
    where not exists (select 1 from public.matriculas m where m.folio = g)
  ) x;
  return jsonb_build_object('ultimo', v_ult, 'desde', v_desde, 'huecos', v_huecos);
end;
$$;

revoke all on function public.control_folios(text, integer) from public, anon, authenticated;
grant execute on function public.control_folios(text, integer) to anon, authenticated;

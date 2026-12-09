-- =====================================================================================================
-- MIGRACIÓN 013 — Al eliminar una matrícula se registra QUIÉN la eliminó
-- =====================================================================================================
-- Qué hace: la función eliminar_matricula recibe ahora, además, el nombre de quien elimina (p_responsable, opcional) y lo deja
-- en el registro de auditoría junto al folio y la hora. No cambia nada más: el resto del comportamiento (retirar la solicitud si
-- queda vacía, exigir sesión del panel) es el de la migración 002. La página anterior sigue funcionando (el nombre es opcional).
-- Es ADITIVA, no toca datos y se puede ejecutar más de una vez.
-- Cuándo ejecutarla: después de schema.sql y de las migraciones 002 a 012.
-- =====================================================================================================

drop function if exists public.eliminar_matricula(text, uuid);

create or replace function public.eliminar_matricula(p_clave text, p_id uuid, p_responsable text default null)
returns void
language plpgsql security definer
set search_path = public, extensions
as $$
declare
  v_folio integer; v_sol uuid;
  v_resp text := nullif(left(trim(regexp_replace(coalesce(p_responsable, ''), '[[:cntrl:]<>]', '', 'g')), 80), '');
begin
  perform public._exigir_clave(p_clave);
  delete from public.matriculas where id = p_id returning folio, solicitud_id into v_folio, v_sol;
  if v_sol is not null then
    delete from public.solicitudes s where s.id = v_sol and not exists (select 1 from public.matriculas m where m.solicitud_id = s.id);
  end if;
  perform public._auditar(p_clave, 'eliminar_matricula', jsonb_build_object('id', p_id, 'folio', v_folio, 'responsable', v_resp));
end;
$$;

revoke all on function public.eliminar_matricula(text, uuid, text) from public, anon, authenticated;
grant execute on function public.eliminar_matricula(text, uuid, text) to anon, authenticated;

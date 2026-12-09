-- =====================================================================================================
-- MIGRACIÓN 013 — Para eliminar una matrícula hay que escribir una «clave de borrado»
-- =====================================================================================================
-- Qué hace: agrega config.clave_borrar_hash (la clave se guarda solo como hash, NUNCA en el código) y cambia eliminar_matricula para que
-- exija esa clave además de la sesión del panel. Devuelve true si eliminó y false si la clave es incorrecta; tras 5 fallos seguidos desde
-- la misma conexión se bloquea 5 minutos. Mientras no se defina la clave, NO se puede eliminar ninguna matrícula.
-- La clave se define aparte (ver «Claves» al final). Es ADITIVA, no toca datos de matrículas y se puede ejecutar más de una vez.
-- Cuándo ejecutarla: después de schema.sql y de las migraciones 002 a 012.
-- =====================================================================================================

alter table public.config add column if not exists clave_borrar_hash text;

drop function if exists public.eliminar_matricula(text, uuid);
drop function if exists public.eliminar_matricula(text, uuid, text);

create or replace function public.eliminar_matricula(p_clave text, p_id uuid, p_clave_borrar text default null)
returns boolean
language plpgsql security definer
set search_path = public, extensions
as $$
declare v_folio integer; v_sol uuid; v_ok boolean;
begin
  perform public._exigir_clave(p_clave);
  if public._bloqueado('borrar', 5, interval '5 minutes', 60) then
    raise exception 'demasiados_intentos: Demasiados intentos con la clave de borrado. Espera 5 minutos e inténtalo de nuevo.';
  end if;
  select (c.clave_borrar_hash is not null and c.clave_borrar_hash = extensions.crypt(coalesce(p_clave_borrar, ''), c.clave_borrar_hash))
    into v_ok from public.config c where c.id;
  if not coalesce(v_ok, false) then
    perform public._registrar_fallo('borrar');
    perform public._auditar(p_clave, 'eliminar_matricula_clave_incorrecta', jsonb_build_object('id', p_id));
    return false;
  end if;
  delete from public.matriculas where id = p_id returning folio, solicitud_id into v_folio, v_sol;
  if v_sol is not null then
    delete from public.solicitudes s where s.id = v_sol and not exists (select 1 from public.matriculas m where m.solicitud_id = s.id);
  end if;
  perform public._auditar(p_clave, 'eliminar_matricula', jsonb_build_object('id', p_id, 'folio', v_folio));
  return true;
end;
$$;

revoke all on function public.eliminar_matricula(text, uuid, text) from public, anon, authenticated;
grant execute on function public.eliminar_matricula(text, uuid, text) to anon, authenticated;

-- ---------- Claves ----------
-- Define o cambia la clave de borrado (reemplaza TEXTO por la clave elegida; no la subas a ningún repositorio):
--   update public.config set clave_borrar_hash = extensions.crypt('TEXTO', extensions.gen_salt('bf')) where id;

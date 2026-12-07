-- =====================================================================================================
-- MIGRACIÓN 010 — Interruptor del bloqueo por claves incorrectas (reversible)
-- =====================================================================================================
-- Qué hace: agrega config.bloqueo_login (por defecto TRUE = el bloqueo de 15 minutos tras varias claves incorrectas sigue
-- funcionando como siempre). Con FALSE, el ingreso de funcionarios y del panel NO se bloquea (los intentos fallidos se siguen
-- registrando). Los límites de códigos de pre-matrícula y del script de correo no cambian.
-- Es ADITIVA y se puede ejecutar más de una vez.
--
-- IMPORTANTE: sin el bloqueo, nada frena a quien intente adivinar una clave. Úsalo solo mientras las claves sean conocidas
-- y de prueba, o durante una capacitación, y vuelve a activarlo (ver abajo) antes de matricular con datos reales.
--
-- Para APAGAR el bloqueo:      update public.config set bloqueo_login = false where id;
-- Para ENCENDERLO de nuevo:    update public.config set bloqueo_login = true  where id;
-- Para LIBERAR a quien ya está bloqueado ahora mismo:  delete from public.intentos where ambito = 'login';
-- =====================================================================================================

do $$
begin
  if to_regprocedure('public._bloqueado(text, integer, interval, integer)') is null then
    raise exception 'Primero ejecuta supabase/schema.sql y las migraciones anteriores. No se hizo ningún cambio.';
  end if;
end $$;

alter table public.config add column if not exists bloqueo_login boolean not null default true;

create or replace function public._bloqueado(p_ambito text, p_max_ip integer, p_ventana interval, p_max_total integer)
returns boolean
language sql stable security definer
set search_path = public
as $$
  select case
    when p_ambito = 'login' and exists (select 1 from public.config where id and bloqueo_login = false) then false
    else coalesce(
      (select count(*) filter (where ip = public._ip()) >= p_max_ip or count(*) >= p_max_total
         from public.intentos
        where ambito = p_ambito and momento > now() - p_ventana),
      false)
  end;
$$;

revoke all on function public._bloqueado(text, integer, interval, integer) from public, anon, authenticated;

-- =====================================================================================================
-- MIGRACIÓN 011 — El bloqueo por claves incorrectas dura 5 minutos (antes 15)
-- =====================================================================================================
-- Qué hace: cambia de 15 a 5 minutos la espera cuando se superan los intentos fallidos de clave (ingreso de funcionarios y del
-- panel), incluidos los mensajes que ve el usuario. No cambia cuántos intentos se permiten ni los límites del script de correo
-- ni el de los códigos de pre-matrícula. Es ADITIVA y se puede ejecutar más de una vez.
-- (Si el bloqueo está apagado con config.bloqueo_login = false —migración 010—, esto no tiene efecto hasta volver a encenderlo.)
-- Cuándo ejecutarla: después de schema.sql y de las migraciones 002 a 010.
-- =====================================================================================================

do $$
begin
  if to_regprocedure('public.iniciar_sesion(text, text)') is null then
    raise exception 'Primero ejecuta supabase/schema.sql y las migraciones anteriores. No se hizo ningún cambio.';
  end if;
end $$;

create or replace function public.iniciar_sesion(p_clave text, p_rol text)
returns jsonb
language plpgsql security definer
set search_path = public, extensions
as $$
declare v_ok boolean; v_token text; v_expira timestamptz;
begin
  if p_rol not in ('interna', 'admin') then
    return jsonb_build_object('ok', false, 'motivo', 'rol');
  end if;
  if public._bloqueado('login', 10, interval '5 minutes', 300) then
    return jsonb_build_object('ok', false, 'motivo', 'bloqueado', 'espera_minutos', 5);
  end if;
  v_ok := case p_rol when 'admin' then public._clave_ok(p_clave) else public._clave_interna_ok(p_clave) end;
  if not v_ok then
    perform public._registrar_fallo('login');
    return jsonb_build_object('ok', false, 'motivo', 'clave');
  end if;
  v_expira := now() + case p_rol when 'admin' then interval '3 hours' else interval '12 hours' end;
  v_token := encode(extensions.gen_random_bytes(32), 'hex');
  insert into public.sesiones (token_hash, rol, expira, ip)
  values (public._hash_token(v_token), p_rol, v_expira, public._ip());
  insert into public.auditoria (accion, rol, ip) values ('inicio_sesion', p_rol, public._ip());
  return jsonb_build_object('ok', true, 'token', v_token, 'rol', p_rol, 'expira', v_expira);
end;
$$;

create or replace function public.cerrar_sesion(p_token text)
returns void
language sql security definer
set search_path = public, extensions
as $$ delete from public.sesiones where token_hash = public._hash_token(p_token); $$;

-- ¿Qué rol tiene este token? (null si no es válido o venció). Lo usa la página al recargar y el correo.
create or replace function public.validar_token(p_token text)
returns text
language sql stable security definer
set search_path = public, extensions
as $$
  select s.rol from public.sesiones s where s.token_hash = public._hash_token(p_token) and s.expira > now();
$$;

-- Funciones de la versión anterior (clave directa). Se mantienen solo durante la transición,
-- con límite de intentos. cerrar_transicion.sql las elimina.
create or replace function public.verificar_clave(p_clave text)
returns boolean
language plpgsql security definer
set search_path = public, extensions
as $$
begin
  if public._bloqueado('login', 10, interval '5 minutes', 300) then
    raise exception 'demasiados_intentos: Demasiados intentos fallidos. Espera 5 minutos e inténtalo de nuevo.';
  end if;
  if public._clave_ok(p_clave) then return true; end if;
  perform public._registrar_fallo('login');
  return false;
end;
$$;

create or replace function public.verificar_clave_interna(p_clave text)
returns boolean
language plpgsql security definer
set search_path = public, extensions
as $$
begin
  if public._bloqueado('login', 10, interval '5 minutes', 300) then
    raise exception 'demasiados_intentos: Demasiados intentos fallidos. Espera 5 minutos e inténtalo de nuevo.';
  end if;
  if public._clave_interna_ok(p_clave) then return true; end if;
  perform public._registrar_fallo('login');
  return false;
end;
$$;

-- =====================================================================================================
-- MIGRACIÓN 015 — Matricular a un alumno en un N° de ficha FALTANTE (papel existe, el sistema no lo guardó)
-- =====================================================================================================
-- Qué hace: agrega reservar_folio_faltante(p_clave, p_solicitud, p_folio). Es como reservar_folios, pero en vez de
-- entregar el siguiente número, reserva EXACTAMENTE el folio indicado, y solo si ese folio ya fue entregado
-- (<= último folio de la secuencia) y NO tiene matrícula guardada. Exige la sesión de encargados (panel).
-- Después se guarda con guardar_solicitud / guardar_solicitud_cifrada de siempre (el folio coincide con el reservado).
-- No consume números de la secuencia, así que no crea nuevos huecos. Es ADITIVA y se puede ejecutar más de una vez.
-- Cuándo ejecutarla: después de schema.sql y de las migraciones 002 a 014.
-- =====================================================================================================

create or replace function public.reservar_folio_faltante(p_clave text, p_solicitud uuid, p_folio integer)
returns jsonb
language plpgsql security definer
set search_path = public, extensions
as $$
declare v_s public.solicitudes; v_ult integer;
begin
  perform public._exigir_clave(p_clave);
  if p_solicitud is null then raise exception 'solicitud_invalida: falta el identificador de la solicitud'; end if;
  if p_folio is null or p_folio < 1 then raise exception 'folio_invalido: el número debe ser 1 o mayor'; end if;
  perform pg_advisory_xact_lock(40115);

  select * into v_s from public.solicitudes where id = p_solicitud for update;
  if found then
    if v_s.cantidad <> 1 or v_s.folios <> array[p_folio] then
      raise exception 'solicitud_invalida: la solicitud ya reservó otro número; empieza una solicitud nueva';
    end if;
    return jsonb_build_object('folios', to_jsonb(v_s.folios), 'estado', v_s.estado, 'repetida', true);
  end if;

  select case when is_called then last_value else last_value - 1 end into v_ult from public.folio_2027_seq;
  if p_folio > v_ult then
    raise exception 'folio_invalido: el N° % todavía no se ha entregado (el último entregado es el %)', p_folio, v_ult;
  end if;
  if exists (select 1 from public.matriculas m where m.folio = p_folio) then
    raise exception 'folio_en_uso: el N° % ya tiene una matrícula guardada', p_folio;
  end if;

  insert into public.solicitudes (id, cantidad, folios) values (p_solicitud, 1, array[p_folio]);
  perform public._auditar(p_clave, 'reservar_folio_faltante', jsonb_build_object('solicitud', p_solicitud, 'folio', p_folio));
  return jsonb_build_object('folios', to_jsonb(array[p_folio]), 'estado', 'reservada', 'repetida', false);
end;
$$;

revoke all on function public.reservar_folio_faltante(text, uuid, integer) from public, anon, authenticated;
grant execute on function public.reservar_folio_faltante(text, uuid, integer) to anon, authenticated;

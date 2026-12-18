-- =====================================================================================================
-- MIGRACIÓN 016 — Volver a enviar el correo de una matrícula cuyo correo ya figura «Enviado»
-- =====================================================================================================
-- Qué hace: agrega habilitar_reenvio(p_clave, p_solicitud). Solo con la sesión de encargados (panel), deja el correo de una solicitud
-- guardada otra vez como «pendiente» y con 0 intentos, para que el panel pueda reenviarlo (por ejemplo, el apoderado no lo recibió o
-- se corrigió su correo). No toca ningún dato de la matrícula y queda anotado en la auditoría. Es ADITIVA y se puede ejecutar más de una vez.
-- Cuándo ejecutarla: después de schema.sql y de las migraciones 002 a 015. Junto con ella hay que publicar la nueva versión del
-- Apps Script (apps-script/Code.gs), que ya no bloquea el reenvío pedido por el panel.
-- =====================================================================================================

create or replace function public.habilitar_reenvio(p_clave text, p_solicitud uuid)
returns void
language plpgsql security definer
set search_path = public, extensions
as $$
declare v_s public.solicitudes;
begin
  perform public._exigir_clave(p_clave);
  select * into v_s from public.solicitudes where id = p_solicitud for update;
  if not found then raise exception 'solicitud_invalida: la solicitud no existe'; end if;
  if v_s.estado <> 'guardada' then raise exception 'solicitud_invalida: la solicitud todavía no está guardada'; end if;
  if v_s.correo_estado = 'enviando' and v_s.correo_reservado > now() - interval '10 minutes' then
    raise exception 'solicitud_invalida: hay un envío en curso; espera unos minutos';
  end if;
  update public.solicitudes set correo_estado = 'pendiente', correo_intentos = 0 where id = p_solicitud;
  perform public._auditar(p_clave, 'habilitar_reenvio', jsonb_build_object('solicitud', p_solicitud, 'estado_anterior', v_s.correo_estado));
end;
$$;

revoke all on function public.habilitar_reenvio(text, uuid) from public, anon, authenticated;
grant execute on function public.habilitar_reenvio(text, uuid) to anon, authenticated;

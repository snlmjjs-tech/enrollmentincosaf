-- =====================================================================================================
-- MIGRACIÓN 005 — El diagnóstico del PIE y el detalle de salud NO se guardan en el sistema
-- =====================================================================================================
-- Qué hace: aunque llegue escrito, la base de datos VACÍA los campos «pieDiagnostico» y «saludDetalle» antes de guardar
-- una pre-matrícula o una matrícula sin cifrar (las cifradas ya vienen sin ese detalle desde la página, y el servidor no
-- puede leerlas). Así queda garantizado que ese dato no se almacena. Solo se guarda si el estudiante pertenece al PIE
-- y si tiene un problema de salud (Sí/No). El diagnóstico se escribe en el mesón y se imprime en la ficha.
-- Es ADITIVA: no cambia nada existente. Se puede ejecutar más de una vez. Después de schema.sql y de 002, 003 y 004.
-- (Las matrículas de prueba antiguas que tengan diagnóstico escrito se pueden limpiar con la consulta opcional del final.)
-- =====================================================================================================

do $$
begin
  if to_regprocedure('public._es_cifrado(jsonb)') is null then
    raise exception 'Primero ejecuta supabase/schema.sql y las migraciones 002, 003 y 004. No se hizo ningún cambio.';
  end if;
end $$;

create or replace function public._quitar_detalle_sensible(p jsonb)
returns jsonb
language sql immutable
as $$
  select case
    when jsonb_typeof(p) = 'object' and jsonb_typeof(p->'estudiante') = 'object' and not public._es_cifrado(p)
      then jsonb_set(p, '{estudiante}', (p->'estudiante') || jsonb_build_object('pieDiagnostico', '', 'saludDetalle', ''))
    else p end;
$$;
revoke all on function public._quitar_detalle_sensible(jsonb) from public, anon, authenticated;

create or replace function public._trg_sin_detalle_sensible()
returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
  new.datos := public._quitar_detalle_sensible(new.datos);
  return new;
end;
$$;
revoke all on function public._trg_sin_detalle_sensible() from public, anon, authenticated;

drop trigger if exists matriculas_sin_detalle on public.matriculas;
create trigger matriculas_sin_detalle before insert or update of datos on public.matriculas
  for each row execute function public._trg_sin_detalle_sensible();
drop trigger if exists prematriculas_sin_detalle on public.prematriculas;
create trigger prematriculas_sin_detalle before insert or update of datos on public.prematriculas
  for each row execute function public._trg_sin_detalle_sensible();

-- OPCIONAL (solo si hay fichas antiguas sin cifrar con diagnóstico escrito): vaciarlo ahora.
--   update public.matriculas set datos = datos where not public._es_cifrado(datos);
--   update public.prematriculas set datos = datos;

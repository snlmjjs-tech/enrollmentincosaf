-- =====================================================================================================
-- MIGRACIÓN 012 — Nómina de estudiantes 2027 para autocompletar la ficha (solo personal del colegio)
-- =====================================================================================================
-- Qué hace: crea la tabla PRIVADA `nomina` (sin acceso desde el navegador) y la función `buscar_nomina`, que solo responde
-- si se ingresó con la clave de funcionarios. Así, al escribir el RUT o el nombre del estudiante en el mesón, la ficha se
-- completa sola (nombres, apellidos, curso, especialidad y datos del apoderado). Las familias que usan el enlace de
-- pre-matrícula NO tienen acceso a esta búsqueda. La migración NO trae datos: la nómina se carga aparte (ver
-- tools/generar-sql-nomina.js). Es ADITIVA y se puede ejecutar más de una vez.
-- Cuándo ejecutarla: después de schema.sql y de las migraciones 002 a 011.
-- =====================================================================================================

do $$
begin
  if to_regprocedure('public._exigir_clave_interna(text)') is null then
    raise exception 'Primero ejecuta supabase/schema.sql y las migraciones anteriores. No se hizo ningún cambio.';
  end if;
end $$;

create table if not exists public.nomina (
  rut              text primary key,            -- sin puntos y con guion: 12345678-9 (K en mayúscula)
  nombres          text not null,
  apellido_pat     text not null default '',
  apellido_mat     text not null default '',
  curso            text,                        -- 1° Medio … 4° Medio
  especialidad     text,                        -- Contabilidad / Conectividad y Redes / Administración
  mencion          text,                        -- Logística / Recursos Humanos
  estado           text,                        -- Nuevo / Continúa / Se va
  apod_nombres     text,
  apod_ap_pat      text,
  apod_ap_mat      text,
  apod_celular     text,
  apod_correo      text
);
alter table public.nomina enable row level security;
revoke all on public.nomina from anon, authenticated;

-- Búsqueda por RUT (exacto) o por nombre (todas las palabras, sin importar tildes). Máximo 8 resultados.
create or replace function public.buscar_nomina(p_clave text, p_rut text, p_texto text default null)
returns jsonb
language plpgsql security definer
set search_path = public, extensions
as $$
declare
  v_rut text := upper(regexp_replace(coalesce(p_rut, ''), '[^0-9kK]', '', 'g'));
  v_pal text[];
  v_res jsonb;
begin
  perform public._exigir_clave_interna(p_clave);
  if length(v_rut) >= 8 then v_rut := substr(v_rut, 1, length(v_rut) - 1) || '-' || right(v_rut, 1); else v_rut := null; end if;
  v_pal := array(select w from regexp_split_to_table(
             translate(upper(coalesce(p_texto, '')), 'ÁÉÍÓÚÜ', 'AEIOUU'), '\s+') w
           where length(w) >= 2 limit 6);
  if v_rut is null and coalesce(array_length(v_pal, 1), 0) = 0 then return '[]'::jsonb; end if;
  if v_rut is null and length(array_to_string(v_pal, '')) < 4 then return '[]'::jsonb; end if;

  select coalesce(jsonb_agg(x.fila order by x.orden), '[]'::jsonb) into v_res
  from (
    select jsonb_build_object(
             'rut', n.rut, 'nombres', n.nombres, 'apellidoPaterno', n.apellido_pat, 'apellidoMaterno', n.apellido_mat,
             'curso', n.curso, 'especialidad', n.especialidad, 'mencion', n.mencion, 'estado', n.estado,
             'apoderado', jsonb_build_object('nombres', n.apod_nombres, 'apellidoPaterno', n.apod_ap_pat,
                          'apellidoMaterno', n.apod_ap_mat, 'celular', n.apod_celular, 'correo', n.apod_correo)) as fila,
           n.apellido_pat || n.apellido_mat || n.nombres as orden
    from public.nomina n
    where case when v_rut is not null then n.rut = v_rut
               else not exists (
                 select 1 from unnest(v_pal) w
                 where translate(upper(n.nombres || ' ' || n.apellido_pat || ' ' || n.apellido_mat), 'ÁÉÍÓÚÜ', 'AEIOUU') not like '%' || w || '%') end
    limit 8
  ) x;
  return v_res;
end;
$$;

revoke all on function public.buscar_nomina(text, text, text) from public, anon, authenticated;
grant execute on function public.buscar_nomina(text, text, text) to anon, authenticated;

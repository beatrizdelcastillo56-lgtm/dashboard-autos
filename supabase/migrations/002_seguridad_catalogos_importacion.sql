-- =========================================================
-- Seguridad por fila (RLS), permisos, catálogos e importación
-- =========================================================

-- ---------- Permisos base: nada para anónimos, sin DELETE para nadie ----------
revoke all on all tables in schema public from anon, public;
revoke all on all sequences in schema public from anon, public;
revoke delete, truncate on all tables in schema public from authenticated;
grant select on all tables in schema public to authenticated;
grant insert, update on public.marcas, public.segmentos, public.combustibles, public.transmisiones,
  public.modelos, public.sucursales, public.proveedores, public.vehiculos, public.compras_stock,
  public.ventas, public.monedas to authenticated;
revoke insert, update on public.perfiles from authenticated;
grant update (nombre, rol, activo) on public.perfiles to authenticated;
revoke insert, update on public.auditoria, public.lotes_importacion from authenticated;
alter default privileges in schema public revoke all on tables from anon;

-- ---------- RLS ----------
alter table public.perfiles enable row level security;
alter table public.auditoria enable row level security;
alter table public.lotes_importacion enable row level security;
alter table public.monedas enable row level security;

create policy perfiles_ver on public.perfiles for select to authenticated
  using (id = auth.uid() or public.es_admin());
create policy perfiles_admin on public.perfiles for update to authenticated
  using (public.es_admin()) with check (public.es_admin());

create policy auditoria_ver on public.auditoria for select to authenticated using (public.es_admin());
create policy lotes_ver on public.lotes_importacion for select to authenticated using (public.puede_leer());

create policy monedas_ver on public.monedas for select to authenticated using (public.puede_leer());
create policy monedas_crear on public.monedas for insert to authenticated with check (public.es_admin());
create policy monedas_editar on public.monedas for update to authenticated using (public.es_admin()) with check (public.es_admin());

-- Catálogos: todos leen, solo el administrador escribe
do $$
declare t text;
begin
  foreach t in array array['marcas','segmentos','combustibles','transmisiones','modelos','sucursales','proveedores'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy %1$s_ver on public.%1$I for select to authenticated using (public.puede_leer() and (eliminado_en is null or public.es_admin()))', t);
    execute format('create policy %1$s_crear on public.%1$I for insert to authenticated with check (public.es_admin())', t);
    execute format('create policy %1$s_editar on public.%1$I for update to authenticated using (public.es_admin()) with check (public.es_admin())', t);
  end loop;
  -- Operación: editor y administrador escriben; solo el administrador ve lo eliminado
  foreach t in array array['vehiculos','compras_stock','ventas'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy %1$s_ver on public.%1$I for select to authenticated using (public.puede_leer() and (eliminado_en is null or public.es_admin()))', t);
    execute format('create policy %1$s_crear on public.%1$I for insert to authenticated with check (public.puede_editar())', t);
    execute format('create policy %1$s_editar on public.%1$I for update to authenticated using (public.puede_editar()) with check (public.puede_editar())', t);
  end loop;
end $$;

-- Proveedores también los gestiona el editor (son parte del registro de compras)
drop policy proveedores_crear on public.proveedores;
drop policy proveedores_editar on public.proveedores;
create policy proveedores_crear on public.proveedores for insert to authenticated with check (public.puede_editar());
create policy proveedores_editar on public.proveedores for update to authenticated using (public.puede_editar()) with check (public.puede_editar());

-- ---------- Catálogos iniciales ----------
insert into public.monedas(codigo, nombre, simbolo) values ('GBP','Libra esterlina','£'), ('USD','Dólar estadounidense','US$'), ('PEN','Sol peruano','S/');
insert into public.marcas(nombre, pais) values ('BMW','Alemania');
insert into public.segmentos(codigo, nombre, descripcion) values
  ('sed','Sedán/hatch','Series 1 a 5'), ('suv','SUV','X1 a X7'), ('prem','Premium','M, i, Z y Series 6 a 8');
insert into public.combustibles(codigo, nombre, orden) values
  ('Diesel','Diésel',0), ('Petrol','Gasolina',1), ('Hybrid','Híbrido',2), ('Electric','Eléctrico',3), ('Other','Otro',4);
insert into public.transmisiones(codigo, nombre, orden) values
  ('Semi-Auto','Semiautomática',0), ('Automatic','Automática',1), ('Manual','Manual',2);

create or replace function public.segmento_de_modelo(p_nombre text) returns text
language sql immutable set search_path = '' as $$
  select case when p_nombre ~ '^X\d' then 'suv'
              when p_nombre ~ '^(M\d|i\d|Z\d|[678] Series)' then 'prem'
              else 'sed' end
$$;

insert into public.modelos(marca_id, segmento_id, nombre)
select (select id from public.marcas where nombre = 'BMW'),
       (select id from public.segmentos where codigo = public.segmento_de_modelo(n)), n
from unnest(array['3 Series','1 Series','2 Series','5 Series','4 Series','X1','X3','X5','X2','X4','M4','6 Series','Z4','7 Series','X6','X7','i3','8 Series','M5','M3','M2','i8','M6','Z3']) n;

-- ---------- Importación masiva (atómica) ----------
-- Formato de p_filas: [{"modelo":"X1","marca":"BMW","anio":2019,"precio":21000,"millas":12000,
--   "combustible":"Diesel","transmision":"Manual","cilindrada":2.0,"anio_venta":2025,"fecha_venta":null}]
create or replace function public._importar_ventas(p_archivo text, p_modo text, p_filas jsonb, p_origen text, p_crear_modelos boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_lote bigint; v_leidas int; v_ok int; v_rech int; v_det jsonb; v_reemp int := 0;
  v_marca smallint; v_anio_max int := extract(year from now())::int + 1;
begin
  perform set_config('app.sin_auditoria', 'on', true);
  select id into v_marca from public.marcas where nombre = 'BMW' and eliminado_en is null;

  create temp table _f on commit drop as
  select ord, trim(r->>'modelo') as modelo, coalesce(nullif(trim(r->>'marca'),''), 'BMW') as marca,
         (r->>'anio')::numeric::int as anio, (r->>'precio')::numeric as precio,
         greatest(coalesce((r->>'millas')::numeric, 0), 0)::int as millas,
         r->>'combustible' as combustible, r->>'transmision' as transmision,
         nullif((r->>'cilindrada')::numeric, 0) as cilindrada,
         coalesce((r->>'anio_venta')::numeric::int, extract(year from now())::int) as anio_venta,
         nullif(r->>'fecha_venta','')::date as fecha_venta,
         null::smallint as modelo_id, null::text as error, null::bigint as vid
  from jsonb_array_elements(p_filas) with ordinality as x(r, ord);
  get diagnostics v_leidas = row_count;

  if p_crear_modelos then
    insert into public.modelos(marca_id, segmento_id, nombre)
    select distinct on (lower(f.modelo)) coalesce(ma.id, v_marca), sg.id, f.modelo
    from _f f
    left join public.marcas ma on lower(ma.nombre) = lower(f.marca) and ma.eliminado_en is null
    join public.segmentos sg on sg.codigo = public.segmento_de_modelo(f.modelo)
    where f.modelo <> '' and not exists (
      select 1 from public.modelos m where lower(m.nombre) = lower(f.modelo) and m.eliminado_en is null);
  end if;

  update _f f set modelo_id = m.id from public.modelos m
   where lower(m.nombre) = lower(f.modelo) and m.eliminado_en is null;

  update _f set error = case
      when modelo_id is null then 'Modelo no registrado: ' || coalesce(modelo,'(vacío)')
      when anio is null or anio < 1990 or anio > v_anio_max then 'Año de fabricación inválido'
      when precio is null or precio <= 0 then 'Precio inválido'
      when cilindrada is not null and (cilindrada < 0 or cilindrada > 8) then 'Cilindrada inválida'
      when millas > 1000000 then 'Millas inválidas'
      when anio_venta < anio - 1 or anio_venta > v_anio_max then 'Año de venta inválido'
    end;

  select count(*) filter (where error is null), count(*) filter (where error is not null),
         (select jsonb_agg(jsonb_build_object('fila', ord, 'error', error)) from (select ord, error from _f where error is not null order by ord limit 200) e)
    into v_ok, v_rech, v_det from _f;

  if v_ok = 0 then raise exception 'Ninguna fila válida para importar.'; end if;

  if p_modo = 'reemplazar' then
    update public.ventas set eliminado_en = now() where eliminado_en is null;
    get diagnostics v_reemp = row_count;
    update public.vehiculos set eliminado_en = now() where eliminado_en is null and estado = 'vendido';
  end if;

  insert into public.lotes_importacion(archivo, modo, filas_leidas, filas_insertadas, filas_rechazadas, detalle_rechazos, usuario_id)
  values (p_archivo, p_modo, v_leidas, v_ok, v_rech, v_det, auth.uid()) returning id into v_lote;

  update _f set vid = nextval(pg_get_serial_sequence('public.vehiculos','id')) where error is null;

  insert into public.vehiculos(id, modelo_id, anio_fabricacion, combustible_id, transmision_id, cilindrada, millas, estado)
  overriding system value
  select f.vid, f.modelo_id, f.anio, c.id, t.id, f.cilindrada, f.millas, 'vendido'
  from _f f left join public.combustibles c on c.codigo = f.combustible
            left join public.transmisiones t on t.codigo = f.transmision
  where f.error is null;

  insert into public.ventas(vehiculo_id, anio_venta, fecha_venta, precio, moneda, millas_al_vender, origen, lote_id)
  select vid, coalesce(extract(year from fecha_venta)::int, anio_venta), fecha_venta, precio, 'GBP', millas, p_origen, v_lote
  from _f where error is null;

  insert into public.auditoria(tabla, registro_id, accion, datos_despues, usuario_id, usuario_email)
  values ('lotes_importacion', v_lote::text, 'IMPORTAR',
          jsonb_build_object('archivo', p_archivo, 'modo', p_modo, 'insertadas', v_ok, 'rechazadas', v_rech, 'ventas_reemplazadas', v_reemp),
          auth.uid(), (select email from public.perfiles where id = auth.uid()));

  return jsonb_build_object('lote', v_lote, 'leidas', v_leidas, 'insertadas', v_ok, 'rechazadas', v_rech,
                            'reemplazadas', v_reemp, 'detalle', coalesce(v_det, '[]'::jsonb));
end $$;
revoke all on function public._importar_ventas(text, text, jsonb, text, boolean) from public, anon, authenticated;

create or replace function public.importar_ventas(p_archivo text, p_modo text, p_filas jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if not public.puede_editar() then raise exception 'No tiene permiso para importar.'; end if;
  if p_modo not in ('agregar','reemplazar') then raise exception 'Modo inválido.'; end if;
  if p_modo = 'reemplazar' and not public.es_admin() then raise exception 'Solo un administrador puede reemplazar los datos.'; end if;
  if jsonb_typeof(p_filas) <> 'array' or jsonb_array_length(p_filas) = 0 then raise exception 'El archivo no tiene filas.'; end if;
  if jsonb_array_length(p_filas) > 50000 then raise exception 'Máximo 50,000 filas por importación.'; end if;
  return public._importar_ventas(left(p_archivo, 200), p_modo, p_filas, 'importacion', public.es_admin());
end $$;
revoke all on function public.importar_ventas(text, text, jsonb) from public, anon;
grant execute on function public.importar_ventas(text, text, jsonb) to authenticated;

-- Funciones auxiliares: solo para usuarios autenticados
revoke all on function public.rol_actual(), public.es_admin(), public.puede_editar(), public.puede_leer() from public, anon;
grant execute on function public.rol_actual(), public.es_admin(), public.puede_editar(), public.puede_leer() to authenticated;
revoke all on function public.crear_perfil(), public.proteger_perfiles(), public.auditar(), public.set_metadatos(),
  public.sync_estado_vehiculo(), public.validar_vehiculo(), public.validar_venta(), public.validar_compra() from public, anon, authenticated;

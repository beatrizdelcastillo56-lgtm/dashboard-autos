-- =========================================================
-- Funciones que usa la app (respetan RLS: security invoker)
-- =========================================================

-- Datos compactos para el dashboard de un año de ventas
create or replace function public.datos_dashboard(p_anio int)
returns jsonb language sql stable security invoker set search_path = '' as $$
  with s as (
    select row_number() over (order by v.venta_id) as rn, v.modelo_id, v.anio_fabricacion, v.precio, v.millas, v.cilindrada,
           tr.orden as t, co.orden as f
    from public.v_ventas v
    left join public.transmisiones tr on tr.id = v.transmision_id
    left join public.combustibles co on co.id = v.combustible_id
    where v.anio_venta = p_anio
  ), mods as (
    select array_agg(modelo_id order by modelo_id) as ids,
           array_agg(m.nombre order by modelo_id) as nombres
    from (select distinct modelo_id from s) d join public.modelos m on m.id = d.modelo_id
  )
  select jsonb_build_object(
    'anio', p_anio,
    'models', coalesce((select to_jsonb(nombres) from mods), '[]'::jsonb),
    'rows', jsonb_build_object(
      'm', coalesce(jsonb_agg(array_position((select ids from mods), s.modelo_id) - 1 order by s.rn), '[]'::jsonb),
      'y', coalesce(jsonb_agg(s.anio_fabricacion order by s.rn), '[]'::jsonb),
      'p', coalesce(jsonb_agg(s.precio order by s.rn), '[]'::jsonb),
      't', coalesce(jsonb_agg(coalesce(s.t, -1) order by s.rn), '[]'::jsonb),
      'k', coalesce(jsonb_agg(s.millas order by s.rn), '[]'::jsonb),
      'f', coalesce(jsonb_agg(coalesce(s.f, -1) order by s.rn), '[]'::jsonb),
      'e', coalesce(jsonb_agg(coalesce(s.cilindrada, 0) order by s.rn), '[]'::jsonb)))
  from s
$$;

create or replace function public.anios_venta()
returns table(anio int, ventas bigint) language sql stable security invoker set search_path = '' as $$
  select anio_venta::int, count(*) from public.v_ventas group by 1 order by 1 desc
$$;

-- Guardar una venta (y su vehículo) en una sola transacción
-- p_vehiculo: {modelo_id, anio_fabricacion, combustible_id, transmision_id, cilindrada, millas, vin, placa, sucursal_id}
-- p_venta:    {fecha_venta, anio_venta, precio, moneda, millas_al_vender, sucursal_id, notas}
create or replace function public.guardar_venta(p_venta_id bigint, p_vehiculo_id bigint, p_vehiculo jsonb, p_venta jsonb)
returns bigint language plpgsql security invoker set search_path = '' as $$
declare v_veh bigint := p_vehiculo_id; v_id bigint := p_venta_id;
begin
  if not public.puede_editar() then raise exception 'No tiene permiso para guardar ventas.'; end if;
  if v_id is not null then
    select vehiculo_id into v_veh from public.ventas where id = v_id and eliminado_en is null;
    if v_veh is null then raise exception 'La venta no existe o fue eliminada.'; end if;
  end if;

  if v_veh is null then
    insert into public.vehiculos(modelo_id, anio_fabricacion, combustible_id, transmision_id, cilindrada, millas, vin, placa, sucursal_id)
    values ((p_vehiculo->>'modelo_id')::smallint, (p_vehiculo->>'anio_fabricacion')::smallint,
            nullif(p_vehiculo->>'combustible_id','')::smallint, nullif(p_vehiculo->>'transmision_id','')::smallint,
            nullif(p_vehiculo->>'cilindrada','')::numeric, coalesce(nullif(p_vehiculo->>'millas','')::int, 0),
            p_vehiculo->>'vin', p_vehiculo->>'placa', nullif(p_vehiculo->>'sucursal_id','')::smallint)
    returning id into v_veh;
  elsif p_vehiculo is not null then
    update public.vehiculos set
      modelo_id = (p_vehiculo->>'modelo_id')::smallint,
      anio_fabricacion = (p_vehiculo->>'anio_fabricacion')::smallint,
      combustible_id = nullif(p_vehiculo->>'combustible_id','')::smallint,
      transmision_id = nullif(p_vehiculo->>'transmision_id','')::smallint,
      cilindrada = nullif(p_vehiculo->>'cilindrada','')::numeric,
      millas = coalesce(nullif(p_vehiculo->>'millas','')::int, 0),
      vin = p_vehiculo->>'vin', placa = p_vehiculo->>'placa',
      sucursal_id = nullif(p_vehiculo->>'sucursal_id','')::smallint
    where id = v_veh and eliminado_en is null;
    if not found then raise exception 'El vehículo no existe o fue eliminado.'; end if;
  end if;

  if v_id is null then
    insert into public.ventas(vehiculo_id, sucursal_id, fecha_venta, anio_venta, precio, moneda, millas_al_vender, origen, notas)
    values (v_veh, nullif(p_venta->>'sucursal_id','')::smallint, nullif(p_venta->>'fecha_venta','')::date,
            coalesce(extract(year from nullif(p_venta->>'fecha_venta','')::date)::int, (p_venta->>'anio_venta')::int),
            (p_venta->>'precio')::numeric, coalesce(nullif(p_venta->>'moneda',''), 'GBP'),
            nullif(p_venta->>'millas_al_vender','')::int, 'manual', nullif(trim(p_venta->>'notas'),''))
    returning id into v_id;
  else
    update public.ventas set
      sucursal_id = nullif(p_venta->>'sucursal_id','')::smallint,
      fecha_venta = nullif(p_venta->>'fecha_venta','')::date,
      anio_venta = coalesce(extract(year from nullif(p_venta->>'fecha_venta','')::date)::int, (p_venta->>'anio_venta')::int),
      precio = (p_venta->>'precio')::numeric,
      moneda = coalesce(nullif(p_venta->>'moneda',''), 'GBP'),
      millas_al_vender = nullif(p_venta->>'millas_al_vender','')::int,
      notas = nullif(trim(p_venta->>'notas'),'')
    where id = v_id;
  end if;
  return v_id;
end $$;

-- Registrar o editar una compra de stock (y su vehículo)
-- p_compra: {proveedor_id, sucursal_id, fecha_compra, costo, moneda, notas}
create or replace function public.guardar_compra(p_vehiculo_id bigint, p_vehiculo jsonb, p_compra jsonb)
returns bigint language plpgsql security invoker set search_path = '' as $$
declare v_veh bigint := p_vehiculo_id; v_compra bigint;
begin
  if not public.puede_editar() then raise exception 'No tiene permiso para registrar compras.'; end if;
  if v_veh is null then
    insert into public.vehiculos(modelo_id, anio_fabricacion, combustible_id, transmision_id, cilindrada, millas, vin, placa, sucursal_id, notas)
    values ((p_vehiculo->>'modelo_id')::smallint, (p_vehiculo->>'anio_fabricacion')::smallint,
            nullif(p_vehiculo->>'combustible_id','')::smallint, nullif(p_vehiculo->>'transmision_id','')::smallint,
            nullif(p_vehiculo->>'cilindrada','')::numeric, coalesce(nullif(p_vehiculo->>'millas','')::int, 0),
            p_vehiculo->>'vin', p_vehiculo->>'placa', nullif(p_compra->>'sucursal_id','')::smallint, nullif(trim(p_vehiculo->>'notas'),''))
    returning id into v_veh;
  else
    update public.vehiculos set
      modelo_id = (p_vehiculo->>'modelo_id')::smallint,
      anio_fabricacion = (p_vehiculo->>'anio_fabricacion')::smallint,
      combustible_id = nullif(p_vehiculo->>'combustible_id','')::smallint,
      transmision_id = nullif(p_vehiculo->>'transmision_id','')::smallint,
      cilindrada = nullif(p_vehiculo->>'cilindrada','')::numeric,
      millas = coalesce(nullif(p_vehiculo->>'millas','')::int, 0),
      vin = p_vehiculo->>'vin', placa = p_vehiculo->>'placa',
      sucursal_id = nullif(p_compra->>'sucursal_id','')::smallint,
      notas = nullif(trim(p_vehiculo->>'notas'),'')
    where id = v_veh and eliminado_en is null;
    if not found then raise exception 'El vehículo no existe o fue eliminado.'; end if;
  end if;

  select id into v_compra from public.compras_stock where vehiculo_id = v_veh and eliminado_en is null;
  if v_compra is null then
    insert into public.compras_stock(vehiculo_id, proveedor_id, sucursal_id, fecha_compra, costo, moneda, millas_al_comprar, notas)
    values (v_veh, nullif(p_compra->>'proveedor_id','')::int, nullif(p_compra->>'sucursal_id','')::smallint,
            (p_compra->>'fecha_compra')::date, (p_compra->>'costo')::numeric, coalesce(nullif(p_compra->>'moneda',''),'GBP'),
            coalesce(nullif(p_vehiculo->>'millas','')::int, 0), nullif(trim(p_compra->>'notas'),''));
  else
    update public.compras_stock set
      proveedor_id = nullif(p_compra->>'proveedor_id','')::int,
      sucursal_id = nullif(p_compra->>'sucursal_id','')::smallint,
      fecha_compra = (p_compra->>'fecha_compra')::date,
      costo = (p_compra->>'costo')::numeric,
      moneda = coalesce(nullif(p_compra->>'moneda',''),'GBP'),
      notas = nullif(trim(p_compra->>'notas'),'')
    where id = v_compra;
  end if;
  return v_veh;
end $$;

-- Eliminar / restaurar (borrado lógico; el trigger exige rol administrador)
create or replace function public.eliminar_registro(p_tabla text, p_id bigint, p_restaurar boolean default false)
returns void language plpgsql security invoker set search_path = '' as $$
begin
  if not public.es_admin() then raise exception 'Solo un administrador puede eliminar o restaurar.'; end if;
  if p_tabla not in ('ventas','vehiculos','proveedores','modelos','marcas','sucursales') then
    raise exception 'Tabla no permitida.';
  end if;
  if p_tabla = 'vehiculos' and not p_restaurar then
    if exists (select 1 from public.ventas where vehiculo_id = p_id and eliminado_en is null) then
      raise exception 'El vehículo tiene una venta activa: elimine primero la venta.';
    end if;
    update public.compras_stock set eliminado_en = now() where vehiculo_id = p_id and eliminado_en is null;
  end if;
  if p_tabla = 'vehiculos' and p_restaurar then
    update public.compras_stock set eliminado_en = null
     where id = (select id from public.compras_stock where vehiculo_id = p_id order by eliminado_en desc nulls first limit 1);
  end if;
  if p_tabla = 'ventas' and p_restaurar then
    update public.vehiculos set eliminado_en = null
     where id = (select vehiculo_id from public.ventas where id = p_id) and eliminado_en is not null;
  end if;
  if p_tabla = 'modelos' and not p_restaurar and exists (
      select 1 from public.vehiculos where modelo_id = p_id and eliminado_en is null) then
    raise exception 'El modelo tiene vehículos registrados; no se puede eliminar.';
  end if;
  if p_tabla = 'marcas' and not p_restaurar and exists (
      select 1 from public.modelos where marca_id = p_id and eliminado_en is null) then
    raise exception 'La marca tiene modelos activos; no se puede eliminar.';
  end if;
  execute format('update public.%I set eliminado_en = %s where id = $1', p_tabla,
                 case when p_restaurar then 'null' else 'now()' end) using p_id;
  if not found then raise exception 'Registro no encontrado.'; end if;
end $$;

-- Ventas eliminadas (solo visibles para el administrador por RLS)
create or replace view public.v_ventas_eliminadas with (security_invoker = true) as
select s.id as venta_id, s.anio_venta, s.fecha_venta, s.precio, s.moneda, m.nombre as modelo, v.anio_fabricacion,
       s.eliminado_en, p.email as eliminado_por
from public.ventas s
join public.vehiculos v on v.id = s.vehiculo_id
join public.modelos m on m.id = v.modelo_id
left join public.perfiles p on p.id = s.eliminado_por
where s.eliminado_en is not null;

revoke all on function public.datos_dashboard(int), public.anios_venta(),
  public.guardar_venta(bigint, bigint, jsonb, jsonb), public.guardar_compra(bigint, jsonb, jsonb),
  public.eliminar_registro(text, bigint, boolean) from public, anon;
grant execute on function public.datos_dashboard(int), public.anios_venta(),
  public.guardar_venta(bigint, bigint, jsonb, jsonb), public.guardar_compra(bigint, jsonb, jsonb),
  public.eliminar_registro(text, bigint, boolean) to authenticated;
revoke all on public.v_ventas, public.v_stock, public.v_ventas_eliminadas from anon;
grant select on public.v_ventas, public.v_stock, public.v_ventas_eliminadas to authenticated;

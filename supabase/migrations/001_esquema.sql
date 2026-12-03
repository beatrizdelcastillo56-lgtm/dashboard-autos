-- =========================================================
-- Dashboard de autos usados: esquema relacional
-- =========================================================

-- ---------- Seguridad: perfiles y roles ----------
create table public.perfiles (
  id            uuid primary key references auth.users(id) on delete cascade,
  email         text not null unique,
  nombre        text,
  rol           text not null default 'lector' check (rol in ('admin','editor','lector')),
  activo        boolean not null default false,
  creado_en     timestamptz not null default now(),
  actualizado_en timestamptz not null default now()
);
comment on table public.perfiles is 'Usuarios de la app con su rol. Nuevos usuarios entran como lector inactivo.';

create or replace function public.rol_actual() returns text
language sql stable security definer set search_path = '' as $$
  select rol from public.perfiles where id = auth.uid() and activo
$$;
create or replace function public.es_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(public.rol_actual() = 'admin', false)
$$;
create or replace function public.puede_editar() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(public.rol_actual() in ('admin','editor'), false)
$$;
create or replace function public.puede_leer() returns boolean
language sql stable security definer set search_path = '' as $$
  select public.rol_actual() is not null
$$;

-- Crea el perfil al registrarse. El primer administrador se define por correo.
create or replace function public.crear_perfil() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.perfiles(id, email, nombre, rol, activo)
  values (new.id, new.email,
          coalesce(new.raw_user_meta_data->>'nombre', split_part(new.email,'@',1)),
          case when lower(new.email) = 'beatrizdelcastillo56@gmail.com' then 'admin' else 'lector' end,
          lower(new.email) = 'beatrizdelcastillo56@gmail.com');
  return new;
end $$;
create trigger trg_crear_perfil after insert on auth.users
  for each row execute function public.crear_perfil();

-- No permitir quedarse sin administradores activos
create or replace function public.proteger_perfiles() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  new.actualizado_en := now();
  if old.rol = 'admin' and old.activo and (new.rol <> 'admin' or not new.activo) then
    if (select count(*) from public.perfiles where rol = 'admin' and activo and id <> old.id) = 0 then
      raise exception 'Debe quedar al menos un administrador activo.';
    end if;
  end if;
  if new.email <> old.email or new.id <> old.id then
    raise exception 'El correo y el identificador del usuario no se pueden cambiar aquí.';
  end if;
  return new;
end $$;
create trigger trg_proteger_perfiles before update on public.perfiles
  for each row execute function public.proteger_perfiles();

-- ---------- Auditoría ----------
create table public.auditoria (
  id           bigint generated always as identity primary key,
  tabla        text not null,
  registro_id  text not null,
  accion       text not null check (accion in ('CREAR','MODIFICAR','ELIMINAR','RESTAURAR','BORRAR_FISICO','IMPORTAR')),
  datos_antes  jsonb,
  datos_despues jsonb,
  usuario_id   uuid references public.perfiles(id) on delete set null,
  usuario_email text,
  fecha        timestamptz not null default now()
);
create index on public.auditoria (tabla, registro_id);
create index on public.auditoria (fecha desc);
comment on table public.auditoria is 'Bitácora inmutable de cambios. Se llena solo por triggers.';

create or replace function public.auditar() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_accion text; v_id text; v_email text;
begin
  if coalesce(current_setting('app.sin_auditoria', true), '') = 'on' then
    return coalesce(new, old);
  end if;
  select email into v_email from public.perfiles where id = auth.uid();
  if tg_op = 'INSERT' then v_accion := 'CREAR'; v_id := (to_jsonb(new)->>'id');
  elsif tg_op = 'DELETE' then v_accion := 'BORRAR_FISICO'; v_id := (to_jsonb(old)->>'id');
  else
    v_id := (to_jsonb(new)->>'id');
    if (to_jsonb(old)->>'eliminado_en') is null and (to_jsonb(new)->>'eliminado_en') is not null then v_accion := 'ELIMINAR';
    elsif (to_jsonb(old)->>'eliminado_en') is not null and (to_jsonb(new)->>'eliminado_en') is null then v_accion := 'RESTAURAR';
    else v_accion := 'MODIFICAR'; end if;
  end if;
  insert into public.auditoria(tabla, registro_id, accion, datos_antes, datos_despues, usuario_id, usuario_email)
  values (tg_table_name, coalesce(v_id, (to_jsonb(coalesce(new, old))->>'codigo')), v_accion,
          case when tg_op <> 'INSERT' then to_jsonb(old) end,
          case when tg_op <> 'DELETE' then to_jsonb(new) end,
          auth.uid(), v_email);
  return coalesce(new, old);
end $$;

-- Metadatos comunes y control del borrado lógico
create or replace function public.set_metadatos() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    new.creado_en := now();
    new.creado_por := coalesce(auth.uid(), new.creado_por);
    if new.eliminado_en is not null and not public.es_admin() and auth.uid() is not null then
      raise exception 'No puede crear registros eliminados.';
    end if;
  else
    new.creado_en := old.creado_en; new.creado_por := old.creado_por;
    new.actualizado_en := now();
    new.actualizado_por := auth.uid();
    if new.eliminado_en is distinct from old.eliminado_en then
      if auth.uid() is not null and not public.es_admin() then
        raise exception 'Solo un administrador puede eliminar o restaurar registros.';
      end if;
      new.eliminado_por := case when new.eliminado_en is null then null else auth.uid() end;
    else
      new.eliminado_por := old.eliminado_por;
    end if;
  end if;
  return new;
end $$;

-- ---------- Catálogos ----------
create table public.monedas (
  codigo   char(3) primary key check (codigo ~ '^[A-Z]{3}$'),
  nombre   text not null,
  simbolo  text not null,
  activo   boolean not null default true
);

create table public.marcas (
  id      smallint generated always as identity primary key,
  nombre  text not null,
  pais    text,
  creado_en timestamptz not null default now(), creado_por uuid, actualizado_en timestamptz, actualizado_por uuid,
  eliminado_en timestamptz, eliminado_por uuid
);
create unique index marcas_nombre_uq on public.marcas (lower(nombre)) where eliminado_en is null;

create table public.segmentos (
  id      smallint generated always as identity primary key,
  codigo  text not null unique check (codigo ~ '^[a-z_]+$'),
  nombre  text not null,
  descripcion text,
  creado_en timestamptz not null default now(), creado_por uuid, actualizado_en timestamptz, actualizado_por uuid,
  eliminado_en timestamptz, eliminado_por uuid
);

create table public.combustibles (
  id      smallint generated always as identity primary key,
  codigo  text not null unique,
  nombre  text not null,
  orden   smallint not null default 0,
  creado_en timestamptz not null default now(), creado_por uuid, actualizado_en timestamptz, actualizado_por uuid,
  eliminado_en timestamptz, eliminado_por uuid
);

create table public.transmisiones (
  id      smallint generated always as identity primary key,
  codigo  text not null unique,
  nombre  text not null,
  orden   smallint not null default 0,
  creado_en timestamptz not null default now(), creado_por uuid, actualizado_en timestamptz, actualizado_por uuid,
  eliminado_en timestamptz, eliminado_por uuid
);

create table public.modelos (
  id          smallint generated always as identity primary key,
  marca_id    smallint not null references public.marcas(id),
  segmento_id smallint not null references public.segmentos(id),
  nombre      text not null check (length(trim(nombre)) between 1 and 60),
  creado_en timestamptz not null default now(), creado_por uuid, actualizado_en timestamptz, actualizado_por uuid,
  eliminado_en timestamptz, eliminado_por uuid
);
create unique index modelos_marca_nombre_uq on public.modelos (marca_id, lower(nombre)) where eliminado_en is null;
create index on public.modelos (segmento_id);

create table public.sucursales (
  id      smallint generated always as identity primary key,
  nombre  text not null check (length(trim(nombre)) between 1 and 80),
  ciudad  text,
  direccion text,
  activo  boolean not null default true,
  creado_en timestamptz not null default now(), creado_por uuid, actualizado_en timestamptz, actualizado_por uuid,
  eliminado_en timestamptz, eliminado_por uuid
);
create unique index sucursales_nombre_uq on public.sucursales (lower(nombre)) where eliminado_en is null;

create table public.proveedores (
  id        integer generated always as identity primary key,
  nombre    text not null check (length(trim(nombre)) between 1 and 120),
  id_fiscal text,
  tipo      text not null default 'particular' check (tipo in ('subasta','particular','concesionario','leasing','otro')),
  contacto  text,
  telefono  text,
  email     text check (email is null or email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  activo    boolean not null default true,
  creado_en timestamptz not null default now(), creado_por uuid, actualizado_en timestamptz, actualizado_por uuid,
  eliminado_en timestamptz, eliminado_por uuid
);
create unique index proveedores_idfiscal_uq on public.proveedores (id_fiscal) where id_fiscal is not null and eliminado_en is null;

-- ---------- Operación ----------
create table public.lotes_importacion (
  id          bigint generated always as identity primary key,
  archivo     text not null,
  modo        text not null check (modo in ('agregar','reemplazar','historico')),
  filas_leidas     integer not null default 0,
  filas_insertadas integer not null default 0,
  filas_duplicadas integer not null default 0,
  filas_rechazadas integer not null default 0,
  detalle_rechazos jsonb,
  usuario_id  uuid references public.perfiles(id) on delete set null,
  fecha       timestamptz not null default now()
);

create table public.vehiculos (
  id              bigint generated always as identity primary key,
  modelo_id       smallint not null references public.modelos(id),
  anio_fabricacion smallint not null,
  combustible_id  smallint references public.combustibles(id),
  transmision_id  smallint references public.transmisiones(id),
  cilindrada      numeric(3,1) check (cilindrada is null or cilindrada between 0 and 8),
  millas          integer not null default 0 check (millas between 0 and 1000000),
  vin             text check (vin is null or vin ~ '^[A-HJ-NPR-Z0-9]{17}$'),
  placa           text check (placa is null or length(trim(placa)) between 3 and 12),
  sucursal_id     smallint references public.sucursales(id),
  estado          text not null default 'en_stock' check (estado in ('en_stock','vendido','baja')),
  notas           text,
  creado_en timestamptz not null default now(), creado_por uuid, actualizado_en timestamptz, actualizado_por uuid,
  eliminado_en timestamptz, eliminado_por uuid
);
create unique index vehiculos_vin_uq on public.vehiculos (vin) where vin is not null and eliminado_en is null;
create unique index vehiculos_placa_uq on public.vehiculos (upper(placa)) where placa is not null and eliminado_en is null;
create index on public.vehiculos (modelo_id);
create index on public.vehiculos (estado) where eliminado_en is null;

create table public.compras_stock (
  id            bigint generated always as identity primary key,
  vehiculo_id   bigint not null references public.vehiculos(id),
  proveedor_id  integer references public.proveedores(id),
  sucursal_id   smallint references public.sucursales(id),
  fecha_compra  date not null,
  costo         numeric(12,2) not null check (costo > 0),
  moneda        char(3) not null default 'GBP' references public.monedas(codigo),
  millas_al_comprar integer check (millas_al_comprar is null or millas_al_comprar >= 0),
  notas         text,
  creado_en timestamptz not null default now(), creado_por uuid, actualizado_en timestamptz, actualizado_por uuid,
  eliminado_en timestamptz, eliminado_por uuid
);
create unique index compras_vehiculo_activo_uq on public.compras_stock (vehiculo_id) where eliminado_en is null;
create index on public.compras_stock (proveedor_id);

create table public.ventas (
  id            bigint generated always as identity primary key,
  vehiculo_id   bigint not null references public.vehiculos(id),
  sucursal_id   smallint references public.sucursales(id),
  fecha_venta   date,
  anio_venta    smallint not null,
  precio        numeric(12,2) not null check (precio > 0),
  moneda        char(3) not null default 'GBP' references public.monedas(codigo),
  millas_al_vender integer check (millas_al_vender is null or millas_al_vender >= 0),
  origen        text not null default 'manual' check (origen in ('historico','manual','importacion')),
  lote_id       bigint references public.lotes_importacion(id),
  notas         text,
  creado_en timestamptz not null default now(), creado_por uuid, actualizado_en timestamptz, actualizado_por uuid,
  eliminado_en timestamptz, eliminado_por uuid,
  constraint ventas_fecha_anio_ck check (fecha_venta is null or extract(year from fecha_venta) = anio_venta)
);
create unique index ventas_vehiculo_activo_uq on public.ventas (vehiculo_id) where eliminado_en is null;
create index on public.ventas (anio_venta) where eliminado_en is null;
create index on public.ventas (lote_id);
create index on public.ventas (sucursal_id);

-- ---------- Reglas de negocio ----------
create or replace function public.validar_vehiculo() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.anio_fabricacion < 1990 or new.anio_fabricacion > extract(year from now())::int + 1 then
    raise exception 'Año de fabricación fuera de rango (1990 a %).', extract(year from now())::int + 1;
  end if;
  new.vin := nullif(upper(trim(new.vin)), '');
  new.placa := nullif(upper(trim(new.placa)), '');
  return new;
end $$;
create trigger trg_validar_vehiculo before insert or update on public.vehiculos
  for each row execute function public.validar_vehiculo();

create or replace function public.validar_venta() returns trigger
language plpgsql set search_path = '' as $$
declare v_fab smallint; v_compra date;
begin
  if new.fecha_venta is not null then new.anio_venta := extract(year from new.fecha_venta); end if;
  if new.anio_venta < 1990 or new.anio_venta > extract(year from now())::int + 1 then
    raise exception 'Año de venta fuera de rango.';
  end if;
  select anio_fabricacion into v_fab from public.vehiculos where id = new.vehiculo_id;
  if new.anio_venta < v_fab - 1 then
    raise exception 'El año de venta (%) no puede ser anterior al de fabricación (%).', new.anio_venta, v_fab;
  end if;
  select fecha_compra into v_compra from public.compras_stock where vehiculo_id = new.vehiculo_id and eliminado_en is null;
  if v_compra is not null and new.fecha_venta is not null and new.fecha_venta < v_compra then
    raise exception 'La fecha de venta (%) es anterior a la fecha de compra (%).', new.fecha_venta, v_compra;
  end if;
  return new;
end $$;
create trigger trg_validar_venta before insert or update on public.ventas
  for each row execute function public.validar_venta();

create or replace function public.validar_compra() returns trigger
language plpgsql set search_path = '' as $$
declare v_venta date;
begin
  if new.fecha_compra > current_date then raise exception 'La fecha de compra no puede ser futura.'; end if;
  select fecha_venta into v_venta from public.ventas where vehiculo_id = new.vehiculo_id and eliminado_en is null;
  if v_venta is not null and new.fecha_compra > v_venta then
    raise exception 'La fecha de compra (%) es posterior a la venta (%).', new.fecha_compra, v_venta;
  end if;
  return new;
end $$;
create trigger trg_validar_compra before insert or update on public.compras_stock
  for each row execute function public.validar_compra();

-- Mantiene el estado del vehículo según sus ventas activas
create or replace function public.sync_estado_vehiculo() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if coalesce(current_setting('app.sin_auditoria', true), '') = 'on' then return null; end if;
  update public.vehiculos v
     set estado = case when exists (select 1 from public.ventas s where s.vehiculo_id = v.id and s.eliminado_en is null)
                       then 'vendido' else case when v.estado = 'vendido' then 'en_stock' else v.estado end end
   where v.id in (coalesce(new.vehiculo_id, old.vehiculo_id), coalesce(old.vehiculo_id, new.vehiculo_id));
  return null;
end $$;
create trigger trg_sync_estado after insert or update on public.ventas
  for each row execute function public.sync_estado_vehiculo();

-- Triggers de metadatos y auditoría en todas las tablas de negocio
do $$
declare t text;
begin
  foreach t in array array['marcas','segmentos','combustibles','transmisiones','modelos','sucursales','proveedores','vehiculos','compras_stock','ventas'] loop
    execute format('create trigger trg_meta before insert or update on public.%I for each row execute function public.set_metadatos()', t);
    execute format('create trigger trg_auditoria after insert or update or delete on public.%I for each row execute function public.auditar()', t);
  end loop;
end $$;
create trigger trg_auditoria after insert or update or delete on public.monedas for each row execute function public.auditar();
create trigger trg_auditoria after update on public.perfiles for each row execute function public.auditar();

-- ---------- Vista para el dashboard ----------
create or replace view public.v_ventas with (security_invoker = true) as
select s.id as venta_id, s.vehiculo_id, s.anio_venta, s.fecha_venta, s.precio, s.moneda, s.origen, s.notas,
       s.sucursal_id, su.nombre as sucursal,
       coalesce(s.millas_al_vender, v.millas) as millas,
       v.anio_fabricacion, v.cilindrada, v.vin, v.placa, v.modelo_id,
       m.nombre as modelo, ma.nombre as marca, sg.codigo as segmento,
       c.codigo as combustible, v.combustible_id, t.codigo as transmision, v.transmision_id,
       cp.costo, cp.fecha_compra, cp.proveedor_id, p.nombre as proveedor,
       s.creado_en, s.actualizado_en
from public.ventas s
join public.vehiculos v on v.id = s.vehiculo_id
join public.modelos m on m.id = v.modelo_id
join public.marcas ma on ma.id = m.marca_id
join public.segmentos sg on sg.id = m.segmento_id
left join public.combustibles c on c.id = v.combustible_id
left join public.transmisiones t on t.id = v.transmision_id
left join public.sucursales su on su.id = s.sucursal_id
left join public.compras_stock cp on cp.vehiculo_id = v.id and cp.eliminado_en is null
left join public.proveedores p on p.id = cp.proveedor_id
where s.eliminado_en is null and v.eliminado_en is null;

create or replace view public.v_stock with (security_invoker = true) as
select v.id as vehiculo_id, v.estado, v.anio_fabricacion, v.millas, v.cilindrada, v.vin, v.placa, v.notas,
       v.modelo_id, m.nombre as modelo, ma.nombre as marca, sg.codigo as segmento,
       v.combustible_id, v.transmision_id, v.sucursal_id, su.nombre as sucursal,
       cp.id as compra_id, cp.fecha_compra, cp.costo, cp.moneda, cp.proveedor_id, p.nombre as proveedor,
       (current_date - cp.fecha_compra) as dias_en_stock
from public.vehiculos v
join public.modelos m on m.id = v.modelo_id
join public.marcas ma on ma.id = m.marca_id
join public.segmentos sg on sg.id = m.segmento_id
left join public.sucursales su on su.id = v.sucursal_id
left join public.compras_stock cp on cp.vehiculo_id = v.id and cp.eliminado_en is null
left join public.proveedores p on p.id = cp.proveedor_id
where v.eliminado_en is null and v.estado = 'en_stock';

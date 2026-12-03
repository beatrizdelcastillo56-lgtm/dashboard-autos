-- Deshacer una importación (y, si fue "reemplazar", recuperar las ventas que reemplazó)
alter table public.lotes_importacion
  add column deshecho_en timestamptz,
  add column deshecho_por uuid references public.perfiles(id) on delete set null;

create or replace function public.deshacer_importacion(p_lote bigint)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare l public.lotes_importacion; v_quitadas int; v_recuperadas int := 0;
begin
  if not public.es_admin() then raise exception 'Solo un administrador puede deshacer importaciones.'; end if;
  select * into l from public.lotes_importacion where id = p_lote for update;
  if not found then raise exception 'Importación no encontrada.'; end if;
  if l.deshecho_en is not null then raise exception 'Esta importación ya fue deshecha.'; end if;
  if l.modo = 'historico' then raise exception 'La carga histórica inicial no se puede deshacer desde la app.'; end if;
  perform set_config('app.sin_auditoria', 'on', true);

  update public.vehiculos set eliminado_en = now()
   where id in (select vehiculo_id from public.ventas where lote_id = p_lote and eliminado_en is null) and eliminado_en is null;
  update public.ventas set eliminado_en = now() where lote_id = p_lote and eliminado_en is null;
  get diagnostics v_quitadas = row_count;

  if l.modo = 'reemplazar' then
    update public.vehiculos set eliminado_en = null where eliminado_en = l.fecha;
    update public.ventas set eliminado_en = null where eliminado_en = l.fecha and lote_id is distinct from p_lote;
    get diagnostics v_recuperadas = row_count;
  end if;

  update public.lotes_importacion set deshecho_en = now(), deshecho_por = auth.uid() where id = p_lote;
  insert into public.auditoria(tabla, registro_id, accion, datos_antes, datos_despues, usuario_id, usuario_email)
  values ('lotes_importacion', p_lote::text, 'ELIMINAR', to_jsonb(l),
          jsonb_build_object('archivo', l.archivo, 'modo', 'deshacer', 'insertadas', 0, 'rechazadas', 0,
                             'ventas_quitadas', v_quitadas, 'ventas_recuperadas', v_recuperadas),
          auth.uid(), (select email from public.perfiles where id = auth.uid()));
  return jsonb_build_object('quitadas', v_quitadas, 'recuperadas', v_recuperadas);
end $$;
revoke all on function public.deshacer_importacion(bigint) from public, anon;
grant execute on function public.deshacer_importacion(bigint) to authenticated;

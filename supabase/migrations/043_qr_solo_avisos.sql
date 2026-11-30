-- Protech Resto · 043 · QR solo para avisos (llamar al garzón y pedir la cuenta) en todas las mesas del local
--   · resto_locales.qr_solo_avisos (por defecto falso: los demás locales no cambian). La administradora lo cambia en Carta y mesas → Pedido por QR.
--   · resto_qr_menu lo entrega como 'solo_avisos'; resto_qr_pedir rechaza pedidos cuando está activo y siempre en el piso 2 (aunque alguien edite el enlace).
--   · Deja activado Super Pastel (pedido del 30/11/2026). Es seguro ejecutarlo más de una vez.

alter table public.resto_locales add column if not exists qr_solo_avisos boolean not null default false;

create or replace function public.resto_qr_menu(p_local uuid)
 returns jsonb language plpgsql security definer set search_path to 'public' as $function$
declare l record;
begin
  select id, nombre, mesas, coalesce(mesas2, 0) as mesas2, qr_activo, qr_confirmar, coalesce(qr_solo_avisos, false) as solo into l from public.resto_locales where id = p_local;
  if not found then return jsonb_build_object('error', 'no_existe'); end if;
  if not l.qr_activo then return jsonb_build_object('error', 'qr_inactivo', 'nombre', l.nombre); end if;
  return jsonb_build_object(
    'nombre', l.nombre, 'mesas', l.mesas, 'mesas2', l.mesas2, 'confirmar', coalesce(l.qr_confirmar, false), 'solo_avisos', l.solo,
    'garzones', coalesce((select jsonb_agg(jsonb_build_object('id', g.id, 'n', public.resto_nombre_corto(g.nombre)) order by g.nombre)
                            from public.resto_garzones g where g.local_id = p_local and g.activo), '[]'::jsonb),
    'menu', coalesce((
      select jsonb_agg(jsonb_build_object('id', m.id, 'n', m.nombre, 'c', m.categoria, 'p', m.precio, 'f', coalesce(m.foto, ''),
               'e', case when m.estacion = 'cafeteria' then 'cafeteria' else 'cocina' end) order by m.categoria, m.nombre)
        from public.resto_menu m
       where m.local_id = p_local and m.activo and (m.stock is null or m.stock > 0)
    ), '[]'::jsonb));
end $function$;

create or replace function public.resto_qr_pedir(p_local uuid, p_mesa integer, p_items jsonb, p_nota text default '', p_nombre text default '', p_garzon text default '')
 returns jsonb language plpgsql security definer set search_path to 'public' as $function$
declare
  l record; it jsonb; m record; mid uuid; q integer;
  lista jsonb := '[]'::jsonb;
  nota text; recientes integer; pendientes integer; nuevo uuid; est text; gz text;
begin
  select id, mesas, coalesce(mesas2, 0) as mesas2, qr_activo, qr_confirmar, coalesce(qr_solo_avisos, false) as solo into l from public.resto_locales where id = p_local;
  if not found or not l.qr_activo then raise exception 'qr_inactivo'; end if;
  if l.solo or p_mesa > 100 then raise exception 'solo_avisos'; end if;   -- QR solo para llamar al garzón / pedir la cuenta
  if not ((p_mesa between 1 and l.mesas) or (p_mesa between 101 and 100 + l.mesas2)) then raise exception 'mesa_invalida'; end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 or jsonb_array_length(p_items) > 40 then
    raise exception 'pedido_invalido';
  end if;

  perform public.resto_qr_vencer(p_local);

  select count(*) into recientes from public.resto_qr_pedidos
   where local_id = p_local and mesa = p_mesa and created_at > now() - interval '2 minutes';
  if recientes >= 4 then raise exception 'demasiados_pedidos'; end if;
  select count(*) into pendientes from public.resto_qr_pedidos where local_id = p_local and estado = 'por_confirmar';
  if pendientes >= 30 then raise exception 'demasiados_pedidos'; end if;

  gz := public.resto_qr_garzon(p_local, p_mesa, p_garzon);
  nota := '📱 Pedido QR'
    || case when nullif(trim(coalesce(p_nombre, '')), '') is not null then ' · ' || left(trim(p_nombre), 30) else '' end
    || case when nullif(trim(coalesce(p_nota, '')), '') is not null then ' · ' || left(trim(p_nota), 200) else '' end;

  for it in select * from jsonb_array_elements(p_items) loop
    begin
      mid := (it ->> 'id')::uuid;
      q := (it ->> 'q')::integer;
    exception when others then raise exception 'pedido_invalido';
    end;
    if q is null or q < 1 or q > 20 then raise exception 'pedido_invalido'; end if;

    select * into m from public.resto_menu where id = mid and local_id = p_local and activo;
    if not found then raise exception 'no_disponible'; end if;

    if m.stock is not null then
      update public.resto_menu set stock = stock - q where id = m.id and stock >= q;
      if not found then raise exception 'sin_stock:%', m.nombre; end if;
    end if;

    lista := lista || jsonb_build_array(jsonb_build_object('id', m.id, 'n', m.nombre, 'q', q, 'p', m.precio,
               'e', case when m.estacion = 'cafeteria' then 'cafeteria' else 'cocina' end));
  end loop;

  est := case when coalesce(l.qr_confirmar, false) then 'por_confirmar' else 'confirmado' end;
  insert into public.resto_qr_pedidos(local_id, mesa, items, nota, nombre, estado, garzon)
  values (p_local, p_mesa, lista, nota, nullif(left(trim(coalesce(p_nombre, '')), 30), ''), est, gz)
  returning id into nuevo;

  if est = 'confirmado' then perform public.resto_qr_a_comandas(nuevo); end if;
  return jsonb_build_object('ok', true, 'pedido', nuevo, 'estado', est);
end $function$;

revoke all on function public.resto_qr_pedir(uuid, integer, jsonb, text, text, text) from public;
grant execute on function public.resto_qr_pedir(uuid, integer, jsonb, text, text, text) to anon, authenticated;

update public.resto_locales set qr_solo_avisos = true where id = 'acc13591-e235-400d-8f1b-3b5f4eea9944';   -- Super Pastel

insert into public.resto_migraciones (nombre) values ('043_qr_solo_avisos') on conflict do nothing;

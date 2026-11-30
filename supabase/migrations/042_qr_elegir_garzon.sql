-- Protech Resto · 042 · En el QR (mesas del piso 1) el cliente elige qué garzón lo atiende
--   · resto_qr_menu entrega la lista de garzones activos solo con nombre e inicial ("Ana P.") y su id (nunca el nombre completo).
--   · resto_qr_pedir y resto_qr_avisar reciben el garzón elegido (p_garzon = id). Si la mesa ya tiene garzón, manda el que ya la tiene.
--   · El pedido QR queda a nombre de ese garzón (su mesa en Resto) y a él le llegan los avisos push de la mesa (migración 041).
-- Páginas antiguas (sin garzón) siguen funcionando: el parámetro es opcional. Es seguro ejecutarlo más de una vez.

alter table public.resto_qr_pedidos add column if not exists garzon text;
alter table public.resto_qr_avisos  add column if not exists garzon text;

-- Nombre visible para el cliente: primer nombre + inicial del apellido
create or replace function public.resto_nombre_corto(n text) returns text language sql immutable as $$
  select split_part(trim(n), ' ', 1) || coalesce(' ' || nullif(left(split_part(trim(n), ' ', 2), 1), '') || '.', '')
$$;

-- Garzón efectivo: el que ya tiene la mesa; si no tiene, el que eligió el cliente (validado: activo y del local)
create or replace function public.resto_qr_garzon(p_local uuid, p_mesa integer, p_garzon text) returns text
language plpgsql stable security definer set search_path = public as $$
declare v text; gid uuid;
begin
  v := public.resto_garzon_mesa(p_local, p_mesa);
  if v is not null then return v; end if;
  begin gid := nullif(trim(coalesce(p_garzon, '')), '')::uuid; exception when others then return null; end;
  if gid is null then return null; end if;
  select nombre into v from public.resto_garzones where id = gid and local_id = p_local and activo;
  return v;
end $$;

create or replace function public.resto_qr_menu(p_local uuid)
 returns jsonb language plpgsql security definer set search_path to 'public' as $function$
declare l record;
begin
  select id, nombre, mesas, coalesce(mesas2, 0) as mesas2, qr_activo, qr_confirmar into l from public.resto_locales where id = p_local;
  if not found then return jsonb_build_object('error', 'no_existe'); end if;
  if not l.qr_activo then return jsonb_build_object('error', 'qr_inactivo', 'nombre', l.nombre); end if;
  return jsonb_build_object(
    'nombre', l.nombre, 'mesas', l.mesas, 'mesas2', l.mesas2, 'confirmar', coalesce(l.qr_confirmar, false),
    'garzones', coalesce((select jsonb_agg(jsonb_build_object('id', g.id, 'n', public.resto_nombre_corto(g.nombre)) order by g.nombre)
                            from public.resto_garzones g where g.local_id = p_local and g.activo), '[]'::jsonb),
    'menu', coalesce((
      select jsonb_agg(jsonb_build_object('id', m.id, 'n', m.nombre, 'c', m.categoria, 'p', m.precio, 'f', coalesce(m.foto, ''),
               'e', case when m.estacion = 'cafeteria' then 'cafeteria' else 'cocina' end) order by m.categoria, m.nombre)
        from public.resto_menu m
       where m.local_id = p_local and m.activo and (m.stock is null or m.stock > 0)
    ), '[]'::jsonb));
end $function$;

-- Pedido: ahora con garzón opcional (se reemplaza la versión de 5 parámetros)
drop function if exists public.resto_qr_pedir(uuid, integer, jsonb, text, text);
create or replace function public.resto_qr_pedir(p_local uuid, p_mesa integer, p_items jsonb, p_nota text default '', p_nombre text default '', p_garzon text default '')
 returns jsonb language plpgsql security definer set search_path to 'public' as $function$
declare
  l record; it jsonb; m record; mid uuid; q integer;
  lista jsonb := '[]'::jsonb;
  nota text; recientes integer; pendientes integer; nuevo uuid; est text; gz text;
begin
  select id, mesas, coalesce(mesas2, 0) as mesas2, qr_activo, qr_confirmar into l from public.resto_locales where id = p_local;
  if not found or not l.qr_activo then raise exception 'qr_inactivo'; end if;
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

-- Al pasar a cocina/cafetería, el pedido queda a nombre del garzón (el que ya tiene la mesa manda)
create or replace function public.resto_qr_a_comandas(p_pedido uuid)
 returns void language plpgsql security definer set search_path to 'public' as $function$
declare p record; coc jsonb; caf jsonb; gz text;
begin
  select * into p from public.resto_qr_pedidos where id = p_pedido;
  if not found then return; end if;
  gz := coalesce(public.resto_garzon_mesa(p.local_id, p.mesa), p.garzon);
  select coalesce(jsonb_agg(jsonb_build_object('n', x->>'n', 'q', (x->>'q')::int, 'p', (x->>'p')::numeric, 'e', 'cocina')), '[]'::jsonb)
    into coc from jsonb_array_elements(p.items) x where coalesce(x->>'e', 'cocina') <> 'cafeteria';
  select coalesce(jsonb_agg(jsonb_build_object('n', x->>'n', 'q', (x->>'q')::int, 'p', (x->>'p')::numeric, 'e', 'cafeteria')), '[]'::jsonb)
    into caf from jsonb_array_elements(p.items) x where x->>'e' = 'cafeteria';
  if jsonb_array_length(coc) > 0 then
    insert into public.resto_comandas(local_id, mesa, items, nota, garzon, estado, qr_pedido_id)
    values (p.local_id, p.mesa, coc, p.nota, gz, 'pendiente', p.id);
  end if;
  if jsonb_array_length(caf) > 0 then
    insert into public.resto_comandas(local_id, mesa, items, nota, garzon, estado, qr_pedido_id)
    values (p.local_id, p.mesa, caf, p.nota, gz, 'pendiente', p.id);
  end if;
end $function$;

-- Avisos de la mesa con garzón opcional (se reemplaza la versión de 3 parámetros)
drop function if exists public.resto_qr_avisar(uuid, integer, text);
create or replace function public.resto_qr_avisar(p_local uuid, p_mesa integer, p_tipo text, p_garzon text default '')
 returns jsonb language plpgsql security definer set search_path to 'public' as $function$
declare l record; ya integer; recientes integer;
begin
  select id, mesas, coalesce(mesas2, 0) as mesas2, qr_activo into l from public.resto_locales where id = p_local;
  if not found or not l.qr_activo then raise exception 'qr_inactivo'; end if;
  if not ((p_mesa between 1 and l.mesas) or (p_mesa between 101 and 100 + l.mesas2)) then raise exception 'mesa_invalida'; end if;
  if p_tipo not in ('garzon', 'cuenta') then raise exception 'pedido_invalido'; end if;

  select count(*) into ya from public.resto_qr_avisos
   where local_id = p_local and mesa = p_mesa and tipo = p_tipo and not atendido and created_at > now() - interval '30 minutes';
  if ya > 0 then return jsonb_build_object('ok', true, 'ya', true); end if;

  select count(*) into recientes from public.resto_qr_avisos
   where local_id = p_local and mesa = p_mesa and created_at > now() - interval '5 minutes';
  if recientes >= 4 then raise exception 'demasiados_avisos'; end if;

  insert into public.resto_qr_avisos(local_id, mesa, tipo, garzon) values (p_local, p_mesa, p_tipo, public.resto_qr_garzon(p_local, p_mesa, p_garzon));

  if p_tipo = 'cuenta' then
    update public.resto_comandas set cuenta_pedida_at = now()
     where local_id = p_local and mesa = p_mesa and not cerrada and cuenta_pedida_at is null;
  end if;
  return jsonb_build_object('ok', true);
end $function$;

-- Push del aviso: al garzón de la mesa; si no tiene, al que eligió el cliente; si nadie, a todos
create or replace function public.resto_push_qr_aviso() returns trigger language plpgsql security definer set search_path = public as $$
declare t text := case when new.tipo = 'cuenta' then '🧾 Mesa pide la cuenta' else '🔔 Mesa llama al garzón' end;
        c text := public.resto_mesa_txt(new.mesa) || case when new.tipo = 'cuenta' then ' pidió la cuenta desde el QR' else ' necesita atención' end
                  || coalesce(' · para ' || new.garzon, '');
begin
  perform public.resto_push_enviar(new.local_id, t, c, 'qra-' || new.id);
  perform public.resto_push_enviar(new.local_id, t, c, 'qrg-' || new.id, coalesce(public.resto_garzon_mesa(new.local_id, new.mesa), new.garzon, '*garzones'));
  return null;
exception when others then return null;
end $$;

revoke all on function public.resto_qr_pedir(uuid, integer, jsonb, text, text, text) from public;
revoke all on function public.resto_qr_avisar(uuid, integer, text, text)             from public;
revoke all on function public.resto_qr_garzon(uuid, integer, text)                   from public;
grant execute on function public.resto_qr_pedir(uuid, integer, jsonb, text, text, text) to anon, authenticated;
grant execute on function public.resto_qr_avisar(uuid, integer, text, text)             to anon, authenticated;

insert into public.resto_migraciones (nombre) values ('042_qr_elegir_garzon') on conflict do nothing;

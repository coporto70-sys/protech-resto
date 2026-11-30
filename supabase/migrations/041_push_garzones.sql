-- Protech Resto · 041 · Avisos push también a los garzones (llegan con el celular bloqueado o Resto cerrado)
-- A cada garzón le llega solo lo suyo:
--   · "Pedido listo" cuando cocina marca listo un pedido que él tomó.
--   · "Mesa llama al garzón" / "Mesa pide la cuenta" (QR) de las mesas que él atiende.
--     Si la mesa aún no tiene garzón, el aviso les llega a todos los garzones.
-- Los avisos de la administradora (anulaciones, gastos, descuentos, caja) siguen llegando solo a ella.
-- Requiere publicar ANTES la nueva versión de la función Edge resto-push (filtra por destinatario).
-- Solo AGREGA una columna, funciones y un disparador. Es seguro ejecutarlo más de una vez.

alter table public.resto_push_subs add column if not exists rol text not null default 'admin';

-- La administradora maneja sus equipos; un garzón solo puede registrar su propio celular como garzón
drop policy if exists p_push_subs on public.resto_push_subs;
create policy p_push_subs on public.resto_push_subs for all
  using (local_id = resto_mi_local() and (public.resto_puede(array['admin'])
         or (public.resto_rol_actual() = 'garzon' and rol = 'garzon' and quien = public.resto_quien_actual())))
  with check (local_id = resto_mi_local() and (public.resto_puede(array['admin'])
         or (public.resto_rol_actual() = 'garzon' and rol = 'garzon' and quien = public.resto_quien_actual())));

-- Envío con destinatario: null = administración (como antes) · '*garzones' = todos los garzones · otro = ese garzón
create or replace function public.resto_push_enviar(p_local uuid, p_titulo text, p_cuerpo text, p_tag text, p_para text) returns void
language plpgsql security definer set search_path = public as $$
declare v_url text; v_sec text;
begin
  select valor into v_url from public.resto_push_config where clave = 'url';
  select valor into v_sec from public.resto_push_config where clave = 'secreto';
  if v_url is null or v_sec is null then return; end if;
  perform net.http_post(
    url := v_url,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-push-secret', v_sec),
    body := jsonb_build_object('accion', 'enviar', 'local_id', p_local, 'titulo', p_titulo, 'cuerpo', p_cuerpo, 'tag', p_tag, 'para', p_para));
exception when others then null;
end $$;

-- Garzón a cargo de una mesa: el de su pedido abierto más reciente
create or replace function public.resto_garzon_mesa(p_local uuid, p_mesa integer) returns text
language sql stable security definer set search_path = public as $$
  select nullif(c.garzon, '') from public.resto_comandas c
  where c.local_id = p_local and c.mesa = p_mesa and not coalesce(c.cerrada, false) and nullif(c.garzon, '') is not null
  order by c.created_at desc limit 1
$$;

-- 1) Avisos del QR: a la administradora (como antes) y al garzón de la mesa (o a todos si no tiene)
create or replace function public.resto_push_qr_aviso() returns trigger language plpgsql security definer set search_path = public as $$
declare t text := case when new.tipo = 'cuenta' then '🧾 Mesa pide la cuenta' else '🔔 Mesa llama al garzón' end;
        c text := public.resto_mesa_txt(new.mesa) || case when new.tipo = 'cuenta' then ' pidió la cuenta desde el QR' else ' necesita atención' end;
begin
  perform public.resto_push_enviar(new.local_id, t, c, 'qra-' || new.id);
  perform public.resto_push_enviar(new.local_id, t, c, 'qrg-' || new.id, coalesce(public.resto_garzon_mesa(new.local_id, new.mesa), '*garzones'));
  return null;
exception when others then return null;
end $$;

-- 2) Pedido de cocina listo: al garzón que lo tomó (sin garzón, p. ej. pedido QR: a todos los garzones)
create or replace function public.resto_push_listo() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.estado = 'listo' and old.estado is distinct from 'listo' and new.mesa > 0
     and coalesce(new.items -> 0 ->> 'e', 'cocina') <> 'cafeteria' then
    perform public.resto_push_enviar(new.local_id, '🍽️ Pedido listo para servir',
      public.resto_mesa_txt(new.mesa) || ' · ' || (select string_agg((x->>'q') || '× ' || (x->>'n'), ', ') from jsonb_array_elements(new.items) x),
      'lis-' || new.id, coalesce(nullif(new.garzon, ''), '*garzones'));
  end if;
  return null;
exception when others then return null;
end $$;
drop trigger if exists resto_push_listo on public.resto_comandas;
create trigger resto_push_listo after update of estado on public.resto_comandas
  for each row execute function public.resto_push_listo();

insert into public.resto_migraciones (nombre) values ('041_push_garzones') on conflict do nothing;

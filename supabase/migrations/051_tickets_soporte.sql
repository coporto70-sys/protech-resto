-- 051 · Tickets de soporte con valor
-- La administradora pide un trabajo a Protech desde la pestaña Soporte, ve el valor antes de enviarlo y lo paga con un
-- link de Mercado Pago. Protech (soporte o el ingeniero) fija valores y links, confirma el pago y avanza el ticket.
-- Solo AGREGA tablas y funciones. Todo cambio pasa por funciones: nadie edita valores ni estados directo desde la app.

create table if not exists public.resto_ticket_tipos (
  id uuid primary key default gen_random_uuid(),
  nombre text not null unique,
  descripcion text not null default '',
  precio integer check (precio >= 0),   -- null = se cotiza · 0 = sin costo
  link text,                            -- link de pago de Mercado Pago por ese mismo monto
  activo boolean not null default true,
  orden integer not null default 0
);
create table if not exists public.resto_tickets (
  id uuid primary key default gen_random_uuid(),
  num bigint generated always as identity,
  local_id uuid not null references public.resto_locales(id) on delete cascade,
  tipo text not null,
  titulo text not null,
  detalle text not null default '',
  precio integer check (precio >= 0),
  link text,
  estado text not null check (estado in ('recibido','por_cotizar','por_pagar','por_confirmar','en_trabajo','listo','anulado')),
  pago_ref text,
  respuesta text,
  creado_por text,
  created_at timestamptz not null default now(),
  pago_avisado_at timestamptz,
  pagado_at timestamptz,
  cerrado_at timestamptz,
  updated_at timestamptz not null default now()
);
create index if not exists resto_tickets_local on public.resto_tickets (local_id, created_at desc);
alter table public.resto_ticket_tipos enable row level security;
alter table public.resto_tickets enable row level security;
revoke all on public.resto_ticket_tipos, public.resto_tickets from anon, authenticated;
grant select on public.resto_ticket_tipos, public.resto_tickets to authenticated;

-- Protech: cuenta de soporte, o la tarjeta del ingeniero dentro de un local
create or replace function public.resto_es_protech() returns boolean
language sql stable security definer set search_path = public as $$
  select public.resto_es_soporte() or coalesce(public.resto_rol_actual() = 'ingeniero', false)
$$;
create or replace function public.resto_link_mp_ok(p text) returns boolean language sql immutable as $$
  select p is null or (length(p) <= 400 and p ~* '^https://([a-z0-9-]+\.)*(mercadopago\.(cl|com)|mpago\.(la|li|cl))/[^\s"<>]+$')
$$;

drop policy if exists p_tk_tipos on public.resto_ticket_tipos;
create policy p_tk_tipos on public.resto_ticket_tipos for select to authenticated using (activo or public.resto_es_protech());
drop policy if exists p_tk_sel on public.resto_tickets;
create policy p_tk_sel on public.resto_tickets for select to authenticated
  using (public.resto_es_soporte() or (local_id = public.resto_mi_local() and public.resto_puede(array['admin'])));

-- Crear: el valor se copia del tipo en la base (la app no lo puede cambiar)
create or replace function public.resto_ticket_crear(p_tipo uuid, p_titulo text, p_detalle text, p_precio_visto integer) returns json
language plpgsql security definer set search_path = public as $$
declare v_local uuid := public.resto_mi_local(); t public.resto_ticket_tipos%rowtype; r public.resto_tickets%rowtype;
begin
  if v_local is null then raise exception 'sin_local'; end if;
  if not public.resto_puede(array['admin']) then raise exception 'sin_permiso'; end if;
  if length(btrim(coalesce(p_titulo, ''))) < 3 then raise exception 'falta_titulo'; end if;
  select * into t from public.resto_ticket_tipos where id = p_tipo and activo;
  if not found then raise exception 'tipo_no_disponible'; end if;
  if t.precio is distinct from p_precio_visto then raise exception 'precio_cambio'; end if;
  if (select count(*) from public.resto_tickets where local_id = v_local and created_at > now() - interval '1 day') >= 20 then raise exception 'muchos_tickets'; end if;
  insert into public.resto_tickets (local_id, tipo, titulo, detalle, precio, link, estado, creado_por)
  values (v_local, t.nombre, left(btrim(p_titulo), 120), left(btrim(coalesce(p_detalle, '')), 2000), t.precio, t.link,
          case when t.precio is null then 'por_cotizar' when t.precio = 0 then 'recibido' else 'por_pagar' end,
          coalesce(public.resto_quien_actual(), 'Administradora'))
  returning * into r;
  perform public.resto_push_enviar(v_local, '🎫 Ticket #' || r.num || ' recibido', r.tipo || ' · ' || r.titulo, 'tk-' || r.id);
  return json_build_object('ok', true, 'id', r.id, 'num', r.num, 'estado', r.estado);
end $$;

-- El local avisa que ya pagó (Protech lo revisa en su Mercado Pago antes de partir)
create or replace function public.resto_ticket_pague(p_id uuid, p_ref text) returns json
language plpgsql security definer set search_path = public as $$
declare r public.resto_tickets%rowtype;
begin
  if not public.resto_puede(array['admin']) then raise exception 'sin_permiso'; end if;
  if btrim(coalesce(p_ref, '')) = '' then raise exception 'falta_ref'; end if;
  update public.resto_tickets set estado = 'por_confirmar', pago_ref = left(btrim(p_ref), 60), pago_avisado_at = now(), updated_at = now()
    where id = p_id and local_id = public.resto_mi_local() and estado = 'por_pagar' returning * into r;
  if not found then raise exception 'ticket_no_disponible'; end if;
  perform public.resto_push_enviar(r.local_id, '💳 Pago avisado · Ticket #' || r.num, public.resto_pesos(r.precio) || ' · operación ' || r.pago_ref, 'tk-' || r.id);
  return json_build_object('ok', true);
end $$;

-- El local puede anular mientras no haya avisado un pago ni partido el trabajo
create or replace function public.resto_ticket_anular(p_id uuid) returns json
language plpgsql security definer set search_path = public as $$
begin
  if not public.resto_puede(array['admin']) then raise exception 'sin_permiso'; end if;
  update public.resto_tickets set estado = 'anulado', cerrado_at = now(), updated_at = now()
    where id = p_id and local_id = public.resto_mi_local() and estado in ('recibido', 'por_cotizar', 'por_pagar');
  if not found then raise exception 'ticket_no_disponible'; end if;
  return json_build_object('ok', true);
end $$;

-- Protech: valor, link, respuesta y estado
create or replace function public.resto_ticket_gestionar(p_id uuid, p_estado text, p_precio integer, p_link text, p_respuesta text) returns json
language plpgsql security definer set search_path = public as $$
declare a public.resto_tickets%rowtype; r public.resto_tickets%rowtype; v_link text := nullif(btrim(coalesce(p_link, '')), '');
begin
  if not public.resto_es_protech() then raise exception 'sin_permiso'; end if;
  select * into a from public.resto_tickets where id = p_id and (public.resto_es_soporte() or local_id = public.resto_mi_local()) for update;
  if not found then raise exception 'ticket_no_disponible'; end if;
  if not public.resto_link_mp_ok(v_link) then raise exception 'link_no_valido'; end if;
  if p_estado in ('por_pagar', 'por_confirmar') and coalesce(p_precio, 0) <= 0 then raise exception 'falta_precio'; end if;
  if v_link is not null and v_link = a.link and p_precio is distinct from a.precio then raise exception 'link_otro_monto'; end if;
  update public.resto_tickets set estado = p_estado, precio = p_precio, link = v_link,
      respuesta = nullif(left(btrim(coalesce(p_respuesta, '')), 2000), ''),
      pagado_at = case when p_estado in ('en_trabajo', 'listo') and coalesce(p_precio, 0) > 0 then coalesce(pagado_at, now())
                       when p_estado in ('en_trabajo', 'listo', 'anulado') then pagado_at else null end,
      cerrado_at = case when p_estado in ('listo', 'anulado') then coalesce(cerrado_at, now()) else null end,
      updated_at = now()
    where id = p_id returning * into r;
  if r.estado is distinct from a.estado or r.respuesta is distinct from a.respuesta or r.precio is distinct from a.precio then
    perform public.resto_push_enviar(r.local_id, '🎫 Ticket #' || r.num || ' · ' ||
      case r.estado when 'por_pagar' then 'por pagar ' || public.resto_pesos(r.precio) when 'por_cotizar' then 'en cotización' when 'por_confirmar' then 'confirmando pago'
                    when 'en_trabajo' then 'en trabajo' when 'listo' then 'listo ✅' when 'anulado' then 'anulado' else 'recibido' end,
      coalesce(r.respuesta, r.titulo), 'tk-' || r.id);
  end if;
  return json_build_object('ok', true);
end $$;

-- Protech: tipos de trabajo, valores y links
create or replace function public.resto_ticket_tipo_guardar(p_id uuid, p_nombre text, p_descripcion text, p_precio integer, p_link text, p_activo boolean) returns json
language plpgsql security definer set search_path = public as $$
declare a public.resto_ticket_tipos%rowtype; v_link text := nullif(btrim(coalesce(p_link, '')), ''); v_id uuid := p_id;
begin
  if not public.resto_es_protech() then raise exception 'sin_permiso'; end if;
  if btrim(coalesce(p_nombre, '')) = '' then raise exception 'falta_titulo'; end if;
  if not public.resto_link_mp_ok(v_link) then raise exception 'link_no_valido'; end if;
  if v_link is not null and coalesce(p_precio, 0) <= 0 then raise exception 'falta_precio'; end if;
  if p_id is null then
    insert into public.resto_ticket_tipos (nombre, descripcion, precio, link, activo, orden)
    values (left(btrim(p_nombre), 80), left(btrim(coalesce(p_descripcion, '')), 300), p_precio, v_link, coalesce(p_activo, true),
            (select coalesce(max(orden), 0) + 1 from public.resto_ticket_tipos)) returning id into v_id;
  else
    select * into a from public.resto_ticket_tipos where id = p_id for update;
    if not found then raise exception 'tipo_no_disponible'; end if;
    if v_link is not null and v_link = a.link and p_precio is distinct from a.precio then raise exception 'link_otro_monto'; end if;
    update public.resto_ticket_tipos set nombre = left(btrim(p_nombre), 80), descripcion = left(btrim(coalesce(p_descripcion, '')), 300),
      precio = p_precio, link = v_link, activo = coalesce(p_activo, true) where id = p_id;
  end if;
  return json_build_object('ok', true, 'id', v_id);
end $$;

revoke all on function public.resto_ticket_crear(uuid, text, text, integer), public.resto_ticket_pague(uuid, text), public.resto_ticket_anular(uuid),
  public.resto_ticket_gestionar(uuid, text, integer, text, text), public.resto_ticket_tipo_guardar(uuid, text, text, integer, text, boolean), public.resto_es_protech() from public, anon;
grant execute on function public.resto_ticket_crear(uuid, text, text, integer), public.resto_ticket_pague(uuid, text), public.resto_ticket_anular(uuid),
  public.resto_ticket_gestionar(uuid, text, integer, text, text), public.resto_ticket_tipo_guardar(uuid, text, text, integer, text, boolean), public.resto_es_protech() to authenticated;

insert into public.resto_ticket_tipos (nombre, descripcion, precio, orden) values
  ('Error del sistema', 'Algo de Resto no funciona o muestra mal un dato. Sin costo.', 0, 1),
  ('Ajuste simple', 'Cambio de un texto, un dato o una opción que ya existe.', 15000, 2),
  ('Configuración', 'Configurar una pestaña, usuarios, QR, avisos o carga de productos.', 35000, 3),
  ('Función nueva', 'Algo que Resto todavía no hace. Protech revisa el pedido y te envía el valor antes de partir.', null, 4)
on conflict (nombre) do nothing;

insert into public.resto_migraciones (nombre) values ('051_tickets_soporte') on conflict do nothing;

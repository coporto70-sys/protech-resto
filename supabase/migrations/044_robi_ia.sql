-- Protech Resto · 044 · Robi con IA: revisa la caja, responde y PROPONE soluciones que solo se aplican
-- cuando la administradora (con su PIN) o el ingeniero Carlos Oporto (con su clave) las autorizan.
--
-- Robi (función Edge resto-robi, con Claude) nunca cambia datos por su cuenta: solo deja propuestas en
-- resto_robi_acciones con estado 'pendiente'. Al autorizar, esta base de datos verifica el PIN y ejecuta
-- únicamente acciones de una lista cerrada:
--   · anular_cobro     → quita un cobro repetido del turno abierto (queda una copia completa en resto_cuentas_anuladas
--                         y, si era venta por mostrador, devuelve el stock).
--   · corregir_metodo  → cambia la forma de pago de un cobro del turno abierto (Efectivo, Tarjeta o Transferencia).
-- Todo queda en el Registro de cambios. Solo AGREGA tablas y funciones; es seguro ejecutarlo más de una vez.

create table if not exists public.resto_robi_acciones (
  id uuid primary key default gen_random_uuid(),
  local_id uuid not null,
  tipo text not null check (tipo in ('anular_cobro', 'corregir_metodo')),
  params jsonb not null default '{}'::jsonb,
  titulo text not null,
  motivo text not null,
  pedido_por text,
  estado text not null default 'pendiente' check (estado in ('pendiente', 'ejecutada', 'rechazada', 'error')),
  resuelto_por text,
  resuelto_at timestamptz,
  resultado text,
  created_at timestamptz not null default now()
);
create index if not exists resto_robi_acciones_local on public.resto_robi_acciones (local_id, estado, created_at desc);
alter table public.resto_robi_acciones enable row level security;
drop policy if exists p_robi_sel on public.resto_robi_acciones;
create policy p_robi_sel on public.resto_robi_acciones for select using (local_id = resto_mi_local());
-- Sin políticas de insert/update: solo la función Edge (service role) propone y solo resto_robi_resolver resuelve.

create table if not exists public.resto_cuentas_anuladas (
  id uuid primary key,
  local_id uuid not null,
  cuenta jsonb not null,
  anulado_por text,
  motivo text,
  accion_id uuid,
  created_at timestamptz not null default now()
);
alter table public.resto_cuentas_anuladas enable row level security;
drop policy if exists p_cuan_sel on public.resto_cuentas_anuladas;
create policy p_cuan_sel on public.resto_cuentas_anuladas for select using (local_id = resto_mi_local() and public.resto_puede(array['admin']));

-- Conversaciones con Robi (para límite de uso y para revisar qué respondió)
create table if not exists public.resto_robi_log (
  id bigint generated always as identity primary key,
  local_id uuid not null,
  quien text,
  rol text,
  pregunta text,
  respuesta text,
  created_at timestamptz not null default now()
);
create index if not exists resto_robi_log_local on public.resto_robi_log (local_id, created_at desc);
alter table public.resto_robi_log enable row level security;
drop policy if exists p_robilog_sel on public.resto_robi_log;
create policy p_robilog_sel on public.resto_robi_log for select using (local_id = resto_mi_local() and public.resto_puede(array['admin']));

-- La corrección de forma de pago autorizada por PIN a través de Robi cuenta como hecha por la administradora,
-- aunque en ese equipo esté abierta la sesión de un garzón de caja. El permiso solo lo activa resto_robi_resolver.
create or replace function public.resto_cuentas_metodo() returns trigger
language plpgsql as $$
begin
  if coalesce(current_setting('resto.dividir', true), '') = 'on' then
    if (to_jsonb(new) - 'turno_id') is distinct from (to_jsonb(old) - 'turno_id') then
      raise exception 'Un cobro registrado no se puede modificar, solo corregir su forma de pago';
    end if;
    return new;
  end if;
  if (to_jsonb(new) - 'metodo' - 'propina_tarj' - 'metodo_original' - 'metodo_editado_por' - 'metodo_editado_motivo' - 'metodo_editado_at')
     is distinct from
     (to_jsonb(old) - 'metodo' - 'propina_tarj' - 'metodo_original' - 'metodo_editado_por' - 'metodo_editado_motivo' - 'metodo_editado_at') then
    raise exception 'Un cobro registrado no se puede modificar, solo corregir su forma de pago';
  end if;
  if new.metodo is not distinct from old.metodo and new.propina_tarj is not distinct from old.propina_tarj then
    return new;
  end if;
  if new.metodo not in ('Efectivo', 'Tarjeta', 'Transferencia') then
    raise exception 'Forma de pago no válida';
  end if;
  if new.metodo is not distinct from old.metodo then
    raise exception 'Un cobro registrado no se puede modificar, solo corregir su forma de pago';
  end if;
  if not (public.resto_puede(array['admin']) or coalesce(current_setting('resto.robi_aut', true), '') = 'on') then
    raise exception 'Solo la administradora puede corregir la forma de pago';
  end if;
  if not exists (select 1 from public.resto_turnos t where t.id = old.turno_id and t.cerrado_at is null) then
    raise exception 'Solo se puede corregir un cobro de un turno abierto';
  end if;
  if coalesce(btrim(new.metodo_editado_motivo), '') = '' then
    raise exception 'Escribe el motivo de la corrección';
  end if;
  if new.metodo <> 'Tarjeta' then new.propina_tarj := 0; end if;
  new.metodo_original := coalesce(old.metodo_original, old.metodo);
  new.metodo_editado_at := now();
  return new;
end $$;

-- Autorizar o rechazar una propuesta de Robi. Pide el PIN de la administradora o la clave del ingeniero
-- (sirve desde cualquier sesión del local, como cualquier autorización en caja). 5 intentos fallidos = 10 min de bloqueo.
create or replace function public.resto_robi_resolver(p_id uuid, p_aprobar boolean, p_pin text) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare
  v_local uuid := public.resto_mi_local();
  a public.resto_robi_acciones%rowtype;
  c public.resto_cuentas%rowtype;
  cr public.resto_credenciales%rowtype;
  it public.resto_pin_intentos%rowtype;
  v_quien text; v_ok boolean := false; v_res text; v_met text; it_ jsonb;
begin
  if auth.uid() is null or v_local is null then return json_build_object('ok', false, 'error', 'Sin sesión del local'); end if;

  select * into it from public.resto_pin_intentos where local_id = v_local and clave = 'robi:aut' for update;
  if found and it.bloqueado_hasta is not null and it.bloqueado_hasta > now() then
    return json_build_object('ok', false, 'error', 'Demasiados intentos. Espera unos minutos.');
  end if;

  -- ¿Quién autoriza? Administradora (PIN) o ingeniero Carlos Oporto (clave)
  select * into cr from public.resto_credenciales where local_id = v_local and rol = 'admin' and ref = 'admin';
  if found and cr.hash is not null and cr.hash = crypt(coalesce(p_pin, ''), cr.hash) then
    v_ok := true; v_quien := 'Administradora';
  elsif coalesce(public.resto_verificar_ingeniero(p_pin), false) then
    v_ok := true; v_quien := 'Carlos Oporto (ingeniero)';
  end if;
  if not v_ok then
    insert into public.resto_pin_intentos (local_id, clave, fallos) values (v_local, 'robi:aut', 1)
    on conflict (local_id, clave) do update set
      fallos = case when public.resto_pin_intentos.fallos >= 4 then 0 else public.resto_pin_intentos.fallos + 1 end,
      bloqueado_hasta = case when public.resto_pin_intentos.fallos >= 4 then now() + interval '10 minutes' else null end;
    return json_build_object('ok', false, 'error', 'PIN incorrecto. Solo la administradora o el ingeniero pueden autorizar.');
  end if;
  delete from public.resto_pin_intentos where local_id = v_local and clave = 'robi:aut';

  select * into a from public.resto_robi_acciones where id = p_id and local_id = v_local for update;
  if not found then return json_build_object('ok', false, 'error', 'No encontré esa propuesta'); end if;
  if a.estado <> 'pendiente' then return json_build_object('ok', false, 'error', 'Esa propuesta ya fue resuelta (' || a.estado || ')'); end if;

  if not p_aprobar then
    update public.resto_robi_acciones set estado = 'rechazada', resuelto_por = v_quien, resuelto_at = now() where id = a.id;
    return json_build_object('ok', true, 'estado', 'rechazada');
  end if;

  select * into c from public.resto_cuentas where id = (a.params ->> 'cuenta_id')::uuid and local_id = v_local for update;
  if not found then
    update public.resto_robi_acciones set estado = 'error', resuelto_por = v_quien, resuelto_at = now(), resultado = 'El cobro ya no existe' where id = a.id;
    return json_build_object('ok', false, 'error', 'El cobro ya no existe (quizás ya se anuló)');
  end if;
  if not exists (select 1 from public.resto_turnos t where t.id = c.turno_id and t.cerrado_at is null) then
    update public.resto_robi_acciones set estado = 'error', resuelto_por = v_quien, resuelto_at = now(), resultado = 'El turno de ese cobro ya está cerrado' where id = a.id;
    return json_build_object('ok', false, 'error', 'El turno de ese cobro ya está cerrado: hay que revisarlo con Protech');
  end if;

  if a.tipo = 'anular_cobro' then
    insert into public.resto_cuentas_anuladas (id, local_id, cuenta, anulado_por, motivo, accion_id)
      values (c.id, v_local, to_jsonb(c), v_quien, a.motivo, a.id) on conflict (id) do nothing;
    -- Venta por mostrador: el stock se descontó al vender; se devuelve
    if c.mesa = 0 then
      for it_ in select * from jsonb_array_elements(coalesce(c.items, '[]'::jsonb)) loop
        update public.resto_menu m set stock = m.stock + coalesce((it_ ->> 'q')::int, 0)
         where m.local_id = v_local and m.nombre = (it_ ->> 'n') and m.stock is not null;
        if found then
          insert into public.resto_stock_mov (local_id, menu_id, delta, motivo, por)
            select v_local, m.id, coalesce((it_ ->> 'q')::int, 0), 'anulación de cobro repetido', v_quien
              from public.resto_menu m where m.local_id = v_local and m.nombre = (it_ ->> 'n') and m.stock is not null limit 1;
        end if;
      end loop;
    end if;
    delete from public.resto_cuentas where id = c.id;
    v_res := 'Cobro anulado: ' || case when c.mesa = 0 then 'Mostrador' else 'Mesa ' || c.mesa end || ' · ' || c.metodo || ' · ' ||
             public.resto_pesos(coalesce(c.total, 0) + coalesce(c.propina, 0) + coalesce(c.propina_tarj, 0));
  elsif a.tipo = 'corregir_metodo' then
    v_met := a.params ->> 'metodo';
    if v_met not in ('Efectivo', 'Tarjeta', 'Transferencia') or v_met = c.metodo then
      update public.resto_robi_acciones set estado = 'error', resuelto_por = v_quien, resuelto_at = now(), resultado = 'Forma de pago no válida' where id = a.id;
      return json_build_object('ok', false, 'error', 'Forma de pago no válida');
    end if;
    perform set_config('resto.robi_aut', 'on', true);
    update public.resto_cuentas set metodo = v_met, metodo_editado_por = v_quien || ' (vía Robi)', metodo_editado_motivo = left(a.motivo, 200)
     where id = c.id;
    perform set_config('resto.robi_aut', '', true);
    v_res := 'Forma de pago corregida: ' || c.metodo || ' → ' || v_met;
  end if;

  update public.resto_robi_acciones set estado = 'ejecutada', resuelto_por = v_quien, resuelto_at = now(), resultado = v_res where id = a.id;
  insert into public.resto_bitacora (local_id, quien, rol, tabla, accion, fila, detalle)
    values (v_local, v_quien, 'robi', 'resto_robi_acciones', 'AUTORIZA', a.titulo, jsonb_build_object('resultado', v_res, 'motivo', a.motivo, 'pedido_por', a.pedido_por));
  return json_build_object('ok', true, 'estado', 'ejecutada', 'resultado', v_res);
end $$;
revoke all on function public.resto_robi_resolver(uuid, boolean, text) from public, anon;
grant execute on function public.resto_robi_resolver(uuid, boolean, text) to authenticated;

-- Aviso push a la administración cuando Robi pide una autorización
create or replace function public.resto_push_robi() returns trigger language plpgsql security definer set search_path = public as $$
begin
  begin
    perform public.resto_push_enviar(new.local_id, '🤖 Robi necesita tu autorización', left(new.titulo, 180), 'robi-' || new.id);
  exception when others then null;
  end;
  return new;
end $$;
drop trigger if exists resto_push_robi on public.resto_robi_acciones;
create trigger resto_push_robi after insert on public.resto_robi_acciones for each row execute function public.resto_push_robi();

do $$ begin alter publication supabase_realtime add table public.resto_robi_acciones; exception when others then null; end $$;

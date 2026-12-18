-- 046 · RRHH desde Resto
-- 1) El garzón marca entrada/salida con GPS desde su propia sesión de Resto (entró con su PIN): no necesita RUT.
-- 2) El garzón ve su turno de hoy y su semana.
-- 3) La administración ve en Resto quién marcó hoy, atrasos y lo que falta configurar en RRHH.
-- Solo lee el RRHH existente (rrhh_estado) y escribe marcas en rrhh_marcaciones. No toca sueldos ni fichas.

create or replace function public.rrhh_sesion_garzon()
returns table(local_id uuid, garzon text, quien text)
language sql stable security definer set search_path = public, extensions as $$
  select s.local_id, s.ref, s.quien from public.resto_rol_sesion s
  where s.token_hash = encode(digest(public.resto_token_actual(), 'sha256'), 'hex')
    and s.expira > now() and s.local_id = public.resto_mi_local() and s.rol = 'garzon'
  limit 1
$$;
revoke all on function public.rrhh_sesion_garzon() from public, anon;

create or replace function public.rrhh_turno_de(p_data jsonb, p_emp text, p_dia date)
returns jsonb language sql immutable as $$
  select case when c is null then null else coalesce(
    (select t || jsonb_build_object('c', c) from jsonb_array_elements(coalesce(p_data->'params'->'turnos', '[]'::jsonb)) t where t->>'c' = c limit 1),
    jsonb_build_object('c', c, 'n', c)) end
  from (select p_data->'turnos'->(p_dia::text)->>p_emp as c) x
$$;

-- Lo que ve el garzón: su ficha mínima, turno de hoy, semana y marcas de hoy
create or replace function public.rrhh_mi_asistencia()
returns jsonb language plpgsql stable security definer set search_path = public, extensions as $$
declare g record; v_data jsonb; v_emp jsonb; v_hoy date := (now() at time zone 'America/Santiago')::date; v_sem jsonb; v_marcas jsonb; v_aus jsonb;
begin
  select * into g from public.rrhh_sesion_garzon();
  if not found then return jsonb_build_object('ok', false, 'error', 'Entra con tu nombre y PIN de Resto para marcar.'); end if;
  select data into v_data from public.rrhh_estado where local_id = g.local_id;
  if v_data is null then return jsonb_build_object('ok', false, 'sin_rrhh', true); end if;
  select e into v_emp from jsonb_array_elements(coalesce(v_data->'empleados', '[]'::jsonb)) e
   where e->>'garzonId' = g.garzon and coalesce(e->>'estado', 'Activo') = 'Activo' limit 1;
  if v_emp is null then return jsonb_build_object('ok', false, 'error', 'Aún no tienes ficha en RRHH. Pide a la administradora que te agregue.'); end if;
  select jsonb_agg(jsonb_build_object('dia', d::date, 'turno', public.rrhh_turno_de(v_data, v_emp->>'id', d::date)) order by d)
    into v_sem from generate_series(v_hoy, v_hoy + 6, interval '1 day') d;
  select coalesce(jsonb_agg(jsonb_build_object('tipo', tipo, 'ts', ts, 'distancia', round(distancia_m::numeric)) order by ts), '[]'::jsonb) into v_marcas
    from public.rrhh_marcaciones where local_id = g.local_id and emp_id = v_emp->>'id'
     and ts >= (v_hoy::timestamp at time zone 'America/Santiago');
  select a into v_aus from jsonb_array_elements(coalesce(v_data->'ausencias', '[]'::jsonb)) a
   where a->>'empId' = v_emp->>'id' and a->>'estado' = 'Aprobada' and (a->>'desde')::date <= v_hoy and (a->>'hasta')::date >= v_hoy limit 1;
  return jsonb_build_object('ok', true, 'nombre', v_emp->>'nombre', 'cargo', v_emp->>'cargo',
    'geo', coalesce((v_data->'params'->'geo'->>'activo')::boolean, false) and v_data->'params'->'geo'->>'lat' is not null,
    'radio', v_data->'params'->'geo'->'radio', 'hoy', public.rrhh_turno_de(v_data, v_emp->>'id', v_hoy),
    'ausencia', v_aus->>'tipo', 'semana', v_sem, 'marcas', v_marcas);
end $$;
revoke all on function public.rrhh_mi_asistencia() from public, anon;
grant execute on function public.rrhh_mi_asistencia() to authenticated;

-- Marcar con GPS desde la sesión de Resto (mismas reglas que rrhh_marcar: radio del local, precisión ≤ 150 m, sin repetir en 5 min)
create or replace function public.rrhh_marcar_sesion(p_tipo text, p_lat double precision, p_lng double precision, p_acc double precision, p_disp text default null)
returns jsonb language plpgsql volatile security definer set search_path = public, extensions as $$
declare g record; v_data jsonb; v_emp jsonb; v_geo jsonb; v_lat double precision; v_lng double precision; v_radio double precision; v_dist double precision; v_ult record; v_row public.rrhh_marcaciones;
begin
  if p_tipo not in ('entrada', 'salida') then return jsonb_build_object('ok', false, 'error', 'Tipo de marca inválido'); end if;
  select * into g from public.rrhh_sesion_garzon();
  if not found then return jsonb_build_object('ok', false, 'error', 'Entra con tu nombre y PIN de Resto para marcar.'); end if;
  select data into v_data from public.rrhh_estado where local_id = g.local_id;
  select e into v_emp from jsonb_array_elements(coalesce(v_data->'empleados', '[]'::jsonb)) e
   where e->>'garzonId' = g.garzon and coalesce(e->>'estado', 'Activo') = 'Activo' limit 1;
  if v_emp is null then return jsonb_build_object('ok', false, 'error', 'Aún no tienes ficha en RRHH. Pide a la administradora que te agregue.'); end if;
  v_geo := v_data->'params'->'geo';
  if v_geo is null or coalesce((v_geo->>'activo')::boolean, false) = false or v_geo->>'lat' is null then
    return jsonb_build_object('ok', false, 'error', 'El local aún no configuró su ubicación. Avisa a la administradora.');
  end if;
  if p_lat is null or p_lng is null then return jsonb_build_object('ok', false, 'error', 'No se recibió tu ubicación.'); end if;
  if p_acc is null or p_acc > 150 then
    return jsonb_build_object('ok', false, 'error', format('La señal GPS es muy imprecisa (± %s m). Activa la "ubicación precisa", acércate a una ventana e inténtalo de nuevo.', round(coalesce(p_acc, 9999)::numeric)));
  end if;
  v_lat := (v_geo->>'lat')::double precision; v_lng := (v_geo->>'lng')::double precision; v_radio := coalesce((v_geo->>'radio')::double precision, 100);
  v_dist := 2 * 6371000 * asin(sqrt(power(sin(radians(p_lat - v_lat) / 2), 2) + cos(radians(v_lat)) * cos(radians(p_lat)) * power(sin(radians(p_lng - v_lng) / 2), 2)));
  if v_dist - least(p_acc, 30) > v_radio then
    return jsonb_build_object('ok', false, 'fuera', true, 'distancia', round(v_dist::numeric),
      'error', format('Estás a %s m del local. Debes estar a menos de %s m para marcar.', round(v_dist::numeric), round(v_radio::numeric)));
  end if;
  select tipo, ts into v_ult from public.rrhh_marcaciones where local_id = g.local_id and emp_id = v_emp->>'id' order by ts desc limit 1;
  if found and v_ult.tipo = p_tipo and v_ult.ts > now() - interval '5 minutes' then
    return jsonb_build_object('ok', false, 'error', format('Ya marcaste tu %s hace un momento.', p_tipo));
  end if;
  insert into public.rrhh_marcaciones(local_id, emp_id, tipo, lat, lng, precision_m, distancia_m, via, dispositivo)
  values (g.local_id, v_emp->>'id', p_tipo, p_lat, p_lng, p_acc, v_dist, 'resto', left(p_disp, 200)) returning * into v_row;
  return jsonb_build_object('ok', true, 'tipo', v_row.tipo, 'ts', v_row.ts, 'distancia', round(v_dist::numeric), 'nombre', v_emp->>'nombre');
end $$;
revoke all on function public.rrhh_marcar_sesion(text, double precision, double precision, double precision, text) from public, anon;
grant execute on function public.rrhh_marcar_sesion(text, double precision, double precision, double precision, text) to authenticated;

-- Panel de la administración en Resto: hoy en el local + lo que falta configurar
create or replace function public.rrhh_panel_resto()
returns jsonb language plpgsql stable security definer set search_path = public, extensions as $$
declare v_local uuid := public.resto_mi_local(); v_data jsonb; v_hoy date := (now() at time zone 'America/Santiago')::date;
        v_lun date := date_trunc('week', (now() at time zone 'America/Santiago'))::date; v_tol int; v_hoy_l jsonb; v_falta jsonb;
begin
  if v_local is null or coalesce(public.resto_rol_actual(), 'admin') not in ('admin', 'ingeniero') then return jsonb_build_object('ok', false); end if;
  select data into v_data from public.rrhh_estado where local_id = v_local;
  if v_data is null then return jsonb_build_object('ok', true, 'sin_rrhh', true); end if;
  v_tol := coalesce((v_data->'params'->>'tolerancia')::int, 5);
  with emp as (
    select e->>'id' id, e->>'nombre' nombre, coalesce(e->>'rut', '') rut, coalesce(nullif(e->>'sueldo', ''), '0')::numeric sueldo
    from jsonb_array_elements(coalesce(v_data->'empleados', '[]'::jsonb)) e where coalesce(e->>'estado', 'Activo') = 'Activo'
  ), m as (
    select emp_id, min(ts) filter (where tipo = 'entrada') ent, max(ts) filter (where tipo = 'salida') sal
    from public.rrhh_marcaciones where local_id = v_local and ts >= (v_hoy::timestamp at time zone 'America/Santiago') group by emp_id
  ), x as (
    select emp.nombre, public.rrhh_turno_de(v_data, emp.id, v_hoy) t, m.ent, m.sal from emp left join m on m.emp_id = emp.id
  )
  select coalesce(jsonb_agg(jsonb_build_object('nombre', nombre, 'turno', t->>'n', 'inicio', t->>'i', 'fin', t->>'f',
      'entrada', to_char(ent at time zone 'America/Santiago', 'HH24:MI'), 'salida', to_char(sal at time zone 'America/Santiago', 'HH24:MI'),
      'atraso', case when t->>'i' is not null and ent is not null then greatest(0, (extract(epoch from ((ent at time zone 'America/Santiago')::time - (t->>'i')::time)) / 60)::int) end,
      'tolerancia', v_tol) order by coalesce(t->>'i', '99'), nombre), '[]'::jsonb)
    into v_hoy_l from x where t is not null or ent is not null;
  with emp as (
    select e->>'id' id, e->>'nombre' nombre, coalesce(e->>'rut', '') rut, coalesce(nullif(e->>'sueldo', ''), '0')::numeric sueldo
    from jsonb_array_elements(coalesce(v_data->'empleados', '[]'::jsonb)) e where coalesce(e->>'estado', 'Activo') = 'Activo'
  )
  select jsonb_build_object(
    'ubicacion', not (coalesce((v_data->'params'->'geo'->>'activo')::boolean, false) and v_data->'params'->'geo'->>'lat' is not null),
    'sin_rut', (select coalesce(jsonb_agg(nombre order by nombre), '[]'::jsonb) from emp where rut = ''),
    'sin_sueldo', (select coalesce(jsonb_agg(nombre order by nombre), '[]'::jsonb) from emp where sueldo <= 0),
    'sin_turno_semana', (select coalesce(jsonb_agg(nombre order by nombre), '[]'::jsonb) from emp
                          where not exists (select 1 from generate_series(v_lun, v_lun + 6, interval '1 day') d where v_data->'turnos'->(d::date::text) ? emp.id))
  ) into v_falta;
  return jsonb_build_object('ok', true, 'hoy', v_hoy_l, 'falta', v_falta, 'activos', (select count(*) from jsonb_array_elements(coalesce(v_data->'empleados', '[]'::jsonb)) e where coalesce(e->>'estado', 'Activo') = 'Activo'));
end $$;
revoke all on function public.rrhh_panel_resto() from public, anon;
grant execute on function public.rrhh_panel_resto() to authenticated;

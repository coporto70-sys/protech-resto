-- 049 · Música de la Pantalla del local: también la cambian los garzones (no cocina)
-- Función resto_tv_musica_set: la administradora, el ingeniero y los garzones del local pegan un link de YouTube
-- (o lo dejan vacío para volver al piano). Queda registrado quién la puso. La cocina no puede.
alter table public.resto_locales add column if not exists tv_musica text;
alter table public.resto_locales add column if not exists tv_musica_por text;

create or replace function public.resto_tv_musica_set(p_url text) returns json
language plpgsql security definer set search_path = public as $$
declare v_url text := nullif(btrim(coalesce(p_url, '')), ''); v_local uuid := public.resto_mi_local(); v_quien text;
begin
  if v_local is null then raise exception 'sin_local'; end if;
  if not public.resto_puede(array['admin', 'garzon']) then raise exception 'sin_permiso'; end if;
  if v_url is not null and (length(v_url) > 300
     or v_url !~* '^(https?://)?([a-z0-9-]+\.)*(youtube\.com|youtu\.be|youtube-nocookie\.com)(/|$)') then
    raise exception 'no_youtube';
  end if;
  v_quien := coalesce(public.resto_quien_actual(), 'Administradora');
  update public.resto_locales set tv_musica = v_url, tv_musica_por = case when v_url is null then null else v_quien end where id = v_local;
  return json_build_object('ok', true, 'por', v_quien);
end $$;
revoke all on function public.resto_tv_musica_set(text) from public, anon;
grant execute on function public.resto_tv_musica_set(text) to authenticated;

insert into public.resto_migraciones (nombre) values ('049_tv_musica_garzones') on conflict do nothing;

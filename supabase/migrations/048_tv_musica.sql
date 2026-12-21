-- 048 · Pantalla del local: música de YouTube elegida por el local
-- Agrega resto_locales.tv_musica (link de un video, lista o transmisión de YouTube).
-- Vacío = la pantalla usa el piano suave incluido. Solo la administradora lo cambia (política p_loc_upd ya existente).
alter table public.resto_locales add column if not exists tv_musica text;
insert into public.resto_migraciones (nombre) values ('048_tv_musica') on conflict do nothing;

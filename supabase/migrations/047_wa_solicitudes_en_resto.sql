-- 047 · Los encargos de torta que deja el asistente de WhatsApp se ven en "Ventas de tortas"
-- La caja del local los lee y los marca como atendidos (pasados a encargo) o descartados. El asistente (service role) los crea.
create policy p_wa_sol_sel on public.resto_wa_solicitudes for select using (local_id = public.resto_mi_local());
create policy p_wa_sol_upd on public.resto_wa_solicitudes for update using (local_id = public.resto_mi_local() and public.resto_puede_caja()) with check (local_id = public.resto_mi_local() and public.resto_puede_caja());
grant select, update on public.resto_wa_solicitudes to authenticated;

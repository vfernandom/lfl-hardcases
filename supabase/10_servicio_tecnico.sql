-- 10) Servicio técnico: cases que entran a reparación o mantenimiento.
-- Agrega la colección 'servicios' a la tabla docs (ingreso, diagnóstico, estado del case).
-- El presupuesto de reparación y su OT siguen en 'presupuestos' y 'ots'; las reglas pendientes van en config/servtec.
-- Correr una sola vez en Supabase (SQL Editor). No toca datos existentes.

alter table public.docs drop constraint if exists docs_col_check;
alter table public.docs add constraint docs_col_check check (col in (
  'config','materiales','productos','presupuestos','clientes',
  'plan','fondos','proveedores','compras','ordenes','movimientos','asientos','stockajustes',
  'ots','stockmovs','wachats','wamsgs','servicios'));

-- Cualquier usuario del equipo registra ingresos y los actualiza. Borrar: solo administradores (docs_admin_del).
drop policy if exists docs_servicios_ins on public.docs;
drop policy if exists docs_servicios_upd on public.docs;
create policy docs_servicios_ins on public.docs for insert to authenticated with check (col = 'servicios');
create policy docs_servicios_upd on public.docs for update to authenticated using (col = 'servicios') with check (col = 'servicios');

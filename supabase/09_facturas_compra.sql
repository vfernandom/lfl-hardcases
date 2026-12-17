-- =====================================================================
-- LFL Hardcase · Facturas de compra / gasto adjuntas (foto, PDF o XML)
-- Pegar en Supabase → SQL Editor → Run. Se puede volver a correr. No borra datos.
-- Crea un espacio PRIVADO "compras" (Storage) donde queda guardado el archivo de
-- cada factura cargada en "Registrar compra". Todos los usuarios con sesión pueden
-- subir y ver; solo un socio puede borrar.
-- =====================================================================
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('compras', 'compras', false, 20971520,
        array['image/jpeg','image/png','image/webp','application/pdf','text/xml','application/xml'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists compras_archivos_leer on storage.objects;
create policy compras_archivos_leer on storage.objects for select to authenticated
  using (bucket_id = 'compras');
drop policy if exists compras_archivos_subir on storage.objects;
create policy compras_archivos_subir on storage.objects for insert to authenticated
  with check (bucket_id = 'compras');
drop policy if exists compras_archivos_borrar on storage.objects;
create policy compras_archivos_borrar on storage.objects for delete to authenticated
  using (bucket_id = 'compras' and public.es_socio());

-- =====================================================================
-- LFL Hardcase · WhatsApp: fotos y PDF que mandan los clientes
-- Pegar en Supabase → SQL Editor → Run. Se puede volver a correr. No borra datos.
-- Crea un espacio PRIVADO "whatsapp" (Storage). Los archivos los sube solo la
-- función "whatsapp" del servidor; los usuarios de LFL Gestión solo pueden verlos.
-- =====================================================================
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('whatsapp', 'whatsapp', false, 26214400,
        array['image/jpeg','image/png','image/webp','application/pdf'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists wa_archivos_leer on storage.objects;
create policy wa_archivos_leer on storage.objects for select to authenticated
  using (bucket_id = 'whatsapp');

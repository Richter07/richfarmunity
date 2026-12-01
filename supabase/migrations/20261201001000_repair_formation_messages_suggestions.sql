alter table public.formations
  add column if not exists prix text,
  add column if not exists description text,
  add column if not exists type_formation text,
  add column if not exists lieu_formation text,
  add column if not exists type_culture text,
  add column if not exists image_url text,
  add column if not exists images jsonb;

update public.formations
set description = case when description is null then contenu else description end,
    images = case when images is null and image_url is not null then jsonb_build_array(image_url) else coalesce(images, '[]'::jsonb) end;

alter table public.messages
  add column if not exists lu boolean not null default false;

alter table public.suggestions
  add column if not exists reponse_admin text,
  add column if not exists reponse_at timestamptz,
  add column if not exists reponse_by uuid,
  add column if not exists reponse_non_lue boolean not null default false;

create index if not exists suggestions_reponse_non_lue_idx
  on public.suggestions (user_id, reponse_non_lue)
  where reponse_non_lue is true;

alter table public.publications
  add column if not exists expire_at timestamptz;

create index if not exists publications_created_at_idx
  on public.publications (created_at);

create extension if not exists pg_cron with schema pg_catalog;

select cron.unschedule(jobid)
from cron.job
where jobname = 'richfarmunity-auto-expire-publications';

select cron.schedule(
  'richfarmunity-auto-expire-publications',
  '30 3 * * *',
  $job$
    delete from public.publications
    where created_at is not null
      and created_at < now() - interval '180 days';
  $job$
);

insert into storage.buckets (id, name, public)
values ('formations-media', 'formations-media', true)
on conflict (id) do update
set name = excluded.name,
    public = true;

drop policy if exists "Public view formations media" on storage.objects;
drop policy if exists "Lecture publique media formations" on storage.objects;
drop policy if exists "Admin peut uploader media formations" on storage.objects;
drop policy if exists formations_media_public_select on storage.objects;
drop policy if exists formations_media_admin_insert on storage.objects;
drop policy if exists formations_media_admin_update on storage.objects;
drop policy if exists formations_media_admin_delete on storage.objects;

create policy formations_media_public_select
  on storage.objects
  for select
  to public
  using (bucket_id = 'formations-media');

create policy formations_media_admin_insert
  on storage.objects
  for insert
  to authenticated
  with check (
    bucket_id = 'formations-media'
    and exists (
      select 1 from public.profiles
      where profiles.id = auth.uid()
        and profiles.is_admin is true
    )
  );

create policy formations_media_admin_update
  on storage.objects
  for update
  to authenticated
  using (
    bucket_id = 'formations-media'
    and exists (
      select 1 from public.profiles
      where profiles.id = auth.uid()
        and profiles.is_admin is true
    )
  )
  with check (
    bucket_id = 'formations-media'
    and exists (
      select 1 from public.profiles
      where profiles.id = auth.uid()
        and profiles.is_admin is true
    )
  );

create policy formations_media_admin_delete
  on storage.objects
  for delete
  to authenticated
  using (
    bucket_id = 'formations-media'
    and exists (
      select 1 from public.profiles
      where profiles.id = auth.uid()
        and profiles.is_admin is true
    )
  );

drop policy if exists "allow all" on public.messages;
drop policy if exists "allow all messages" on public.messages;
drop policy if exists messages_select_participants on public.messages;
drop policy if exists messages_insert_sender on public.messages;
drop policy if exists messages_update_participants on public.messages;

create policy messages_select_participants
  on public.messages
  for select
  to authenticated
  using (auth.uid() = from_user or auth.uid() = to_user);

create policy messages_insert_sender
  on public.messages
  for insert
  to authenticated
  with check (auth.uid() = from_user);

create policy messages_update_participants
  on public.messages
  for update
  to authenticated
  using (auth.uid() = from_user or auth.uid() = to_user)
  with check (auth.uid() = from_user or auth.uid() = to_user);

drop policy if exists suggestions_author_mark_response_read on public.suggestions;
create policy suggestions_author_mark_response_read
  on public.suggestions
  for update
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

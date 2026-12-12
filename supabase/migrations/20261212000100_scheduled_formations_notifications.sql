alter table public.formations
  add column if not exists publish_at timestamptz,
  add column if not exists status text;

update public.formations
set status = coalesce(status, 'published'),
    publish_at = coalesce(publish_at, created_at, now())
where status is null or publish_at is null;

alter table public.formations
  alter column status set default 'draft',
  alter column status set not null,
  alter column publish_at set not null;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'formations_status_check'
      and conrelid = 'public.formations'::regclass
  ) then
    alter table public.formations
      add constraint formations_status_check
      check (status in ('draft', 'scheduled', 'published'));
  end if;
end
$$;

create index if not exists formations_publication_schedule_idx
  on public.formations (status, publish_at);

alter table public.formations enable row level security;

drop policy if exists formations_select_visible on public.formations;
create policy formations_select_visible
  on public.formations
  for select
  to anon, authenticated
  using (
    (status = 'published' and publish_at <= now())
    or auteur_id = (select auth.uid())
    or exists (
      select 1 from public.profiles
      where profiles.id = (select auth.uid())
        and profiles.is_admin is true
    )
  );

drop policy if exists formations_publication_visibility on public.formations;
create policy formations_publication_visibility
  on public.formations
  as restrictive
  for select
  to anon, authenticated
  using (
    (status = 'published' and publish_at <= now())
    or auteur_id = (select auth.uid())
    or exists (
      select 1 from public.profiles
      where profiles.id = (select auth.uid())
        and profiles.is_admin is true
    )
  );

alter table public.profiles
  add column if not exists langue text not null default 'fr';

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'profiles_langue_check'
      and conrelid = 'public.profiles'::regclass
  ) then
    alter table public.profiles
      add constraint profiles_langue_check
      check (langue in ('fr', 'en', 'zh'));
  end if;
end
$$;

create or replace function public.sync_profile_language_from_auth()
returns trigger
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
declare
  preferred_language text;
begin
  select raw_user_meta_data ->> 'langue'
    into preferred_language
  from auth.users
  where id = new.id;

  if preferred_language in ('fr', 'en', 'zh') then
    update public.profiles
    set langue = preferred_language
    where id = new.id
      and langue = 'fr';
  end if;
  return new;
end;
$$;

drop trigger if exists profiles_sync_auth_language on public.profiles;
create trigger profiles_sync_auth_language
  after insert on public.profiles
  for each row execute function public.sync_profile_language_from_auth();

alter table public.publications
  add column if not exists motif_refus text;

alter table public.publications enable row level security;

drop policy if exists publications_visible_select on public.publications;
create policy publications_visible_select
  on public.publications
  for select
  to anon, authenticated
  using (
    (approuve is true and statut_moderation = 'publiee')
    or user_id = (select auth.uid())
    or exists (
      select 1 from public.profiles
      where profiles.id = (select auth.uid())
        and profiles.is_admin is true
    )
  );

drop policy if exists publications_visibility_restriction on public.publications;
create policy publications_visibility_restriction
  on public.publications
  as restrictive
  for select
  to anon, authenticated
  using (
    (approuve is true and statut_moderation = 'publiee')
    or user_id = (select auth.uid())
    or exists (
      select 1 from public.profiles
      where profiles.id = (select auth.uid())
        and profiles.is_admin is true
    )
  );

alter table public.notifications
  alter column alerte_id drop not null,
  alter column annonce_id drop not null,
  add column if not exists titre text,
  add column if not exists message text,
  add column if not exists lien text;

update public.notifications
set titre = coalesce(titre, 'Nouvelle annonce correspondant à votre alerte'),
    message = coalesce(message, 'Une annonce correspond à vos critères de recherche.'),
    lien = coalesce(lien, '/?view=publications');

alter table public.notifications
  alter column titre set not null,
  alter column message set not null;

create index if not exists notifications_user_unread_idx
  on public.notifications (user_id, created_at desc)
  where lu is false;

create or replace function public.notify_profile_events()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if tg_op = 'INSERT' then
    insert into public.notifications (user_id, titre, message, lien)
    select p.id,
      'Nouvelle inscription',
      case when new.type_acteur = 'Membre d''institution'
        then 'Une demande de membre d''institution attend votre validation.'
        else 'Un nouvel utilisateur vient de créer un compte.'
      end,
      '/?view=' || case when new.type_acteur = 'Membre d''institution' then 'moderation' else 'membres' end
    from public.profiles p
    where p.is_admin is true;
  elsif new.type_acteur = 'Membre d''institution'
      and old.type_acteur is distinct from new.type_acteur
      and new.compte_approuve is not true then
    insert into public.notifications (user_id, titre, message, lien)
    select p.id,
      'Demande de membre d’institution',
      'Une nouvelle demande institutionnelle attend votre validation.',
      '/?view=moderation'
    from public.profiles p
    where p.is_admin is true;
  elsif old.compte_approuve is distinct from true
      and new.compte_approuve is true
      and new.is_admin is not true then
    insert into public.notifications (user_id, titre, message, lien)
    values (
      new.id,
      case when new.type_acteur = 'Membre d''institution'
        then 'Demande institutionnelle approuvée'
        else 'Compte validé'
      end,
      case when new.type_acteur = 'Membre d''institution'
        then 'Votre accès aux contenus institutionnels est maintenant activé.'
        else 'Votre compte a été validé par l’administrateur.'
      end,
      '/?view=compte'
    );
  end if;
  return new;
end;
$$;

drop trigger if exists notify_profile_insert on public.profiles;
create trigger notify_profile_insert
  after insert on public.profiles
  for each row execute function public.notify_profile_events();

drop trigger if exists notify_profile_approval on public.profiles;
create trigger notify_profile_approval
  after update of compte_approuve on public.profiles
  for each row execute function public.notify_profile_events();

create or replace function public.notify_scheduled_formation_published()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if old.status = 'scheduled'
     and new.status = 'published' then
    insert into public.notifications (user_id, titre, message, lien)
    select p.id,
      'Nouvelle formation publiée',
      'La formation « ' || new.titre || ' » est maintenant disponible.',
      '/?view=formations&id=' || new.id
    from public.profiles p
    where coalesce(p.compte_banni, false) is false
      and coalesce(p.compte_rejete, false) is false;
  end if;
  return new;
end;
$$;

drop trigger if exists notify_scheduled_formation_published on public.formations;
create trigger notify_scheduled_formation_published
  after update of status on public.formations
  for each row execute function public.notify_scheduled_formation_published();

create or replace function public.notify_purchase_moderation_events()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if tg_op = 'INSERT'
     and new.type_annonce = 'achat'
     and new.statut_moderation = 'en_attente' then
    insert into public.notifications (user_id, titre, message, lien)
    select p.id,
      'Achat à modérer',
      'Une nouvelle annonce d’achat attend votre validation : « ' || new.titre || ' ». ',
      '/?view=moderation-achats'
    from public.profiles p
    where p.is_admin is true;
  elsif old.statut_moderation = 'en_attente'
      and new.statut_moderation = 'refusee'
      and old.user_id is not null then
    insert into public.notifications (user_id, titre, message, lien)
    values (
      new.user_id,
      'Annonce refusée',
      'Votre annonce « ' || new.titre || ' » a été refusée. Motif : '
        || coalesce(nullif(btrim(new.motif_refus), ''), 'aucun motif communiqué'),
      '/?view=publications'
    );
  end if;
  return new;
end;
$$;

drop trigger if exists notify_purchase_moderation_events on public.publications;
create trigger notify_purchase_moderation_events
  after insert or update of statut_moderation on public.publications
  for each row execute function public.notify_purchase_moderation_events();

create extension if not exists pg_net;

create or replace function public.queue_admin_email_event(
  event_name text,
  profile_id uuid default null,
  publication_id uuid default null
)
returns void
language plpgsql
security definer
set search_path = public, net, vault, pg_temp
as $$
declare
  webhook_secret text;
begin
  select decrypted_secret into webhook_secret
  from vault.decrypted_secrets
  where name = 'admin_notify_webhook_secret'
  limit 1;

  if webhook_secret is null or webhook_secret = '' then
    raise warning 'admin_notify_webhook_secret is missing; admin email webhook was not queued';
    return;
  end if;

  perform net.http_post(
    url := 'https://eablggolxlmnquryqztp.supabase.co/functions/v1/admin-notify',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || webhook_secret
    ),
    body := jsonb_build_object(
      'event', event_name,
      'profile_id', profile_id,
      'publication_id', publication_id
    )
  );
end;
$$;

create or replace function public.queue_profile_admin_email()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  perform public.queue_admin_email_event(
    case when new.type_acteur = 'Membre d''institution'
      then 'institution_request'
      else 'new_registration'
    end,
    new.id
  );
  return new;
end;
$$;

drop trigger if exists queue_profile_admin_email on public.profiles;
create trigger queue_profile_admin_email
  after insert on public.profiles
  for each row execute function public.queue_profile_admin_email();

create or replace function public.queue_institution_admin_email()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if new.type_acteur = 'Membre d''institution'
     and old.type_acteur is distinct from new.type_acteur
     and new.compte_approuve is not true then
    perform public.queue_admin_email_event('institution_request', new.id);
  end if;
  return new;
end;
$$;

drop trigger if exists queue_institution_admin_email on public.profiles;
create trigger queue_institution_admin_email
  after update of type_acteur on public.profiles
  for each row execute function public.queue_institution_admin_email();

create or replace function public.queue_purchase_admin_email()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if new.type_annonce = 'achat'
     and new.statut_moderation = 'en_attente' then
    perform public.queue_admin_email_event('purchase_moderation', null, new.id);
  end if;
  return new;
end;
$$;

drop trigger if exists queue_purchase_admin_email on public.publications;
create trigger queue_purchase_admin_email
  after insert on public.publications
  for each row execute function public.queue_purchase_admin_email();

revoke all on function public.queue_admin_email_event(text, uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.queue_admin_email_event(text, uuid, uuid)
  to service_role;

create extension if not exists pg_cron with schema pg_catalog;

select cron.unschedule(jobid)
from cron.job
where jobname = 'richfarmunity-publish-scheduled-formations';

select cron.schedule(
  'richfarmunity-publish-scheduled-formations',
  '* * * * *',
  $job$
    select net.http_post(
      url := 'https://eablggolxlmnquryqztp.supabase.co/functions/v1/publish-scheduled-formations',
      headers := '{"Content-Type":"application/json"}'::jsonb,
      body := '{}'::jsonb
    );
  $job$
);

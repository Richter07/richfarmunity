create table if not exists public.badge_payment_transactions (
  transaction_id text primary key,
  user_id uuid not null references public.profiles(id) on delete restrict,
  amount integer not null check (amount = 2000),
  currency text not null check (currency = 'XOF'),
  status text not null default 'pending' check (status in ('pending', 'approved')),
  created_at timestamptz not null default now(),
  paid_at timestamptz
);

alter table public.badge_payment_transactions enable row level security;
revoke all on table public.badge_payment_transactions from anon, authenticated;
grant all on table public.badge_payment_transactions to service_role;

alter table public.prix_marche enable row level security;
do $$
declare
  existing_policy record;
begin
  for existing_policy in
    select policyname
    from pg_policies
    where schemaname = 'public'
      and tablename = 'prix_marche'
  loop
    execute format('drop policy %I on public.prix_marche', existing_policy.policyname);
  end loop;
end;
$$;

revoke all on table public.prix_marche from anon, authenticated;
grant select, insert, delete on table public.prix_marche to anon, authenticated;
grant update (approuve, rejete, is_validated, statut)
  on table public.prix_marche to authenticated;

create policy prix_marche_public_read
  on public.prix_marche
  for select
  to anon, authenticated
  using (
    approuve is true
    and rejete is not true
    and is_validated is true
    and statut = 'valide'
  );

create policy prix_marche_owner_read
  on public.prix_marche
  for select
  to authenticated
  using (user_id = (select auth.uid()));

create policy prix_marche_admin_read
  on public.prix_marche
  for select
  to authenticated
  using (
    exists (
      select 1 from public.profiles
      where profiles.id = (select auth.uid())
        and profiles.is_admin is true
    )
  );

create policy prix_marche_owner_insert
  on public.prix_marche
  for insert
  to authenticated
  with check (
    user_id = (select auth.uid())
    and approuve is false
    and rejete is false
    and is_validated is false
    and statut = 'en_attente'
  );

create policy prix_marche_admin_update
  on public.prix_marche
  for update
  to authenticated
  using (
    exists (
      select 1 from public.profiles
      where profiles.id = (select auth.uid())
        and profiles.is_admin is true
    )
  )
  with check (
    exists (
      select 1 from public.profiles
      where profiles.id = (select auth.uid())
        and profiles.is_admin is true
    )
  );

create policy prix_marche_admin_delete
  on public.prix_marche
  for delete
  to authenticated
  using (
    exists (
      select 1 from public.profiles
      where profiles.id = (select auth.uid())
        and profiles.is_admin is true
    )
  );

alter table public.prix_history enable row level security;
alter table public.ratings enable row level security;
alter table public.messages enable row level security;

drop policy if exists "allow all prix_history" on public.prix_history;
drop policy if exists prix_history_public_read on public.prix_history;
drop policy if exists prix_history_admin_insert on public.prix_history;
drop policy if exists prix_history_public_insert on public.prix_history;
drop policy if exists prix_history_authenticated_read on public.prix_history;

create policy prix_history_public_read
  on public.prix_history
  for select
  to anon, authenticated
  using (true);

drop policy if exists prix_history_authenticated_insert on public.prix_history;
create policy prix_history_admin_insert
  on public.prix_history
  for insert
  to authenticated
  with check (
    exists (
      select 1
      from public.profiles
      where profiles.id = (select auth.uid())
        and profiles.is_admin is true
    )
  );

revoke all on table public.prix_history from anon, authenticated;
grant select (id, produit, marche, prix, created_at)
  on table public.prix_history to anon, authenticated;
grant insert (produit, marche, prix, source_user)
  on table public.prix_history to authenticated;

drop policy if exists "allow all ratings" on public.ratings;
drop policy if exists ratings_public_read on public.ratings;
drop policy if exists ratings_participant_read on public.ratings;
drop policy if exists ratings_authenticated_insert on public.ratings;
drop policy if exists ratings_authenticated_update on public.ratings;
drop policy if exists ratings_authenticated_delete on public.ratings;
drop policy if exists ratings_public_insert on public.ratings;
drop policy if exists ratings_authenticated_read on public.ratings;

create policy ratings_participant_read
  on public.ratings
  for select
  to authenticated
  using (
    from_user = (select auth.uid())
    or to_user = (select auth.uid())
  );

create policy ratings_authenticated_insert
  on public.ratings
  for insert
  to authenticated
  with check (
    from_user = (select auth.uid())
    and from_user <> to_user
    and exists (
      select 1
      from public.messages as sent
      where sent.from_user = (select auth.uid())
        and sent.to_user = ratings.to_user
    )
    and exists (
      select 1
      from public.messages as received
      where received.from_user = ratings.to_user
        and received.to_user = (select auth.uid())
    )
  );

revoke all on table public.ratings from anon, authenticated;
grant select on table public.ratings to authenticated;
grant insert (from_user, to_user, stars, comment)
  on table public.ratings to authenticated;

create or replace function public.refresh_profile_rating()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  cible uuid;
begin
  cible := coalesce(new.to_user, old.to_user);
  update public.profiles as p
  set
    rating_avg = coalesce(
      (select avg(r.stars)::numeric(3,2) from public.ratings as r where r.to_user = cible),
      0
    ),
    rating_count = coalesce(
      (select count(*) from public.ratings as r where r.to_user = cible),
      0
    )
  where p.id = cible;
  return coalesce(new, old);
end;
$$;

revoke all on function public.refresh_profile_rating() from public, anon, authenticated;

drop policy if exists "allow all messages" on public.messages;

alter table public.analytics_events enable row level security;
do $$
declare
  existing_policy record;
begin
  for existing_policy in
    select policyname
    from pg_policies
    where schemaname = 'public'
      and tablename = 'analytics_events'
  loop
    execute format('drop policy %I on public.analytics_events', existing_policy.policyname);
  end loop;
end;
$$;

revoke all on table public.analytics_events from public, anon, authenticated;
grant insert (event_type, page, user_id, metadata)
  on table public.analytics_events to anon, authenticated;
grant select on table public.analytics_events to authenticated;

create policy analytics_events_insert_own
  on public.analytics_events
  for insert
  to anon, authenticated
  with check (user_id is null or user_id = (select auth.uid()));

create policy analytics_events_admin_read
  on public.analytics_events
  for select
  to authenticated
  using (
    exists (
      select 1
      from public.profiles
      where profiles.id = (select auth.uid())
        and profiles.is_admin is true
    )
  );

alter table public.suggestions enable row level security;

do $$
declare
  existing_policy record;
begin
  for existing_policy in
    select policyname
    from pg_policies
    where schemaname = 'public'
      and tablename = 'suggestions'
  loop
    execute format('drop policy %I on public.suggestions', existing_policy.policyname);
  end loop;
end;
$$;

create policy suggestions_author_or_admin_read
  on public.suggestions
  for select
  to authenticated
  using (
    user_id = (select auth.uid())
    or exists (
      select 1
      from public.profiles
      where profiles.id = (select auth.uid())
        and profiles.is_admin is true
    )
  );

create policy suggestions_author_insert
  on public.suggestions
  for insert
  to authenticated
  with check (user_id = (select auth.uid()));

create policy suggestions_admin_delete
  on public.suggestions
  for delete
  to authenticated
  using (
    exists (
      select 1
      from public.profiles
      where profiles.id = (select auth.uid())
        and profiles.is_admin is true
    )
  );

revoke update on table public.suggestions from anon, authenticated;
grant select, insert, delete on table public.suggestions to authenticated;

create or replace function public.admin_update_suggestion(
  target_suggestion_id uuid,
  reply_text text default null,
  new_status text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  updated_id uuid;
begin
  if actor is null then
    raise exception 'Authentification requise'
      using errcode = '42501';
  end if;

  if not exists (
    select 1 from public.profiles
    where profiles.id = actor and profiles.is_admin is true
  ) then
    perform public.log_denied_admin_attempt('denied_suggestion_update', target_suggestion_id);
    return null;
  end if;

  if new_status is not null and new_status not in ('lu', 'traite') then
    raise exception 'Statut invalide';
  end if;

  update public.suggestions
  set reponse_admin = case when reply_text is null then reponse_admin else reply_text end,
      reponse_at = case when reply_text is null then reponse_at else now() end,
      reponse_by = case when reply_text is null then reponse_by else actor end,
      reponse_non_lue = case when reply_text is null then reponse_non_lue else true end,
      statut = coalesce(new_status, case when reply_text is not null then 'traite' else statut end)
  where id = target_suggestion_id
  returning id into updated_id;

  if updated_id is null then
    raise exception 'Suggestion introuvable';
  end if;

  return updated_id;
end;
$$;

revoke all on function public.admin_update_suggestion(uuid, text, text) from public, anon;
grant execute on function public.admin_update_suggestion(uuid, text, text) to authenticated;

create or replace function public.mark_suggestion_response_read(suggestion_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'Authentification requise';
  end if;

  update public.suggestions
  set reponse_non_lue = false
  where id = suggestion_id
    and user_id = auth.uid();
end;
$$;

revoke all on function public.mark_suggestion_response_read(uuid) from public, anon;
grant execute on function public.mark_suggestion_response_read(uuid) to authenticated;

create table if not exists public.admin_audit_log (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid not null references public.profiles(id) on delete restrict,
  action text not null,
  table_name text not null,
  record_id uuid,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

alter table public.admin_audit_log
  add column if not exists details jsonb not null default '{}'::jsonb;

alter table public.admin_audit_log enable row level security;
drop policy if exists admin_audit_log_admin_read on public.admin_audit_log;
drop policy if exists admin_audit_log_admin_insert on public.admin_audit_log;
drop policy if exists admin_audit_log_admin_select on public.admin_audit_log;
drop policy if exists admin_audit_log_admin_action_insert on public.admin_audit_log;
revoke all on table public.admin_audit_log from anon, authenticated;
grant select on table public.admin_audit_log to authenticated;

create policy admin_audit_log_admin_select
  on public.admin_audit_log
  for select
  to authenticated
  using (
    exists (
      select 1 from public.profiles
      where profiles.id = (select auth.uid())
        and profiles.is_admin is true
    )
  );

create or replace function public.export_members_admin(
  p_department text default null,
  p_search text default null,
  p_verified_only boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  exported_members jsonb;
  search_pattern text;
begin
  if auth.uid() is null then
    return jsonb_build_object('error', 'AccÃ¨s rÃ©servÃ© aux administrateurs');
  end if;

  if not exists (
    select 1
    from public.profiles as admin_profile
    where admin_profile.id = auth.uid()
      and admin_profile.is_admin is true
  ) then
    perform public.log_denied_admin_attempt('denied_export_members', null);
    return jsonb_build_object('error', 'AccÃ¨s rÃ©servÃ© aux administrateurs');
  end if;

  search_pattern := '%' || replace(replace(replace(btrim(p_search), '\', '\\'), '%', '\%'), '_', '\_') || '%';

  select coalesce(
    jsonb_agg(
      to_jsonb(member) || jsonb_build_object(
        'publication_count', (
          select count(*) from public.publications as publication
          where publication.user_id = member.id
        ),
        'price_count', (
          select count(*) from public.prix_marche as price
          where price.user_id = member.id
        )
      )
    ),
    '[]'::jsonb
  )
  into exported_members
  from public.profiles as member
  where (p_department is null or (to_jsonb(member) ->> 'departement') = p_department)
    and (not p_verified_only or member.is_verified is true)
    and (
      nullif(btrim(p_search), '') is null
      or (to_jsonb(member) ->> 'prenom') ilike search_pattern escape '\'
      or (to_jsonb(member) ->> 'nom') ilike search_pattern escape '\'
      or (to_jsonb(member) ->> 'email') ilike search_pattern escape '\'
      or (to_jsonb(member) ->> 'telephone') ilike search_pattern escape '\'
      or (to_jsonb(member) ->> 'type_acteur') ilike search_pattern escape '\'
      or (to_jsonb(member) ->> 'domaine') ilike search_pattern escape '\'
      or (to_jsonb(member) ->> 'departement') ilike search_pattern escape '\'
      or (to_jsonb(member) ->> 'commune') ilike search_pattern escape '\'
    );

  insert into public.admin_audit_log(actor_id, action, table_name, details)
  values (
    auth.uid(),
    'export_members',
    'profiles',
    jsonb_build_object(
      'department', p_department,
      'search', p_search,
      'verified_only', p_verified_only,
      'count', jsonb_array_length(exported_members)
    )
  );

  return exported_members;
end;
$$;

revoke all on function public.export_members_admin(text, text, boolean) from public, anon;
grant execute on function public.export_members_admin(text, text, boolean) to authenticated;

create or replace function public.log_denied_admin_attempt(attempt_action text, target_record_id uuid default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  recent_attempts bigint;
begin
  if actor is null or attempt_action not like 'denied_%' then
    raise exception 'Action non autorisÃ©e'
      using errcode = '42501';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(actor::text || ':denied-admin', 0));
  select count(*)
  into recent_attempts
  from public.admin_audit_log
  where actor_id = actor
    and action like 'denied_%'
    and created_at >= now() - interval '1 minute';

  if recent_attempts >= 5 then
    raise exception 'Trop de tentatives dâ€™action administrateur refusÃ©es'
      using errcode = '42501';
  end if;

  insert into public.admin_audit_log(actor_id, action, table_name, record_id)
  values (
    actor,
    attempt_action,
    case
      when attempt_action like '%export%' then 'profiles'
      when attempt_action like '%price%' then 'prix_marche'
      else 'suggestions'
    end,
    target_record_id
  );
end;
$$;

revoke all on function public.log_denied_admin_attempt(text, uuid) from public, anon;
grant execute on function public.log_denied_admin_attempt(text, uuid) to authenticated;

create or replace function public.admin_moderate_price(
  target_price_id uuid,
  moderation_action text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  changed_rows bigint;
begin
  if actor is null then
    raise exception 'Authentification requise'
      using errcode = '42501';
  end if;

  if not exists (
    select 1 from public.profiles
    where profiles.id = actor and profiles.is_admin is true
  ) then
    perform public.log_denied_admin_attempt('denied_price_moderation', target_price_id);
    return false;
  end if;

  if moderation_action = 'validate' then
    update public.prix_marche
    set approuve = true, rejete = false, is_validated = true, statut = 'valide'
    where id = target_price_id
      and approuve is false
      and rejete is false
      and statut = 'en_attente';
  elsif moderation_action = 'reject' then
    update public.prix_marche
    set approuve = false, rejete = true, is_validated = false, statut = 'refuse'
    where id = target_price_id
      and approuve is false
      and rejete is false
      and statut = 'en_attente';
  elsif moderation_action = 'delete' then
    delete from public.prix_marche where id = target_price_id;
  else
    raise exception 'Action de modÃ©ration invalide';
  end if;

  get diagnostics changed_rows = row_count;
  return changed_rows > 0;
end;
$$;

revoke all on function public.admin_moderate_price(uuid, text) from public, anon;
grant execute on function public.admin_moderate_price(uuid, text) to authenticated;

create or replace function public.audit_admin_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  actor_is_admin boolean := false;
  target_id uuid;
begin
  if actor is null then
    return coalesce(new, old);
  end if;

  select coalesce(p.is_admin, false)
  into actor_is_admin
  from public.profiles as p
  where p.id = actor;

  if actor_is_admin then
    target_id := coalesce(new.id, old.id);
    insert into public.admin_audit_log(actor_id, action, table_name, record_id)
    values (actor, lower(tg_op), tg_table_name, target_id);
  end if;

  return coalesce(new, old);
end;
$$;

revoke all on function public.audit_admin_change() from public, anon, authenticated;

drop trigger if exists audit_admin_price_changes on public.prix_marche;
create trigger audit_admin_price_changes
  after update or delete on public.prix_marche
  for each row execute function public.audit_admin_change();

drop trigger if exists audit_admin_suggestion_changes on public.suggestions;
create trigger audit_admin_suggestion_changes
  after update or delete on public.suggestions
  for each row execute function public.audit_admin_change();

drop trigger if exists audit_admin_profile_changes on public.profiles;
create trigger audit_admin_profile_changes
  after update on public.profiles
  for each row execute function public.audit_admin_change();

create or replace function public.enforce_profile_privileged_fields()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  actor_is_admin boolean := false;
begin
  if actor is null and current_setting('role', true) in ('service_role', 'postgres', 'supabase_admin') then
    return new;
  end if;

  if actor is not null then
    select coalesce(p.is_admin, false)
    into actor_is_admin
    from public.profiles as p
    where p.id = actor;
  end if;

  if not actor_is_admin then
    new.is_admin := old.is_admin;
    new.is_verified := old.is_verified;
    new.badge_verifie := old.badge_verifie;
    new.badge_paye_le := old.badge_paye_le;
    if pg_trigger_depth() <= 1 then
      new.rating_avg := old.rating_avg;
      new.rating_count := old.rating_count;
    end if;
  end if;

  return new;
end;
$$;

revoke all on function public.enforce_profile_privileged_fields() from public, anon, authenticated;

drop trigger if exists enforce_profile_privileged_fields on public.profiles;
create trigger enforce_profile_privileged_fields
  before update on public.profiles
  for each row execute function public.enforce_profile_privileged_fields();

create or replace function public.enforce_user_write_rate_limit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  recent_count bigint;
begin
  if actor is null and current_setting('role', true) in ('service_role', 'postgres', 'supabase_admin') then
    return new;
  end if;

  if actor is null or (to_jsonb(new) ->> 'user_id') is distinct from actor::text then
    raise exception 'Ã‰criture non autorisÃ©e';
  end if;

  new.created_at := now();
  perform pg_advisory_xact_lock(hashtextextended(actor::text || ':' || tg_table_name, 0));

  execute format(
    'select count(*) from public.%I where user_id = $1 and created_at >= $2',
    tg_table_name
  )
  into recent_count
  using actor, now() - interval '1 minute';

  if recent_count >= 20 then
    raise exception 'Limite de 20 envois par minute atteinte';
  end if;

  return new;
end;
$$;

revoke all on function public.enforce_user_write_rate_limit() from public, anon, authenticated;

drop trigger if exists limit_price_submissions_per_minute on public.prix_marche;
create trigger limit_price_submissions_per_minute
  before insert on public.prix_marche
  for each row execute function public.enforce_user_write_rate_limit();

drop trigger if exists limit_suggestions_per_minute on public.suggestions;
create trigger limit_suggestions_per_minute
  before insert on public.suggestions
  for each row execute function public.enforce_user_write_rate_limit();

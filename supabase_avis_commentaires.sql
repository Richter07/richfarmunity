begin;

create table if not exists public.site_ratings (
  id uuid primary key default gen_random_uuid(),
  rating integer not null check (rating between 1 and 5),
  name text,
  comment text,
  created_at timestamptz not null default now()
);

create table if not exists public.formation_comments (
  id uuid primary key default gen_random_uuid(),
  formation_id text not null,
  name text,
  comment text not null check (char_length(comment) <= 500),
  created_at timestamptz not null default now()
);

create index if not exists site_ratings_created_at_idx
  on public.site_ratings (created_at desc);

create index if not exists formation_comments_formation_created_at_idx
  on public.formation_comments (formation_id, created_at desc);

alter table public.site_ratings enable row level security;
alter table public.formation_comments enable row level security;

drop policy if exists site_ratings_public_select on public.site_ratings;
drop policy if exists site_ratings_public_insert on public.site_ratings;
drop policy if exists site_ratings_admin_delete on public.site_ratings;

create policy site_ratings_public_select
  on public.site_ratings
  for select
  to anon, authenticated
  using (true);

create policy site_ratings_public_insert
  on public.site_ratings
  for insert
  to anon, authenticated
  with check (true);

create policy site_ratings_admin_delete
  on public.site_ratings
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

drop policy if exists formation_comments_public_select on public.formation_comments;
drop policy if exists formation_comments_public_insert on public.formation_comments;
drop policy if exists formation_comments_admin_delete on public.formation_comments;

create policy formation_comments_public_select
  on public.formation_comments
  for select
  to anon, authenticated
  using (true);

create policy formation_comments_public_insert
  on public.formation_comments
  for insert
  to anon, authenticated
  with check (true);

create policy formation_comments_admin_delete
  on public.formation_comments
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

revoke all privileges on table public.site_ratings from public, anon, authenticated;
revoke all privileges on table public.formation_comments from public, anon, authenticated;

grant select, insert on table public.site_ratings to anon, authenticated;
grant delete on table public.site_ratings to authenticated;

grant select, insert on table public.formation_comments to anon, authenticated;
grant delete on table public.formation_comments to authenticated;

commit;

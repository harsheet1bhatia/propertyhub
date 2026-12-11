-- PropertyHub: Status (WhatsApp-style) — run ONCE in Supabase > SQL Editor > New query > Run

create table if not exists public.company_statuses (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  kind text not null check (kind in ('text', 'photo')),
  text_content text,
  image_url text,
  bg_color text,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '24 hours')
);
create index if not exists company_statuses_company_idx on public.company_statuses (company_id, created_at);
alter table public.company_statuses enable row level security;

-- admins of that company (and super admins) can read / post / delete its statuses
drop policy if exists "statuses admin read" on public.company_statuses;
create policy "statuses admin read" on public.company_statuses for select to authenticated using (
  exists (select 1 from public.propertyhub_admins a
          where a.user_id = auth.uid() and a.is_active is not false
            and (a.role = 'super_admin' or a.company_id = company_statuses.company_id)));

drop policy if exists "statuses admin insert" on public.company_statuses;
create policy "statuses admin insert" on public.company_statuses for insert to authenticated with check (
  exists (select 1 from public.propertyhub_admins a
          where a.user_id = auth.uid() and a.is_active is not false
            and (a.role = 'super_admin' or a.company_id = company_statuses.company_id)));

drop policy if exists "statuses admin delete" on public.company_statuses;
create policy "statuses admin delete" on public.company_statuses for delete to authenticated using (
  exists (select 1 from public.propertyhub_admins a
          where a.user_id = auth.uid() and a.is_active is not false
            and (a.role = 'super_admin' or a.company_id = company_statuses.company_id)));

-- viewers (public link): only statuses younger than 24 hours, only for an active company
create or replace function public.get_public_company_statuses(p_company_slug text)
returns table (id uuid, kind text, text_content text, image_url text, bg_color text, created_at timestamptz, expires_at timestamptz)
language sql stable security definer set search_path = public
as $$
  select s.id, s.kind, s.text_content, s.image_url, s.bg_color, s.created_at, s.expires_at
  from public.company_statuses s
  join public.companies c on c.id = s.company_id
  where c.slug = p_company_slug and c.is_active is not false and s.expires_at > now()
  order by s.created_at asc;
$$;
grant execute on function public.get_public_company_statuses(text) to anon, authenticated;

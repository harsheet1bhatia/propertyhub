-- PropertyHub v15 — run ONCE in Supabase > SQL Editor > New query > Run
-- (status-setup.sql of v14 must have been run before)

-- 1) allow VIDEO statuses
alter table public.company_statuses drop constraint if exists company_statuses_kind_check;
alter table public.company_statuses add constraint company_statuses_kind_check check (kind in ('text', 'photo', 'video'));

-- helper: is the logged-in user an active admin of this company (or super admin)?
create or replace function public.is_company_admin(p_company_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.propertyhub_admins a
                 where a.user_id = auth.uid() and a.is_active is not false
                   and (a.role = 'super_admin' or a.company_id = p_company_id));
$$;
grant execute on function public.is_company_admin(uuid) to authenticated;

-- 2) who viewed a status
create table if not exists public.company_status_views (
  status_id uuid not null references public.company_statuses(id) on delete cascade,
  viewer_key text not null,
  viewer_name text,
  viewed_at timestamptz not null default now(),
  primary key (status_id, viewer_key)
);
alter table public.company_status_views enable row level security;
drop policy if exists "views admin read" on public.company_status_views;
create policy "views admin read" on public.company_status_views for select to authenticated using (
  exists (select 1 from public.company_statuses s where s.id = status_id and public.is_company_admin(s.company_id)));

create or replace function public.record_status_view(p_status_id uuid, p_viewer_key text, p_viewer_name text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_viewer_key is null or length(p_viewer_key) < 8 or length(p_viewer_key) > 80 then return; end if;
  if not exists (select 1 from public.company_statuses s join public.companies c on c.id = s.company_id
                 where s.id = p_status_id and s.expires_at > now() and c.is_active is not false) then return; end if;
  insert into public.company_status_views (status_id, viewer_key, viewer_name)
  values (p_status_id, p_viewer_key, nullif(left(trim(coalesce(p_viewer_name, '')), 60), ''))
  on conflict (status_id, viewer_key) do update
    set viewer_name = coalesce(excluded.viewer_name, public.company_status_views.viewer_name);
end $$;
grant execute on function public.record_status_view(uuid, text, text) to anon, authenticated;

-- 3) messages / replies on status (both directions)
create table if not exists public.company_status_replies (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  status_id uuid,
  status_label text,
  viewer_key text not null,
  viewer_name text,
  from_admin boolean not null default false,
  message text not null,
  created_at timestamptz not null default now()
);
create index if not exists company_status_replies_company_idx on public.company_status_replies (company_id, created_at);
create index if not exists company_status_replies_viewer_idx on public.company_status_replies (viewer_key);
alter table public.company_status_replies enable row level security;
drop policy if exists "replies admin read" on public.company_status_replies;
create policy "replies admin read" on public.company_status_replies for select to authenticated using (public.is_company_admin(company_id));
drop policy if exists "replies admin insert" on public.company_status_replies;
create policy "replies admin insert" on public.company_status_replies for insert to authenticated with check (from_admin = true and public.is_company_admin(company_id));
drop policy if exists "replies admin delete" on public.company_status_replies;
create policy "replies admin delete" on public.company_status_replies for delete to authenticated using (public.is_company_admin(company_id));

create or replace function public.send_status_reply(p_company_slug text, p_status_id uuid, p_viewer_key text, p_viewer_name text, p_message text)
returns void language plpgsql security definer set search_path = public as $$
declare v_company uuid; v_label text;
begin
  if p_viewer_key is null or length(p_viewer_key) < 8 or length(p_viewer_key) > 80 then raise exception 'invalid viewer'; end if;
  if p_message is null or length(trim(p_message)) = 0 or length(p_message) > 500 then raise exception 'invalid message'; end if;
  select c.id into v_company from public.companies c where c.slug = p_company_slug and c.is_active is not false;
  if v_company is null then raise exception 'company not found'; end if;
  if (select count(*) from public.company_status_replies where viewer_key = p_viewer_key and from_admin = false and created_at > now() - interval '1 hour') >= 30 then
    raise exception 'too many messages, try again later';
  end if;
  if p_status_id is not null then
    select case s.kind when 'text' then left(coalesce(s.text_content, 'Status'), 40) when 'video' then 'Video status' else 'Photo status' end
      into v_label from public.company_statuses s where s.id = p_status_id and s.company_id = v_company;
  end if;
  insert into public.company_status_replies (company_id, status_id, status_label, viewer_key, viewer_name, from_admin, message)
  values (v_company, case when v_label is null then null else p_status_id end, coalesce(v_label, 'Chat'), p_viewer_key,
          nullif(left(trim(coalesce(p_viewer_name, '')), 60), ''), false, trim(p_message));
end $$;
grant execute on function public.send_status_reply(text, uuid, text, text, text) to anon, authenticated;

create or replace function public.get_my_status_messages(p_company_slug text, p_viewer_key text)
returns table (id uuid, status_id uuid, status_label text, from_admin boolean, message text, created_at timestamptz)
language sql stable security definer set search_path = public as $$
  select r.id, r.status_id, r.status_label, r.from_admin, r.message, r.created_at
  from public.company_status_replies r join public.companies c on c.id = r.company_id
  where c.slug = p_company_slug and r.viewer_key = p_viewer_key
  order by r.created_at asc limit 200;
$$;
grant execute on function public.get_my_status_messages(text, text) to anon, authenticated;

-- 4) notifications (notice board, shown on the bell in the viewer app)
create table if not exists public.company_notices (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  title text not null,
  body text,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);
create index if not exists company_notices_company_idx on public.company_notices (company_id, created_at desc);
alter table public.company_notices enable row level security;
drop policy if exists "notices admin read" on public.company_notices;
create policy "notices admin read" on public.company_notices for select to authenticated using (public.is_company_admin(company_id));
drop policy if exists "notices admin insert" on public.company_notices;
create policy "notices admin insert" on public.company_notices for insert to authenticated with check (public.is_company_admin(company_id));
drop policy if exists "notices admin delete" on public.company_notices;
create policy "notices admin delete" on public.company_notices for delete to authenticated using (public.is_company_admin(company_id));

create or replace function public.get_public_company_notices(p_company_slug text)
returns table (id uuid, title text, body text, created_at timestamptz)
language sql stable security definer set search_path = public as $$
  select n.id, n.title, n.body, n.created_at
  from public.company_notices n join public.companies c on c.id = n.company_id
  where c.slug = p_company_slug and c.is_active is not false and n.created_at > now() - interval '30 days'
  order by n.created_at desc limit 50;
$$;
grant execute on function public.get_public_company_notices(text) to anon, authenticated;

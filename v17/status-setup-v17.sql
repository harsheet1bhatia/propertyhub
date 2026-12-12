-- PropertyHub v17 — run ONCE in Supabase > SQL Editor > New query > Run
-- (v14 and v15 SQL must have been run before)

-- 1) notifications: admins can EDIT
alter table public.company_notices add column if not exists edited_at timestamptz;
drop policy if exists "notices admin update" on public.company_notices;
create policy "notices admin update" on public.company_notices for update to authenticated
  using (public.is_company_admin(company_id)) with check (public.is_company_admin(company_id));

drop function if exists public.get_public_company_notices(text);
create function public.get_public_company_notices(p_company_slug text)
returns table (id uuid, title text, body text, created_at timestamptz, edited_at timestamptz)
language sql stable security definer set search_path = public as $$
  select n.id, n.title, n.body, n.created_at, n.edited_at
  from public.company_notices n join public.companies c on c.id = n.company_id
  where c.slug = p_company_slug and c.is_active is not false and n.created_at > now() - interval '30 days'
  order by n.created_at desc limit 50;
$$;
grant execute on function public.get_public_company_notices(text) to anon, authenticated;

-- 2) chat: one photo per message + read receipts (blue tick)
alter table public.company_status_replies add column if not exists image_url text;
alter table public.company_status_replies add column if not exists read_at timestamptz;
drop policy if exists "replies admin update" on public.company_status_replies;
create policy "replies admin update" on public.company_status_replies for update to authenticated
  using (public.is_company_admin(company_id)) with check (public.is_company_admin(company_id));

drop function if exists public.send_status_reply(text, uuid, text, text, text);
drop function if exists public.send_status_reply(text, uuid, text, text, text, text);
create function public.send_status_reply(p_company_slug text, p_status_id uuid, p_viewer_key text, p_viewer_name text, p_message text, p_image_url text default null)
returns void language plpgsql security definer set search_path = public as $$
declare v_company uuid; v_label text; v_msg text := coalesce(trim(p_message), '');
begin
  if p_viewer_key is null or length(p_viewer_key) < 8 or length(p_viewer_key) > 80 then raise exception 'invalid viewer'; end if;
  if length(v_msg) > 500 then raise exception 'message too long'; end if;
  if p_image_url is not null and p_image_url !~ '^https://res\.cloudinary\.com/' then raise exception 'invalid photo'; end if;
  if v_msg = '' and p_image_url is null then raise exception 'empty message'; end if;
  select c.id into v_company from public.companies c where c.slug = p_company_slug and c.is_active is not false;
  if v_company is null then raise exception 'company not found'; end if;
  if (select count(*) from public.company_status_replies where viewer_key = p_viewer_key and from_admin = false and created_at > now() - interval '1 hour') >= 30 then
    raise exception 'too many messages, try again later';
  end if;
  if p_status_id is not null then
    select case s.kind when 'text' then left(coalesce(s.text_content, 'Status'), 40) when 'video' then 'Video status' else 'Photo status' end
      into v_label from public.company_statuses s where s.id = p_status_id and s.company_id = v_company;
  end if;
  insert into public.company_status_replies (company_id, status_id, status_label, viewer_key, viewer_name, from_admin, message, image_url)
  values (v_company, case when v_label is null then null else p_status_id end, coalesce(v_label, 'Chat'), p_viewer_key,
          nullif(left(trim(coalesce(p_viewer_name, '')), 60), ''), false, v_msg, p_image_url);
end $$;
grant execute on function public.send_status_reply(text, uuid, text, text, text, text) to anon, authenticated;

drop function if exists public.get_my_status_messages(text, text);
create function public.get_my_status_messages(p_company_slug text, p_viewer_key text)
returns table (id uuid, status_id uuid, status_label text, from_admin boolean, message text, image_url text, read_at timestamptz, created_at timestamptz)
language sql stable security definer set search_path = public as $$
  select r.id, r.status_id, r.status_label, r.from_admin, r.message, r.image_url, r.read_at, r.created_at
  from public.company_status_replies r join public.companies c on c.id = r.company_id
  where c.slug = p_company_slug and r.viewer_key = p_viewer_key
  order by r.created_at asc limit 200;
$$;
grant execute on function public.get_my_status_messages(text, text) to anon, authenticated;

-- the viewer opened the chat: messages from the company become "seen"
create or replace function public.mark_my_messages_read(p_company_slug text, p_viewer_key text)
returns void language sql security definer set search_path = public as $$
  update public.company_status_replies r set read_at = now()
  from public.companies c
  where c.id = r.company_id and c.slug = p_company_slug and r.viewer_key = p_viewer_key
    and r.from_admin = true and r.read_at is null;
$$;
grant execute on function public.mark_my_messages_read(text, text) to anon, authenticated;

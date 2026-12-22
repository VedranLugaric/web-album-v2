-- Paste into Supabase > SQL Editor and run once, AFTER adding your own user under Authentication > Users.
-- Everything here is named v2, so it can live in the same project as the first version of the album.

do $$ begin
  if (select count(*) from auth.users) <> 1 then
    raise exception 'Prvo u Authentication > Users dodajte točno jednog korisnika (sebe), pa ponovno pokrenite.';
  end if;
end $$;
create table public.v2_admins (user_id uuid primary key references auth.users (id) on delete cascade);
create table public.v2_albums (
  id text primary key default encode(extensions.gen_random_bytes(12), 'hex'),
  name text not null check (char_length(name) between 1 and 80),
  subtitle text not null default '' check (char_length(subtitle) <= 80),
  date date,
  cover text,
  created_at timestamptz not null default now()
);
-- No policies on purpose: these tables are reachable only through the functions below.
alter table public.v2_admins enable row level security;
alter table public.v2_albums enable row level security;

insert into public.v2_admins select id from auth.users;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('photos-v2', 'photos-v2', true, 5242880, array['image/jpeg']);

create function public.v2_is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.v2_admins where user_id = auth.uid());
$$;

-- Guests may only add new files, only to an existing album, and only while the project's free 1 GB is not used up.
create function public.v2_can_upload(path text) returns boolean
language sql stable security definer set search_path = '' as $$
  select path ~ '^[a-f0-9]{24}/(thumb|view)/[a-f0-9]{32}_[0-9]{1,4}x[0-9]{1,4}\.jpg$'
    and exists (select 1 from public.v2_albums where id = split_part(path, '/', 1))
    and (select coalesce(sum((metadata ->> 'size')::bigint), 0) < 950000000 from storage.objects);
$$;

create policy "v2 guests add photos" on storage.objects for insert to anon, authenticated
  with check (bucket_id = 'photos-v2' and public.v2_can_upload(name));
create policy "v2 organizer reads photos" on storage.objects for select to authenticated
  using (bucket_id = 'photos-v2' and (select public.v2_is_admin()));
create policy "v2 organizer deletes photos" on storage.objects for delete to authenticated
  using (bucket_id = 'photos-v2' and (select public.v2_is_admin()));

-- "view" is uploaded last, so a photo is listed only when it is complete.
-- p_after returns only newer photos, which keeps polling from eating the monthly traffic.
create function public.v2_get_album(p_album text, p_after timestamptz default null) returns json
language sql stable security definer set search_path = '' as $$
  with photos as (
    select split_part(split_part(name, '/', 3), '.', 1) as id, created_at
    from storage.objects
    where bucket_id = 'photos-v2' and split_part(name, '/', 1) = p_album and split_part(name, '/', 2) = 'view'
  )
  select json_build_object(
    'name', a.name,
    'subtitle', a.subtitle,
    'date', a.date,
    'cover', (select id from photos where id = a.cover), -- nothing once that photo is deleted
    'count', (select count(*) from photos),
    'last', (select max(created_at) from photos),
    'photos', (select coalesce(json_agg(id order by created_at desc, id), '[]')
               from photos where p_after is null or created_at > p_after)
  )
  from public.v2_albums a where a.id = p_album;
$$;

create function public.v2_list_albums() returns json
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.v2_is_admin() then raise insufficient_privilege using message = 'Nemate pristup.'; end if;
  return (select coalesce(json_agg(json_build_object(
      'id', a.id, 'name', a.name, 'subtitle', a.subtitle, 'date', a.date,
      'cover', (select a.cover from storage.objects o
        where o.bucket_id = 'photos-v2' and o.name = a.id || '/view/' || a.cover || '.jpg'),
      'count', (select count(*) from storage.objects o where o.bucket_id = 'photos-v2'
        and split_part(o.name, '/', 1) = a.id and split_part(o.name, '/', 2) = 'view')
    ) order by a.created_at desc), '[]') from public.v2_albums a);
end $$;

-- Without p_album it makes a new album.
create function public.v2_save_album(p_album text, p_name text, p_subtitle text, p_date date) returns text
language plpgsql security definer set search_path = '' as $$
declare saved text;
begin
  if not public.v2_is_admin() then raise insufficient_privilege using message = 'Nemate pristup.'; end if;
  if p_album is null then
    insert into public.v2_albums (name, subtitle, date) values (trim(p_name), trim(p_subtitle), p_date)
    returning id into saved;
  else
    update public.v2_albums set name = trim(p_name), subtitle = trim(p_subtitle), date = p_date
    where id = p_album returning id into saved;
  end if;
  return saved;
end $$;

create function public.v2_set_cover(p_album text, p_photo text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.v2_is_admin() then raise insufficient_privilege using message = 'Nemate pristup.'; end if;
  update public.v2_albums set cover = p_photo where id = p_album;
end $$;

revoke all on public.v2_admins, public.v2_albums from anon, authenticated;
revoke execute on function public.v2_is_admin(), public.v2_can_upload(text), public.v2_get_album(text, timestamptz),
  public.v2_list_albums(), public.v2_save_album(text, text, text, date), public.v2_set_cover(text, text)
  from public, anon, authenticated;
grant execute on function public.v2_can_upload(text), public.v2_get_album(text, timestamptz) to anon, authenticated;
grant execute on function public.v2_is_admin(), public.v2_list_albums(), public.v2_save_album(text, text, text, date),
  public.v2_set_cover(text, text) to authenticated;

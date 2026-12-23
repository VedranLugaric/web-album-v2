-- Paste into Supabase > SQL Editor and run once, AFTER adding your own user under Authentication > Users.

do $$ begin
  if (select count(*) from auth.users) <> 1 then
    raise exception 'Prvo u Authentication > Users dodajte točno jednog korisnika (sebe), pa ponovno pokrenite.';
  end if;
end $$;

-- The Data API does not serve this schema. The pages can call only the public.album_* functions below.
create schema album;

create table album.admins (
  user_id uuid primary key references auth.users (id) on delete cascade,
  main boolean not null default false -- adds and removes the others; the first one, until the role is handed over
);
create unique index on album.admins (main) where main; -- never two at a time
create table album.albums (
  id text primary key default encode(extensions.gen_random_bytes(12), 'hex'),
  name text not null check (char_length(name) between 1 and 80),
  subtitle text not null default '' check (char_length(subtitle) <= 80),
  date date,
  cover text,
  open boolean not null default true, -- whether guests may add photos
  created_at timestamptz not null default now()
);
-- A guest is a device. Its secret never leaves it except to prove who is adding a photo; only the hash is kept here.
create table album.guests (
  id bigint generated always as identity primary key,
  album_id text not null references album.albums (id) on delete cascade,
  key text not null,
  name text not null check (char_length(name) between 2 and 40),
  unique (album_id, key)
);
create index on album.guests (key);
create table album.photos (
  id text primary key check (id ~ '^[a-f0-9]{32}_[0-9]{1,4}x[0-9]{1,4}$'),
  album_id text not null references album.albums (id) on delete cascade,
  guest_id bigint references album.guests (id) on delete cascade, -- null for the couple's own cover photo
  created_at timestamptz not null default now()
);
create index on album.photos (album_id);
create index on album.photos (guest_id);
-- No policies on purpose, as a second lock behind the closed schema.
alter table album.admins enable row level security;
alter table album.albums enable row level security;
alter table album.guests enable row level security;
alter table album.photos enable row level security;

insert into album.admins select id, true from auth.users;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('album-photos', 'album-photos', true, 5242880, array['image/jpeg']);

-- --- Rules ---

create function album.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from album.admins where user_id = auth.uid())
    -- A sign-in ended on another device, also by a new password, ends here at once and not when its token runs out.
    and exists (select 1 from auth.sessions where id = (auth.jwt() ->> 'session_id')::uuid)
    -- Once two-step sign-in is switched on, a password alone is not enough here either.
    and (coalesce(auth.jwt() ->> 'aal', '') = 'aal2'
      or not exists (select 1 from auth.mfa_factors where user_id = auth.uid() and status = 'verified'));
$$;

create function album.require_admin() returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if not album.is_admin() then raise insufficient_privilege using message = 'Nemate pristup.'; end if;
end $$;

create function album.require_main() returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  perform album.require_admin();
  if not (select main from album.admins where user_id = auth.uid()) then
    raise insufficient_privilege using message = 'Nemate pristup.';
  end if;
end $$;

-- For what cannot be undone: a computer left signed in is not enough, the password must have been typed just now.
create function album.require_password() returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists (select 1 from jsonb_array_elements(auth.jwt() -> 'amr') as a
      where a ->> 'method' = 'password' and (a ->> 'timestamp')::bigint > extract(epoch from now()) - 300) then
    raise exception 'Upišite ponovno svoju lozinku.';
  end if;
end $$;

create function album.key(secret text) returns text
language sql immutable set search_path = '' as $$ select encode(sha256(convert_to(secret, 'utf8')), 'hex') $$;

-- A file is accepted only for a photo that album_add_photo has just registered, and only while
-- the project's free 1 GB is not used up. Nobody can replace a file that is already there.
create function album.can_upload(path text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
      select 1 from album.photos p join album.albums a on a.id = p.album_id
      where p.id = split_part(split_part(path, '/', 3), '.', 1)
        and path in (p.album_id || '/thumb/' || p.id || '.jpg', p.album_id || '/view/' || p.id || '.jpg')
        and p.created_at > now() - interval '1 day'
        and (a.open or p.guest_id is null))
    and (select coalesce(sum((metadata ->> 'size')::bigint), 0) < 950000000 from storage.objects);
$$;

create policy "album guests add registered photos" on storage.objects for insert to anon, authenticated
  with check (bucket_id = 'album-photos' and album.can_upload(name));
create policy "album organizer reads photos" on storage.objects for select to authenticated
  using (bucket_id = 'album-photos' and (select album.is_admin()));
create policy "album organizer deletes photos" on storage.objects for delete to authenticated
  using (bucket_id = 'album-photos' and (select album.is_admin()));

-- --- Guests: anyone with the album link ---

-- Adds this device to the album. A new name replaces the old one on every photo it has ever added.
create function public.album_join(p_album text, p_secret text, p_name text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  device text := album.key(p_secret);
  clean text := trim(regexp_replace(
    p_name, '[\s\u0001-\u001f\u007f-\u00a0\u00ad\u200b\u200c\u200e\u200f\u2028-\u202e\u2060-\u206f\ufeff]+', ' ', 'g'));
begin
  if p_secret !~ '^[a-f0-9]{64}$' then raise exception 'Neispravan zahtjev.'; end if;
  update album.guests set name = clean where key = device and name <> clean;
  if exists (select 1 from album.guests where album_id = p_album and key = device) then return; end if;
  if not exists (select 1 from album.albums where id = p_album) then raise exception 'Album ne postoji.'; end if;
  if not (select open from album.albums where id = p_album) then return; end if;
  if (select count(*) from album.guests where album_id = p_album) >= 2000 then raise exception 'Album je pun.'; end if;
  insert into album.guests (album_id, key, name) values (p_album, device, clean) on conflict do nothing;
end $$;

-- Registers a photo before its files are sent, so it is known who is adding it.
create function public.album_add_photo(p_album text, p_photo text, p_secret text) returns void
language plpgsql security definer set search_path = '' as $$
declare guest bigint;
begin
  if p_secret is null then
    perform album.require_admin();
  else
    select id into guest from album.guests where album_id = p_album and key = album.key(p_secret);
    if not (select open from album.albums where id = p_album) then
      raise exception 'Dodavanje slika u ovaj album je završeno.';
    end if;
    if guest is null then raise exception 'Upišite ime pa pokušajte ponovno.'; end if;
    if (select count(*) from album.photos where guest_id = guest) >= 1000 then
      raise exception 'Dodali ste najveći mogući broj slika.';
    end if;
    if (select count(*) from album.photos where album_id = p_album) >= 10000 then raise exception 'Album je pun.'; end if;
  end if;
  insert into album.photos (id, album_id, guest_id) values (p_photo, p_album, guest) on conflict do nothing;
end $$;

-- "view" is uploaded last, so a photo is listed only when it is complete.
-- p_after returns only newer photos, which keeps polling from eating the monthly traffic.
create function public.album_get(p_album text, p_after timestamptz default null) returns json
language sql stable security definer set search_path = '' as $$
  with photos as (
    select p.id, p.guest_id, o.created_at
    from album.photos p
    join storage.objects o on o.bucket_id = 'album-photos' and o.name = p.album_id || '/view/' || p.id || '.jpg'
    where p.album_id = p_album
  ), added as (select * from photos where guest_id is not null)
  select json_build_object(
    'name', a.name,
    'subtitle', a.subtitle,
    'date', a.date,
    'open', a.open,
    'cover', (select id from photos where id = a.cover), -- nothing once that photo is deleted
    'count', (select count(*) from added),
    'last', (select max(created_at) from added),
    'photos', (select coalesce(json_agg(json_build_object('id', id, 'guest', guest_id) order by created_at desc, id), '[]')
               from added where p_after is null or created_at > p_after),
    'guests', (select coalesce(json_object_agg(id, name), '{}') from album.guests
               where id in (select guest_id from added))
  )
  from album.albums a where a.id = p_album;
$$;

-- --- Organizer ---

create function public.album_list() returns json
language plpgsql stable security definer set search_path = '' as $$
begin
  perform album.require_admin();
  return json_build_object(
    'main', (select main from album.admins where user_id = auth.uid()),
    'used', (select coalesce(sum((metadata ->> 'size')::bigint), 0) from storage.objects),
    'limit', 950000000,
    'albums', (select coalesce(json_agg(json_build_object(
        'id', a.id, 'name', a.name, 'subtitle', a.subtitle, 'date', a.date, 'open', a.open,
        'cover', (select a.cover from storage.objects o
          where o.bucket_id = 'album-photos' and o.name = a.id || '/view/' || a.cover || '.jpg'),
        'count', (select count(*) from album.photos p
          join storage.objects o on o.bucket_id = 'album-photos' and o.name = p.album_id || '/view/' || p.id || '.jpg'
          where p.album_id = a.id and p.guest_id is not null)
      ) order by a.created_at desc), '[]') from album.albums a));
end $$;

-- Without p_album it makes a new album.
create function public.album_save(p_album text, p_name text, p_subtitle text, p_date date, p_open boolean) returns text
language plpgsql security definer set search_path = '' as $$
declare saved text;
begin
  perform album.require_admin();
  if p_album is null then
    insert into album.albums (name, subtitle, date, open) values (trim(p_name), trim(p_subtitle), p_date, p_open)
    returning id into saved;
  else
    update album.albums set name = trim(p_name), subtitle = trim(p_subtitle), date = p_date, open = p_open
    where id = p_album returning id into saved;
  end if;
  return saved;
end $$;

create function public.album_set_cover(p_album text, p_photo text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform album.require_admin();
  update album.albums set cover = p_photo where id = p_album;
end $$;

-- The two delete functions only forget the photos; the page then removes the files that album_sweep lists.
create function public.album_delete_photos(p_album text, p_photos text[]) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform album.require_admin();
  delete from album.photos where album_id = p_album and id = any (p_photos);
end $$;

create function public.album_delete(p_album text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform album.require_admin();
  delete from album.albums where id = p_album;
end $$;

-- Files that belong to no photo: deleted ones, uploads that never finished and replaced cover photos.
create function public.album_sweep() returns json
language plpgsql security definer set search_path = '' as $$
begin
  perform album.require_admin();
  delete from album.photos p where created_at < now() - interval '1 day' and (
    not exists (select 1 from storage.objects
      where bucket_id = 'album-photos' and name = p.album_id || '/view/' || p.id || '.jpg')
    or guest_id is null and not exists (select 1 from album.albums where id = p.album_id and cover = p.id));
  return (select coalesce(json_agg(name), '[]') from (
    select o.name from storage.objects o where o.bucket_id = 'album-photos' and not exists (
      select 1 from album.photos p where p.id = split_part(split_part(o.name, '/', 3), '.', 1)
        and p.album_id = split_part(o.name, '/', 1))
    limit 1000) as files);
end $$;

-- --- The other organizers ---

create function public.album_admins() returns json
language plpgsql stable security definer set search_path = '' as $$
begin
  perform album.require_main();
  return (select json_agg(json_build_object('email', u.email, 'main', a.main) order by a.main desc, u.email)
    from album.admins a join auth.users u on u.id = a.user_id);
end $$;

-- Makes the same account as Authentication > Users > Add user; the page has no key that would let it ask for one.
create function public.album_add_admin(p_email text, p_password text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  person uuid := gen_random_uuid();
  address text := lower(trim(p_email));
begin
  perform album.require_main();
  perform album.require_password();
  if coalesce(address, '') !~ '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$' or char_length(address) > 254 then
    raise exception 'E-mail nije ispravan.';
  end if;
  if coalesce(char_length(p_password), 0) < 12 or octet_length(p_password) > 72 then
    raise exception 'Lozinka mora imati od 12 do 72 znaka.';
  end if;
  if exists (select 1 from auth.users where lower(email) = address) then raise exception 'Taj e-mail već ima pristup.'; end if;
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at,
    raw_app_meta_data, raw_user_meta_data, confirmation_token, recovery_token, email_change, email_change_token_new)
  values ('00000000-0000-0000-0000-000000000000', person, 'authenticated', 'authenticated', address,
    extensions.crypt(p_password, extensions.gen_salt('bf', 10)), now(), now(), now(),
    '{"provider": "email", "providers": ["email"]}', '{}', '', '', '', '');
  insert into auth.identities (user_id, provider_id, provider, identity_data, last_sign_in_at, created_at, updated_at)
  values (person, person, 'email', jsonb_build_object('sub', person, 'email', address, 'email_verified', false, 'phone_verified', false),
    now(), now(), now());
  insert into album.admins values (person);
end $$;

create function public.album_remove_admin(p_email text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform album.require_main();
  delete from auth.users u using album.admins a where a.user_id = u.id and not a.main and u.email = p_email;
end $$;

-- The main organizer becomes one of the others. The new one must have signed in before, so that the role never goes to
-- an account nobody can open.
create function public.album_hand_over(p_email text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform album.require_main();
  perform album.require_password();
  update album.admins set main = false where main;
  update album.admins a set main = true from auth.users u
    where u.id = a.user_id and u.email = p_email and u.last_sign_in_at is not null;
  if not found then raise exception 'Ulogu možete predati tek kad se taj administrator prvi put prijavi.'; end if;
end $$;

-- --- Who may call what ---

revoke all on all tables in schema album from public, anon, authenticated;
revoke execute on all functions in schema album from public, anon, authenticated;
grant usage on schema album to anon, authenticated; -- the storage policies above call two of its functions
grant execute on function album.can_upload(text) to anon, authenticated;
grant execute on function album.is_admin() to authenticated;

revoke execute on function public.album_join(text, text, text), public.album_add_photo(text, text, text),
  public.album_get(text, timestamptz), public.album_list(), public.album_save(text, text, text, date, boolean),
  public.album_set_cover(text, text), public.album_delete_photos(text, text[]), public.album_delete(text),
  public.album_sweep(), public.album_admins(), public.album_add_admin(text, text), public.album_remove_admin(text),
  public.album_hand_over(text)
  from public, anon, authenticated;
grant execute on function public.album_join(text, text, text), public.album_add_photo(text, text, text),
  public.album_get(text, timestamptz) to anon, authenticated;
grant execute on function public.album_list(), public.album_save(text, text, text, date, boolean),
  public.album_set_cover(text, text), public.album_delete_photos(text, text[]), public.album_delete(text),
  public.album_sweep(), public.album_admins(), public.album_add_admin(text, text), public.album_remove_admin(text),
  public.album_hand_over(text)
  to authenticated;

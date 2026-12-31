-- Tables, limits and indexes. Privacy rules are in the next migration.

-- Nothing created from here on, now or in a later migration, is open to anybody until it is granted by name.
alter default privileges revoke execute on functions from public;
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;
alter default privileges in schema public revoke all on functions from anon, authenticated;

create schema if not exists extensions;
create extension if not exists pg_trgm with schema extensions;

-- Internal helpers. This schema must never be added to the exposed schemas of the API.
create schema private;
revoke all on schema private from public;

-- Lower case without accents, for search.
create function private.fold(value text) returns text
language sql immutable parallel safe set search_path = ''
as $$ select lower(regexp_replace(normalize(value, NFD), '[\u0300-\u036f]', '', 'g')) $$;

-- Same reading as identity() in app/src/model.ts: no case, accents, punctuation or spaces.
create function private.identity_part(value text) returns text
language sql immutable parallel safe set search_path = ''
as $$
  select coalesce(regexp_replace(private.fold(value),
    '[\s\u00a0\u2000-\u200a\ufeff!"#%&''()*,\-./:;?@\[\\\]_{}\u00a1\u00a7\u00ab\u00b6\u00b7\u00bb\u00bf\u2010-\u2027\u2030-\u205e]',
    '', 'g'), '')
$$;

-- What the drawn bottle copies from the real one: small, known values and the id of a flattened label image.
create function private.is_fraction(value jsonb) returns boolean
language sql immutable parallel safe set search_path = ''
as $$ select case when jsonb_typeof(value) = 'number' then (value #>> '{}')::numeric between 0 and 1 else false end $$;

-- One to 4 closed outlines, each of 3 to 96 points.
create function private.is_outline(value jsonb) returns boolean
language plpgsql immutable parallel safe set search_path = ''
as $$
declare
  line jsonb;
  point jsonb;
begin
  if jsonb_typeof(value) <> 'array' then return false; end if;
  if jsonb_array_length(value) not between 1 and 4 then return false; end if;
  for line in select * from jsonb_array_elements(value) loop
    if jsonb_typeof(line) <> 'array' then return false; end if;
    if jsonb_array_length(line) not between 3 and 96 then return false; end if;
    for point in select * from jsonb_array_elements(line) loop
      if jsonb_typeof(point) <> 'array' then return false; end if;
      if jsonb_array_length(point) <> 2 or not (private.is_fraction(point -> 0) and private.is_fraction(point -> 1)) then return false; end if;
    end loop;
  end loop;
  return true;
end
$$;

create function private.is_label(value jsonb) returns boolean
language plpgsql immutable parallel safe set search_path = ''
as $$
begin
  if jsonb_typeof(value) <> 'object' or value - array['id', 'bottom', 'top', 'width', 'outline'] <> '{}' then return false; end if;
  if coalesce(value ->> 'id', '') !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' or not coalesce(
    private.is_fraction(value -> 'bottom') and private.is_fraction(value -> 'top') and private.is_fraction(value -> 'width'), false
  ) then return false; end if;
  if (value ->> 'bottom')::numeric >= (value ->> 'top')::numeric then return false; end if;
  return not value ? 'outline' or private.is_outline(value -> 'outline');
end
$$;

create function private.is_appearance(value jsonb) returns boolean
language plpgsql immutable parallel safe set search_path = ''
as $$
declare
  point jsonb;
begin
  if jsonb_typeof(value) <> 'object' or value - array['label', 'backLabel', 'profile', 'glass', 'capsule', 'capsuleFrom'] <> '{}'
    or octet_length(value::text) > 17408 then return false; end if;
  if value ? 'label' and not private.is_label(value -> 'label') then return false; end if;
  if value ? 'backLabel' and not private.is_label(value -> 'backLabel') then return false; end if;
  if value ? 'profile' then
    if jsonb_typeof(value -> 'profile') <> 'array' then return false; end if;
    if jsonb_array_length(value -> 'profile') not between 2 and 64 then return false; end if;
    for point in select * from jsonb_array_elements(value -> 'profile') loop
      if jsonb_typeof(point) <> 'array' then return false; end if;
      if jsonb_array_length(point) <> 2 or not (private.is_fraction(point -> 0) and private.is_fraction(point -> 1)) then return false; end if;
    end loop;
  end if;
  return (not value ? 'glass' or coalesce(value ->> 'glass', '') ~ '^#[0-9a-f]{6}$')
    and (not value ? 'capsule' or coalesce(value ->> 'capsule', '') ~ '^#[0-9a-f]{6}$')
    and (not value ? 'capsuleFrom' or private.is_fraction(value -> 'capsuleFrom'));
end
$$;

create table public.profiles (
  id uuid primary key references auth.users on delete cascade,
  handle text not null unique check (handle ~ '^[a-z0-9_.]{3,30}$'),
  name text not null check (char_length(name) between 1 and 60),
  bio text not null default '' check (char_length(bio) <= 300),
  avatar_id uuid,
  is_private boolean not null default true,
  created_at timestamptz not null default now(),
  search text not null generated always as (private.fold(handle || ' ' || name)) stored
);
create index profiles_search on public.profiles using gin (search extensions.gin_trgm_ops);

-- Everything in this table is visible to whoever may see the profile. Private details live in photos.
-- Ids come from devices, so they are only unique per owner: nobody can collide with, or probe for, another person's rows.
create table public.bottles (
  owner_id uuid not null default auth.uid() references public.profiles on delete cascade,
  id uuid not null default gen_random_uuid(),
  name text not null check (btrim(name) <> '' and char_length(name) <= 100),
  producer text check (char_length(producer) <= 100),
  edition text check (char_length(edition) <= 80),
  vintage text check (char_length(vintage) <= 20),
  volume integer check (volume > 0),
  abv numeric check (abv between 0 and 100),
  category text check (category in ('red', 'white', 'sparkling', 'whisky', 'rum', 'gin', 'tequila', 'vodka', 'brandy', 'beer', 'other')),
  origin text check (char_length(origin) <= 100),
  shape text check (shape in ('bordeaux', 'burgundy', 'sparkling', 'round', 'square')),
  added_on date not null default current_date check (added_on between '1000-01-01' and '9999-12-31'),
  appearance jsonb check (private.is_appearance(appearance)),
  revision integer not null default 1,
  -- Sent by the device with each save, so that it recognises its own when the answer is lost.
  change uuid,
  identity text not null generated always as (
    private.identity_part(name) || '|' || private.identity_part(producer) || '|' || private.identity_part(edition) || '|' ||
    private.identity_part(vintage) || '|' || coalesce(volume::text, '') || '|' || coalesce(category, '') || '|' ||
    coalesce(trim_scale(abv)::text, '')
  ) stored,
  search text not null generated always as (private.fold(
    name || ' ' || coalesce(producer, '') || ' ' || coalesce(edition, '') || ' ' || coalesce(vintage, '') || ' ' || coalesce(origin, '')
  )) stored,
  primary key (owner_id, id),
  unique (owner_id, identity)
);
create index bottles_recent on public.bottles (owner_id, added_on desc, id desc);
create index bottles_label on public.bottles (owner_id, (appearance #>> '{label,id}'));
create index bottles_back_label on public.bottles (owner_id, (appearance #>> '{backLabel,id}'));
create index bottles_search on public.bottles using gin (search extensions.gin_trgm_ops);

-- Which photos each bottle or memory has, apart from its text. A removed one stays noted, so that it never comes back, and so
-- does any that has been an original of a bottle: never shared, not even inside a memory. `item_id` may not exist (yet).
create table public.photos (
  owner_id uuid not null default auth.uid() references public.profiles on delete cascade,
  item_id uuid not null,
  id uuid not null,
  kind text not null check (kind in ('whole', 'front', 'back', 'memory')),
  position integer not null default 0,
  removed boolean not null default false,
  added_at timestamptz not null default clock_timestamp(),
  primary key (owner_id, item_id, id)
);
create index photos_originals on public.photos (owner_id, id) where kind <> 'memory';

create table public.favorites (
  owner_id uuid not null default auth.uid(),
  bottle_id uuid not null,
  position integer not null,
  primary key (owner_id, bottle_id),
  unique (owner_id, position),
  foreign key (owner_id, bottle_id) references public.bottles on delete cascade
);

-- The private diary. Sharing a memory means setting audience and precision; a trigger keeps its post in step.
create table public.memories (
  owner_id uuid not null default auth.uid(),
  id uuid not null,
  bottle_id uuid not null,
  title text not null default '' check (char_length(title) <= 120),
  comment text not null default '' check (char_length(comment) <= 2000),
  date date not null check (date between '1000-01-01' and '9999-12-31'),
  region text not null default '' check (char_length(region) <= 100),
  exact text not null default '' check (char_length(exact) <= 160),
  -- The point chosen on the map, as private as `exact`.
  lat double precision check (lat between -90 and 90),
  lon double precision check (lon between -180 and 180),
  rating integer check (rating between 1 and 5),
  audience text check (audience in ('followers', 'public')),
  precision text check (precision in ('none', 'region', 'exact')),
  revision integer not null default 1,
  change uuid,
  -- The revision that last changed who can see it or how precisely; 0 if it has never been shared.
  shared_revision integer not null default 0,
  check ((audience is null) = (precision is null)),
  check ((lat is null) = (lon is null)),
  primary key (owner_id, id),
  foreign key (owner_id, bottle_id) references public.bottles on delete cascade
);
create index memories_bottle on public.memories (owner_id, bottle_id);

-- Deleted bottles and memories, by id alone, so that a late request cannot bring one back.
create table private.removed (
  owner_id uuid not null references public.profiles on delete cascade,
  id uuid not null,
  primary key (owner_id, id)
);

-- What other people may read: a copy already reduced to the precision the author chose. Only the trigger writes here.
create table public.posts (
  id uuid primary key default gen_random_uuid(),
  author_id uuid not null references public.profiles on delete cascade,
  memory_id uuid not null,
  bottle_id uuid not null,
  audience text not null,
  title text not null,
  comment text not null,
  location text,
  -- The same in parts. `exact`, `lat` and `lon` only with the precision 'exact'.
  region text,
  exact text,
  lat double precision,
  lon double precision,
  date date not null check (date between '1000-01-01' and '9999-12-31'),
  rating integer,
  photo_ids uuid[] not null,
  published_at timestamptz not null default now(),
  unique (author_id, memory_id),
  foreign key (author_id, memory_id) references public.memories on delete cascade,
  foreign key (author_id, bottle_id) references public.bottles on delete cascade
);
create index posts_recent on public.posts (author_id, published_at desc, id desc);
create index posts_bottle on public.posts (author_id, bottle_id);

create table public.follows (
  follower_id uuid not null references public.profiles on delete cascade,
  followee_id uuid not null references public.profiles on delete cascade,
  accepted boolean not null default false,
  created_at timestamptz not null default now(),
  primary key (follower_id, followee_id),
  check (follower_id <> followee_id)
);
create index follows_followee on public.follows (followee_id, accepted, created_at desc);
create index follows_follower on public.follows (follower_id, accepted, created_at desc);

create table public.likes (
  user_id uuid not null default auth.uid() references public.profiles on delete cascade,
  post_id uuid not null references public.posts on delete cascade,
  primary key (post_id, user_id)
);
create index likes_user on public.likes (user_id);

create table public.saves (
  user_id uuid not null default auth.uid() references public.profiles on delete cascade,
  post_id uuid not null references public.posts on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, post_id)
);
create index saves_recent on public.saves (user_id, created_at desc, post_id desc);
create index saves_post on public.saves (post_id);

create table public.comments (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.posts on delete cascade,
  author_id uuid not null default auth.uid() references public.profiles on delete cascade,
  body text not null check (btrim(body) <> '' and char_length(body) <= 1000),
  created_at timestamptz not null default now()
);
create index comments_recent on public.comments (post_id, created_at, id);
create index comments_author on public.comments (author_id, created_at);

create table public.blocks (
  blocker_id uuid not null default auth.uid() references public.profiles on delete cascade,
  blocked_id uuid not null references public.profiles on delete cascade,
  created_at timestamptz not null default now(),
  -- As the blocker knew them. Null if by then they had already blocked the blocker, who could not see them.
  handle text,
  name text,
  primary key (blocker_id, blocked_id),
  check (blocker_id <> blocked_id)
);
create index blocks_blocked on public.blocks (blocked_id);

create table public.reports (
  id uuid primary key default gen_random_uuid(),
  reporter_id uuid not null default auth.uid() references public.profiles on delete cascade,
  person_id uuid references public.profiles on delete cascade,
  post_id uuid references public.posts on delete cascade,
  comment_id uuid references public.comments on delete cascade,
  reason text not null check (char_length(reason) between 1 and 1000),
  created_at timestamptz not null default now(),
  check (num_nonnulls(person_id, post_id, comment_id) = 1)
);
-- One report of each thing per person.
create unique index reports_person on public.reports (person_id, reporter_id) where person_id is not null;
create unique index reports_post on public.reports (post_id, reporter_id) where post_id is not null;
create unique index reports_comment on public.reports (comment_id, reporter_id) where comment_id is not null;
create index reports_recent on public.reports (reporter_id, created_at);

-- Files live at <owner id>/<file id>. Both limits are well above what the app uploads.
-- Labels are apart from photos, so a label address can never lead to an original.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('photos', 'photos', false, 1048576, array['image/jpeg']), ('labels', 'labels', false, 262144, array['image/jpeg'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

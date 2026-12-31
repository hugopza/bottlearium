-- What has happened around a person: likes and comments on their posts, new followers and requests of theirs that were accepted.
-- There is no table of notifications: it is read from what is there now, so whatever is undone, withdrawn, deleted or blocked
-- leaves it at once.

alter table public.likes add column if not exists created_at timestamptz not null default now();
create index likes_recent on public.likes (post_id, created_at desc, user_id);

-- Only when the person followed said yes: a public profile accepts by itself, and that is no news.
alter table public.follows add column accepted_at timestamptz;
create index follows_accepted on public.follows (follower_id, accepted_at desc) where accepted and accepted_at is not null;

create function private.note_acceptance() returns trigger
language plpgsql set search_path = ''
as $$
begin
  if auth.uid() = new.followee_id then new.accepted_at := now(); end if;
  return new;
end
$$;
create trigger note_acceptance before update on public.follows
for each row when (new.accepted and not old.accepted) execute function private.note_acceptance();

-- Up to when each person has seen their activity. Nobody else can learn it: there are no rights, and only the calls below use it.
create table private.activity_seen (
  person_id uuid primary key references public.profiles on delete cascade,
  seen_at timestamptz not null
);
alter table private.activity_seen enable row level security;
revoke all on private.activity_seen from public, anon, authenticated;

-- A block already deletes what each left with the other. This is a second barrier, read once per call.
create function private.my_blocks() returns uuid[]
language sql stable security definer set search_path = ''
as $$
  select array(select blocked_id from public.blocks where blocker_id = auth.uid()
    union select blocker_id from public.blocks where blocked_id = auth.uid())
$$;

-- Newest first, the likes of each post together at the time of the latest. Elevated, as only this may say who liked a post, and
-- only to its author. From each post it takes one like and at most a page of comments, by index.
create function private.my_activity(after text) returns setof jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  self uuid := auth.uid();
  hidden uuid[] := private.my_blocks();
  -- The cursor. Without one, everything is before the end of time.
  until timestamptz := coalesce(split_part(after, '|', 1)::timestamptz, 'infinity');
  last_kind text := split_part(after, '|', 2);
  last_id uuid := split_part(after, '|', 3)::uuid;
begin
  return query
  with found as (
    (select 'like' as kind, p.id, l.created_at as at, l.user_id as person, p.id as post
      from public.posts p cross join lateral (
        select created_at, user_id from public.likes
        where post_id = p.id and user_id <> self and user_id <> all (hidden)
        order by created_at desc, user_id limit 1) l
      where p.author_id = self and (l.created_at, 'like', p.id) < (until, last_kind, last_id)
      order by at desc, p.id desc limit 21)
    union all
    (select 'comment', c.id, c.created_at, c.author_id, p.id
      from public.posts p cross join lateral (
        select k.id, k.created_at, k.author_id from public.comments k
        where k.post_id = p.id and k.author_id <> self and k.author_id <> all (hidden)
          and k.created_at <= until and (k.created_at, 'comment', k.id) < (until, last_kind, last_id)
        order by k.created_at desc, k.id desc limit 21) c
      where p.author_id = self
      order by c.created_at desc, c.id desc limit 21)
    union all
    (select 'follow', f.follower_id, f.created_at, f.follower_id, null
      from public.follows f
      where f.followee_id = self and f.accepted and f.follower_id <> all (hidden)
        and f.created_at <= until and (f.created_at, 'follow', f.follower_id) < (until, last_kind, last_id)
      order by f.created_at desc, f.follower_id desc limit 21)
    union all
    (select 'accepted', f.followee_id, f.accepted_at, f.followee_id, null
      from public.follows f
      where f.follower_id = self and f.accepted and f.accepted_at is not null and f.followee_id <> all (hidden)
        and f.accepted_at <= until and (f.accepted_at, 'accepted', f.followee_id) < (until, last_kind, last_id)
      order by f.accepted_at desc, f.followee_id desc limit 21)
  ), page as (select * from found order by at desc, kind desc, id desc limit 21)
  select jsonb_build_object('id', g.kind || '-' || g.id, 'kind', g.kind, 'at', g.at, 'cursor', g.at::text || '|' || g.kind || '|' || g.id,
    'person', private.person_ref(g.person) || jsonb_build_object('isPrivate', who.is_private, 'relation', coalesce(
      (select case when accepted then 'following' else 'requested' end from public.follows
        where follower_id = self and followee_id = g.person), 'none')),
    'others', case when g.kind = 'like' then (select count(*) - 1 from public.likes
      where post_id = g.post and user_id <> self and user_id <> all (hidden)) end,
    'text', (select case when char_length(body) > 140 then rtrim(left(body, 140)) || '…' else body end
      from public.comments where g.kind = 'comment' and id = g.id),
    -- The bottle only stands in for a missing photo.
    'post', (select jsonb_build_object('id', p.id, 'title', coalesce(nullif(p.title, ''), b.name), 'photoId', p.photo_ids[1],
        'bottle', case when p.photo_ids[1] is null then private.bottle_json(b) end)
      from public.posts p join public.bottles b on b.owner_id = p.author_id and b.id = p.bottle_id where p.id = g.post))
  from page g join public.profiles who on who.id = g.person
  order by g.at desc, g.kind desc, g.id desc;
end
$$;

-- Only two numbers, as every opening of the app asks for them. Neither goes beyond 100.
create function private.my_news() returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  self uuid := auth.uid();
  hidden uuid[] := private.my_blocks();
  seen timestamptz := coalesce((select seen_at from private.activity_seen where person_id = self), '-infinity');
begin
  return jsonb_build_object(
    'requests', (select count(*) from (select from public.follows where followee_id = self and not accepted limit 100) r),
    'activity', (select count(*) from (
      select from public.posts p where p.author_id = self and exists (
        select from public.likes where post_id = p.id and created_at > seen and user_id <> self and user_id <> all (hidden))
      union all
      select from public.posts p cross join lateral (
        select from public.comments where post_id = p.id and created_at > seen and author_id <> self and author_id <> all (hidden) limit 100) c
      where p.author_id = self
      union all
      select from public.follows where followee_id = self and accepted and created_at > seen and follower_id <> all (hidden)
      union all
      select from public.follows where follower_id = self and accepted and accepted_at is not null and accepted_at > seen and followee_id <> all (hidden)
      limit 100) n));
end
$$;

-- `until`: the time of the newest thing shown, so that what arrives meanwhile is still new. It never goes back nor into the future.
create function private.see_activity(until timestamptz) returns void
language sql security definer set search_path = ''
as $$
  insert into private.activity_seen as s (person_id, seen_at)
  select id, least(until, now()) from public.profiles where id = auth.uid() and until is not null
  on conflict (person_id) do update set seen_at = excluded.seen_at where s.seen_at < excluded.seen_at
$$;

create function public.get_activity(me uuid, after text default null) returns setof jsonb
language sql stable set search_path = '' as $$ select private.expect(me); select private.my_activity(after) $$;
create function public.get_news(me uuid) returns jsonb
language sql stable set search_path = '' as $$ select private.expect(me); select private.my_news() $$;
create function public.see_activity(me uuid, until timestamptz) returns void
language sql set search_path = '' as $$ select private.expect(me); select private.see_activity(until) $$;

revoke all on function private.note_acceptance(), private.my_blocks(), private.my_activity(text), private.my_news(), private.see_activity(timestamptz),
  public.get_activity(uuid, text), public.get_news(uuid), public.see_activity(uuid, timestamptz) from public, anon, authenticated;
grant execute on function private.my_activity(text), private.my_news(), private.see_activity(timestamptz),
  public.get_activity(uuid, text), public.get_news(uuid), public.see_activity(uuid, timestamptz) to authenticated;

-- The calls made by app/src/social/supabase.ts. Functions in public run as the caller, under the rules above.
-- Lists return one row more than a page (20), each with the cursor to continue after it.

-- Every call says who the caller believes to be, as `me`: another tab may have changed the person since the screen or the
-- device was read. There is no exception, so that none can be forgotten.
create function private.expect(me uuid) returns void
language plpgsql stable set search_path = ''
as $$ begin if me is distinct from auth.uid() then raise exception 'other_person'; end if; end $$;

create function private.bottle_json(b public.bottles) returns jsonb
language sql stable set search_path = ''
as $$
  select jsonb_build_object('id', b.id, 'name', b.name, 'producer', b.producer, 'edition', b.edition, 'vintage', b.vintage,
    'volume', b.volume, 'abv', b.abv, 'category', b.category, 'origin', b.origin, 'shape', b.shape, 'addedOn', b.added_on,
    'appearance', b.appearance)
$$;

create function private.like_pattern(query text) returns text
language sql immutable set search_path = ''
as $$ select '%' || regexp_replace(private.fold(btrim(query)), '([\\%_])', '\\\1', 'g') || '%' $$;

-- Name, handle and avatar are always public between people who have not blocked each other.
create function private.person_ref(person uuid) returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object('id', id, 'handle', handle, 'name', name, 'avatarId', avatar_id)
  from public.profiles where id = person and auth.uid() is not null and not private.blocked_with(id)
$$;

create function private.person_card(person uuid) returns jsonb
language sql stable security definer set search_path = ''
as $$
  select private.person_ref(p.id) || jsonb_build_object(
    'isPrivate', p.is_private,
    'relation', case when p.id = auth.uid() then 'self' else coalesce(
      (select case when accepted then 'following' else 'requested' end from public.follows
        where follower_id = auth.uid() and followee_id = p.id), 'none') end,
    'visible', access.visible,
    'bio', case when access.visible then p.bio else '' end,
    'bottles', (select count(*) from public.bottles where owner_id = p.id),
    'followers', (select count(*) from public.follows where followee_id = p.id and accepted),
    'following', (select count(*) from public.follows where follower_id = p.id and accepted),
    'preview', case when access.visible then coalesce((
      select jsonb_agg(private.bottle_json(b) order by f.position nulls last, b.added_on desc, b.id desc)
      from public.bottles b left join public.favorites f on f.owner_id = b.owner_id and f.bottle_id = b.id
      where b.owner_id = p.id and b.id in (
        select b2.id from public.bottles b2 left join public.favorites f2 on f2.owner_id = b2.owner_id and f2.bottle_id = b2.id
        where b2.owner_id = p.id order by f2.position nulls last, b2.added_on desc, b2.id desc limit 3)
    ), '[]') else '[]' end)
  from public.profiles p, lateral (select private.can_view_profile(p.id) as visible) access
  where p.id = person
$$;

create function private.like_count(post uuid) returns bigint
language sql stable security definer set search_path = ''
as $$
  select case when exists (select from public.posts where id = post and private.can_view_post(author_id, audience)) then
    (select count(*) from public.likes where post_id = post) else 0 end
$$;

create function private.comment_count(post uuid) returns bigint
language sql stable security definer set search_path = ''
as $$
  select case when exists (select from public.posts where id = post and private.can_view_post(author_id, audience)) then
    (select count(*) from public.comments where post_id = post and author_id not in (select private.separated_people())) else 0 end
$$;

create function private.post_json(post uuid) returns jsonb
language sql stable set search_path = ''
as $$
  select jsonb_build_object('id', p.id, 'author', private.person_ref(p.author_id), 'bottle', private.bottle_json(b),
    'title', p.title, 'comment', p.comment, 'location', p.location,
    'region', p.region, 'exact', p.exact, 'lat', p.lat, 'lon', p.lon, 'date', p.date, 'rating', p.rating,
    'photoIds', p.photo_ids, 'publishedAt', p.published_at,
    'likes', private.like_count(p.id),
    'liked', exists (select from public.likes where post_id = p.id and user_id = auth.uid()),
    'saved', exists (select from public.saves where post_id = p.id and user_id = auth.uid()),
    'comments', private.comment_count(p.id))
  from public.posts p join public.bottles b on b.owner_id = p.author_id and b.id = p.bottle_id
  where p.id = post
$$;

-- Profile

-- Null until the person has chosen a handle.
create function public.my_profile(me uuid) returns jsonb
language sql stable set search_path = '' as $$ select private.expect(me); select private.person_card(auth.uid()) $$;

-- Handles are unique among everybody, so this has to look beyond what the caller may see.
create function private.handle_free(handle text) returns boolean
language sql stable security definer set search_path = ''
as $$ select auth.uid() is not null and not exists (select from public.profiles p where p.handle = handle_free.handle and p.id <> auth.uid()) $$;
create function public.handle_free(me uuid, handle text) returns boolean
language sql stable set search_path = '' as $$ select private.expect(me); select private.handle_free(handle) $$;

-- Repeating it keeps the profile that already exists.
create function public.create_profile(me uuid, handle text, name text) returns jsonb
language plpgsql set search_path = ''
as $$
begin
  perform private.expect(me);
  insert into public.profiles (id, handle, name) values (auth.uid(), create_profile.handle, create_profile.name) on conflict (id) do nothing;
  return private.person_card(auth.uid());
exception when unique_violation then
  raise exception 'handle_taken' using errcode = '23505';
end
$$;

create function public.update_profile(me uuid, changes jsonb) returns jsonb
language plpgsql set search_path = ''
as $$
begin
  perform private.expect(me);
  update public.profiles set
    name = case when changes ? 'name' then changes ->> 'name' else name end,
    handle = case when changes ? 'handle' then changes ->> 'handle' else handle end,
    bio = case when changes ? 'bio' then changes ->> 'bio' else bio end,
    avatar_id = case when changes ? 'avatarId' then (changes ->> 'avatarId')::uuid else avatar_id end,
    is_private = case when changes ? 'isPrivate' then (changes ->> 'isPrivate')::boolean else is_private end
  where id = auth.uid();
  return private.person_card(auth.uid());
exception when unique_violation then
  raise exception 'handle_taken' using errcode = '23505';
end
$$;

-- Posts

-- The latest of each person followed, and of those the latest. Elevated only to read the index: get_feed shows them under the
-- rules of posts.
create function private.latest_posts(after text) returns table (id uuid)
language sql stable security definer rows 21 set search_path = ''
as $$
  select latest.id from (
    select auth.uid() as person union all select followee_id from public.follows where follower_id = auth.uid() and accepted
  ) people cross join lateral (
    select p.id, p.published_at from public.posts p where p.author_id = people.person
      and (after is null or (p.published_at, p.id) < (split_part(after, '|', 1)::timestamptz, split_part(after, '|', 2)::uuid))
    order by p.published_at desc, p.id desc limit 21
  ) latest order by latest.published_at desc, latest.id desc limit 21
$$;
create function public.get_feed(me uuid, after text default null) returns setof jsonb
language sql stable set search_path = ''
as $$
  select private.expect(me);
  select private.post_json(p.id) || jsonb_build_object('cursor', p.published_at::text || '|' || p.id)
  from private.latest_posts(after) latest join public.posts p on p.id = latest.id
  order by p.published_at desc, p.id desc
$$;

create function public.get_posts(me uuid, person uuid, after text default null) returns setof jsonb
language sql stable set search_path = ''
as $$
  select private.expect(me);
  select private.post_json(p.id) || jsonb_build_object('cursor', p.published_at::text || '|' || p.id)
  from public.posts p
  where p.author_id = person
    and (after is null or (p.published_at, p.id) < (split_part(after, '|', 1)::timestamptz, split_part(after, '|', 2)::uuid))
  order by p.published_at desc, p.id desc limit 21
$$;

create function public.get_saved(me uuid, after text default null) returns setof jsonb
language sql stable set search_path = ''
as $$
  select private.expect(me);
  select private.post_json(p.id) || jsonb_build_object('cursor', s.created_at::text || '|' || s.post_id)
  from public.saves s join public.posts p on p.id = s.post_id
  where s.user_id = auth.uid()
    and (after is null or (s.created_at, s.post_id) < (split_part(after, '|', 1)::timestamptz, split_part(after, '|', 2)::uuid))
  order by s.created_at desc, s.post_id desc limit 21
$$;

create function public.get_post(me uuid, post uuid) returns jsonb
language sql stable set search_path = '' as $$ select private.expect(me); select private.post_json(post) $$;

create function public.set_like(me uuid, post uuid, liked boolean) returns void
language plpgsql set search_path = ''
as $$
begin
  perform private.expect(me);
  if liked then insert into public.likes (post_id) values (post) on conflict do nothing;
  else delete from public.likes where post_id = post and user_id = auth.uid();
  end if;
end
$$;

create function public.set_saved(me uuid, post uuid, saved boolean) returns void
language plpgsql set search_path = ''
as $$
begin
  perform private.expect(me);
  if saved then insert into public.saves (post_id) values (post) on conflict do nothing;
  else delete from public.saves where post_id = post and user_id = auth.uid();
  end if;
end
$$;

create function private.comment_json(c public.comments) returns jsonb
language sql stable set search_path = ''
as $$
  select jsonb_build_object('id', c.id, 'author', private.person_ref(c.author_id), 'text', c.body,
    'createdAt', c.created_at, 'mine', c.author_id = auth.uid(), 'cursor', c.created_at::text || '|' || c.id)
$$;

create function public.get_comments(me uuid, post uuid, after text default null) returns setof jsonb
language sql stable set search_path = ''
as $$
  select private.expect(me);
  select private.comment_json(c) from public.comments c
  where c.post_id = post and exists (select from public.posts where id = post)
    and (after is null or (c.created_at, c.id) > (split_part(after, '|', 1)::timestamptz, split_part(after, '|', 2)::uuid))
  order by c.created_at, c.id limit 21
$$;

create function public.add_comment(me uuid, post uuid, body text) returns jsonb
language plpgsql set search_path = ''
as $$
declare
  added public.comments;
begin
  perform private.expect(me);
  insert into public.comments (post_id, body) values (post, btrim(add_comment.body)) returning * into added;
  return private.comment_json(added);
end
$$;

create function public.delete_comment(me uuid, comment uuid) returns void
language sql set search_path = '' as $$ select private.expect(me); delete from public.comments where id = comment $$;

-- People. Private profiles must be findable by name, so these lookups run with elevated rights and return only a card.

create function private.person_by_handle(handle text) returns jsonb
language sql stable security definer set search_path = ''
as $$ select private.person_card(id) from public.profiles p where p.handle = lower(person_by_handle.handle) $$;

create function private.list_follows(person uuid, followers boolean, after text) returns setof jsonb
language sql stable security definer set search_path = ''
as $$
  select private.person_card(l.other) || jsonb_build_object('cursor', l.created_at::text || '|' || l.other)
  from (
    select case when followers then follower_id else followee_id end as other, created_at from public.follows
    where accepted and case when followers then followee_id = person else follower_id = person end
  ) l
  where private.can_view_profile(person) and not private.blocked_with(l.other)
    and (after is null or (l.created_at, l.other) < (split_part(after, '|', 1)::timestamptz, split_part(after, '|', 2)::uuid))
  order by l.created_at desc, l.other desc limit 21
$$;

create function private.search_people(query text, after text) returns setof jsonb
language sql stable security definer set search_path = ''
as $$
  select private.person_card(p.id) || jsonb_build_object('cursor', p.handle)
  from public.profiles p
  where auth.uid() is not null and p.search like (select private.like_pattern(query))
    and p.id not in (select private.separated_people()) and (after is null or p.handle > after)
  order by p.handle limit 21
$$;

-- Elevated so that the text index can be used; the visibility check is therefore written out here.
create function private.search_bottles(query text, after text) returns setof jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object('bottle', private.bottle_json(b), 'owner', private.person_ref(b.owner_id),
    'cursor', b.added_on || '|' || b.id || '|' || b.owner_id)
  from public.bottles b
  where b.search like (select private.like_pattern(query)) and b.owner_id in (select private.visible_people())
    and (after is null or (b.added_on, b.id, b.owner_id) <
      (split_part(after, '|', 1)::date, split_part(after, '|', 2)::uuid, split_part(after, '|', 3)::uuid))
  order by b.added_on desc, b.id desc, b.owner_id desc limit 21
$$;

-- Someone who blocked the caller answers exactly like someone who does not exist.
create function private.follow(person uuid) returns text
language plpgsql security definer set search_path = ''
as $$
declare
  result boolean;
begin
  perform private.lock_people(auth.uid(), person, false);
  insert into public.follows as f (follower_id, followee_id, accepted)
  select auth.uid(), p.id, not p.is_private from public.profiles p
  where p.id = person and p.id <> auth.uid() and not private.blocked_with(p.id)
  on conflict (follower_id, followee_id) do update set accepted = f.accepted or excluded.accepted
  returning accepted into result;
  if result is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  return case when result then 'following' else 'requested' end;
end
$$;

create function public.get_person(me uuid, handle text) returns jsonb
language sql stable set search_path = '' as $$ select private.expect(me); select private.person_by_handle(handle) $$;
create function public.get_followers(me uuid, person uuid, after text default null) returns setof jsonb
language sql stable set search_path = '' as $$ select private.expect(me); select private.list_follows(person, true, after) $$;
create function public.get_following(me uuid, person uuid, after text default null) returns setof jsonb
language sql stable set search_path = '' as $$ select private.expect(me); select private.list_follows(person, false, after) $$;
create function public.search_people(me uuid, query text, after text default null) returns setof jsonb
language sql stable set search_path = '' as $$ select private.expect(me); select private.search_people(query, after) $$;
create function public.search_bottles(me uuid, query text, after text default null) returns setof jsonb
language sql stable set search_path = '' as $$ select private.expect(me); select private.search_bottles(query, after) $$;
create function public.follow_person(me uuid, person uuid) returns text
language sql set search_path = '' as $$ select private.expect(me); select private.follow(person) $$;

create function public.unfollow_person(me uuid, person uuid) returns void
language sql set search_path = ''
as $$ select private.expect(me); delete from public.follows where follower_id = auth.uid() and followee_id = person $$;

create function public.get_requests(me uuid) returns setof jsonb
language sql stable set search_path = ''
as $$
  select private.expect(me);
  select private.person_card(follower_id) from public.follows
  where followee_id = auth.uid() and not accepted order by created_at desc limit 200
$$;

create function public.answer_request(me uuid, person uuid, accept boolean) returns void
language plpgsql set search_path = ''
as $$
begin
  perform private.expect(me);
  if accept then update public.follows set accepted = true where follower_id = person and followee_id = auth.uid();
  else delete from public.follows where follower_id = person and followee_id = auth.uid() and not accepted;
  end if;
end
$$;

-- Both say nothing when the person does not exist, exactly as when that person has blocked the caller.
create function private.block(person uuid) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.lock_people(auth.uid(), person, true);
  insert into public.blocks (blocker_id, blocked_id, handle, name)
  select auth.uid(), p.id, case when not private.blocked_by(p.id) then p.handle end, case when not private.blocked_by(p.id) then p.name end from public.profiles p where p.id = person and p.id <> auth.uid() on conflict do nothing;
end
$$;
create function private.report_person(person uuid, reason text) returns void
language sql security definer set search_path = ''
as $$
  insert into public.reports (reporter_id, person_id, reason)
  select auth.uid(), p.id, report_person.reason from public.profiles p where p.id = person and private.may_report() on conflict do nothing
$$;

create function public.block_person(me uuid, person uuid) returns void
language sql set search_path = '' as $$ select private.expect(me); select private.block(person) $$;

-- The follows ended by the block do not come back.
create function public.unblock_person(me uuid, person uuid) returns void
language sql set search_path = '' as $$ select private.expect(me); delete from public.blocks where blocker_id = auth.uid() and blocked_id = person $$;

-- Only the people the caller blocked. Nobody learns who has blocked them, nor what is new about them: those are shown as they were.
create function private.blocked_people() returns setof jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object('id', p.id, 'handle', case when hidden then b.handle else p.handle end,
    'name', case when hidden then b.name else p.name end, 'avatarId', null)
  from public.blocks b join public.profiles p on p.id = b.blocked_id, lateral (select private.blocked_by(p.id) as hidden) by_them
  where b.blocker_id = auth.uid() and (b.handle is not null or not hidden) order by b.created_at desc, p.id
$$;
create function public.get_blocked(me uuid) returns setof jsonb
language sql stable set search_path = '' as $$ select private.expect(me); select private.blocked_people() $$;

create function public.send_report(me uuid, reason text, person uuid default null, post uuid default null, comment uuid default null) returns void
language plpgsql set search_path = ''
as $$
begin
  perform private.expect(me);
  if num_nonnulls(person, post, comment) <> 1 then raise exception 'one_target' using errcode = '22023'; end if;
  if person is not null then perform private.report_person(person, btrim(send_report.reason));
  else insert into public.reports (post_id, comment_id, reason) values (post, comment, btrim(send_report.reason)) on conflict do nothing;
  end if;
end
$$;

-- Collection

create function public.get_cellar(me uuid, person uuid) returns jsonb
language sql stable set search_path = ''
as $$
  select private.expect(me);
  select coalesce(jsonb_agg(private.bottle_json(b) order by b.added_on desc, b.id desc), '[]')
  from public.bottles b where b.owner_id = person
$$;

create function public.get_favorites(me uuid, person uuid) returns jsonb
language sql stable set search_path = ''
as $$
  select private.expect(me);
  select coalesce(jsonb_agg(private.bottle_json(b) order by f.position), '[]')
  from public.favorites f join public.bottles b on b.owner_id = f.owner_id and b.id = f.bottle_id
  where f.owner_id = person
$$;

-- Replaces the whole list or, if any bottle is not the caller's, changes nothing.
create function public.set_favorites(me uuid, bottles uuid[]) returns void
language plpgsql set search_path = ''
as $$
begin
  perform private.expect(me);
  perform from public.profiles where id = auth.uid() for update;
  delete from public.favorites where owner_id = auth.uid();
  insert into public.favorites (bottle_id, position)
  select id, min(place) from unnest(bottles) with ordinality as list (id, place) group by id;
end
$$;

-- Bottles and memories are saved whole, without photos. The request names the revision it was based on, null for a new one, and
-- is refused as 'stale' if it has changed or been deleted since. So a late or repeated request can never undo anything, nor
-- share again what was withdrawn or reduced.

create function private.is_removed(item uuid) returns boolean
language sql stable security definer set search_path = ''
as $$ select exists (select from private.removed where owner_id = auth.uid() and id = item) $$;

-- Also what never arrived, as its save may still be on the way.
create function private.forget(item uuid) returns void
language sql security definer set search_path = ''
as $$ insert into private.removed (owner_id, id) select id, item from public.profiles where id = auth.uid() on conflict do nothing $$;

create function private.move_photos(old_item uuid, new_item uuid) returns void
language sql security definer set search_path = ''
as $$
  update public.photos p set item_id = new_item where owner_id = auth.uid() and item_id = old_item
    and not exists (select from public.photos where owner_id = p.owner_id and item_id = new_item and id = p.id)
$$;

-- Returns its id and revision here. An identical bottle is never repeated: the one already here is completed and answers instead.
create function public.save_bottle(me uuid, bottle jsonb) returns jsonb
language plpgsql set search_path = ''
as $$
declare
  given public.bottles := jsonb_populate_record(null::public.bottles, bottle);
  current integer;
  saved public.bottles;
begin
  perform private.expect(me);
  perform from public.profiles where id = auth.uid() for update;
  select b.revision into current from public.bottles b where b.owner_id = auth.uid() and b.id = given.id;
  if current is distinct from given.revision or private.is_removed(given.id) then raise exception 'stale'; end if;
  if current is not null then
    begin
      update public.bottles set name = given.name, producer = given.producer, edition = given.edition, vintage = given.vintage,
        volume = given.volume, abv = given.abv, category = given.category, origin = given.origin, shape = given.shape,
        appearance = given.appearance, change = given.change
      where owner_id = auth.uid() and id = given.id returning * into saved;
      return jsonb_build_object('id', saved.id, 'revision', saved.revision);
    exception when unique_violation then
      null; -- Edited until it became another bottle already here: they are joined below.
    end;
  end if;
  insert into public.bottles as b (id, name, producer, edition, vintage, volume, abv, category, origin, shape, appearance, added_on, change)
  values (case when current is null then given.id else gen_random_uuid() end,
    given.name, given.producer, given.edition, given.vintage, given.volume, given.abv, given.category, given.origin, given.shape,
    given.appearance, coalesce(given.added_on, current_date), given.change)
  on conflict (owner_id, identity) do update set
    origin = coalesce(excluded.origin, b.origin), shape = coalesce(excluded.shape, b.shape),
    appearance = coalesce(excluded.appearance, b.appearance), change = null
  returning * into saved;
  if saved.id <> given.id then
    perform private.move_photos(given.id, saved.id);
    update public.memories set bottle_id = saved.id where owner_id = auth.uid() and bottle_id = given.id;
    delete from public.bottles where owner_id = auth.uid() and id = given.id;
  end if;
  return jsonb_build_object('id', saved.id, 'revision', saved.revision);
end
$$;

-- With its sharing: none withdraws the post.
create function public.save_memory(me uuid, memory jsonb) returns jsonb
language plpgsql set search_path = ''
as $$
declare
  given public.memories := jsonb_populate_record(null::public.memories, memory);
  current integer;
begin
  perform private.expect(me);
  perform from public.profiles where id = auth.uid() for update;
  select m.revision into current from public.memories m where m.owner_id = auth.uid() and m.id = given.id;
  if current is distinct from given.revision or private.is_removed(given.id) then raise exception 'stale'; end if;
  insert into public.memories (id, bottle_id, title, comment, date, region, exact, lat, lon, rating, audience, precision, change)
  values (given.id, given.bottle_id, given.title, given.comment, given.date, given.region, given.exact, given.lat, given.lon, given.rating,
    given.audience, given.precision, given.change)
  on conflict (owner_id, id) do update set
    bottle_id = excluded.bottle_id, title = excluded.title, comment = excluded.comment, date = excluded.date,
    region = excluded.region, exact = excluded.exact, lat = excluded.lat, lon = excluded.lon, rating = excluded.rating,
    audience = excluded.audience, precision = excluded.precision, change = excluded.change
  returning revision into current;
  return jsonb_build_object('id', given.id, 'revision', current);
end
$$;

create function public.remove_memory(me uuid, memory uuid) returns void
language sql set search_path = ''
as $$
  select private.expect(me);
  -- After any save of the same memory that is being done now.
  select from public.profiles where id = auth.uid() for update;
  delete from public.memories where owner_id = auth.uid() and id = memory;
  select private.forget(memory);
$$;

-- Only an empty one. 'stale' means that it has a memory, perhaps from another device, that the caller has not deleted.
create function public.remove_bottle(me uuid, bottle uuid) returns void
language plpgsql set search_path = ''
as $$
begin
  perform private.expect(me);
  perform from public.profiles where id = auth.uid() for update;
  if exists (select from public.memories where owner_id = auth.uid() and bottle_id = bottle) then raise exception 'stale'; end if;
  delete from public.bottles where owner_id = auth.uid() and id = bottle;
  perform private.forget(bottle);
end
$$;

-- Notes which photos the caller's bottles and memories have or no longer have, before the files and the texts. Safe to repeat:
-- it only ever adds, and removing is final. The only way to write in that table.
create function private.save_photos(photos jsonb) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform from public.profiles where id = auth.uid() for update;
  if not found then raise exception 'no_profile'; end if;
  insert into public.photos as p (owner_id, item_id, id, kind, position, removed, added_at)
  select auth.uid(), g.item_id, g.id, g.kind, coalesce(g.position, 0), coalesce(g.removed, false) or private.is_removed(g.item_id),
    now() + g.place * interval '1 microsecond'
  from rows from (jsonb_populate_recordset(null::public.photos, photos)) with ordinality
    as g (owner_id, item_id, id, kind, position, removed, added_at, place)
  on conflict (owner_id, item_id, id) do update set removed = p.removed or excluded.removed;
  if (select count(*) > 20000 from public.photos where owner_id = auth.uid()) then raise exception 'too_many' using errcode = '23514'; end if;
  update public.posts set photo_ids = private.post_photos(author_id, memory_id)
  where author_id = auth.uid() and photo_ids is distinct from private.post_photos(author_id, memory_id);
end
$$;
create function public.save_photos(me uuid, photos jsonb) returns void
language sql set search_path = '' as $$ select private.expect(me); select private.save_photos(photos) $$;

-- What the tables do not show even to their owner: when each memory was shared, and what was deleted.
create function private.my_post_dates() returns table (memory_id uuid, published_at timestamptz)
language sql stable security definer set search_path = ''
as $$ select p.memory_id, p.published_at from public.posts p where p.author_id = auth.uid() $$;
create function private.my_removed() returns jsonb
language sql stable security definer set search_path = ''
as $$ select coalesce(jsonb_agg(id), '[]') from private.removed where owner_id = auth.uid() $$;

-- The files the caller's profile, bottles and memories refer to.
create function private.my_file_names() returns table (bucket text, id text)
language sql stable security definer set search_path = ''
as $$
  select 'photos', avatar_id::text from public.profiles where id = auth.uid() and avatar_id is not null
  union select 'photos', id::text from public.photos where owner_id = auth.uid() and not removed
  union select 'labels', label from public.bottles
    cross join lateral (values (appearance #>> '{label,id}'), (appearance #>> '{backLabel,id}')) as labels (label)
    where owner_id = auth.uid() and label is not null
$$;
create function private.my_missing_files() returns jsonb
language sql stable security definer set search_path = ''
as $$
  select coalesce(jsonb_agg(n.id), '[]') from private.my_file_names() n
  where not exists (select from storage.objects o where o.bucket_id = n.bucket and o.name = auth.uid() || '/' || n.id)
$$;

-- The caller's whole collection in one consistent reading, private parts included. Null without a profile.
create function public.my_collection(me uuid) returns jsonb
language sql stable set search_path = ''
as $$
  select private.expect(me);
  select jsonb_build_object(
    'owner', p.id,
    'bottles', (select coalesce(jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name, 'producer', b.producer,
        'edition', b.edition, 'vintage', b.vintage, 'volume', b.volume, 'abv', b.abv, 'category', b.category,
        'origin', b.origin, 'shape', b.shape, 'added_on', b.added_on, 'appearance', b.appearance,
        'revision', b.revision, 'change', b.change)
        order by b.added_on, b.id), '[]')
      from public.bottles b
      where b.owner_id = p.id),
    'memories', (select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'bottle_id', m.bottle_id, 'title', m.title,
        'comment', m.comment, 'date', m.date, 'region', m.region, 'exact', m.exact, 'lat', m.lat, 'lon', m.lon, 'rating', m.rating,
        'audience', m.audience, 'precision', m.precision, 'revision', m.revision, 'change', m.change,
        'shared_revision', m.shared_revision, 'published_at', d.published_at)
        order by m.date, m.id), '[]')
      from public.memories m left join private.my_post_dates() d on d.memory_id = m.id
      where m.owner_id = p.id),
    'removed', private.my_removed(),
    -- The latest last.
    'photos', (select coalesce(jsonb_agg(jsonb_build_object('item_id', item_id, 'id', id, 'kind', kind, 'position', position,
        'removed', removed) order by added_at, position), '[]') from public.photos where owner_id = p.id),
    'missing', private.my_missing_files(),
    'favorites', (select coalesce(jsonb_agg(v.bottle_id order by v.position), '[]') from public.favorites v where v.owner_id = p.id))
  from public.profiles p where p.id = auth.uid()
$$;

-- The caller's stored files, as {bucket, path}. With unused: only those no longer referenced, a day after upload so that a
-- save in progress is safe.
create function private.my_files(unused boolean) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  folder text := auth.uid() || '/'; -- In a variable, so that the index on names can be used.
begin
  return (select coalesce(jsonb_agg(jsonb_build_object('bucket', o.bucket_id, 'path', o.name)), '[]') from storage.objects o
    where o.bucket_id in ('photos', 'labels') and starts_with(o.name, folder)
      and (not unused or (o.created_at < now() - interval '1 day'
        and (o.bucket_id, o.name) not in (select n.bucket, folder || n.id from private.my_file_names() n))));
end
$$;
create function public.my_files(me uuid, unused boolean default false) returns jsonb
language plpgsql stable set search_path = ''
as $$ begin perform private.expect(me); return private.my_files(unused); end $$;

-- Removes the account and, by cascade, every row about it. Files can only be removed through the Storage API, so the app
-- does that first and this refuses to run while any is left.
create function private.delete_account() returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if auth.uid() is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  perform from public.profiles where id = auth.uid() for update;
  if private.my_files(false) <> '[]' then raise exception 'files_left' using errcode = '55000'; end if;
  delete from auth.users where id = auth.uid();
end
$$;
create function public.delete_account(me uuid) returns void
language plpgsql set search_path = ''
as $$ begin perform private.expect(me); perform private.delete_account(); end $$;

revoke all on all functions in schema public from public, anon, authenticated;
revoke all on all functions in schema private from public, anon, authenticated;
grant usage on schema private to authenticated;
-- By name, as the project may have functions of its own in public.
grant execute on function
  public.my_profile, public.handle_free, public.create_profile, public.update_profile, public.get_feed,
  public.get_posts, public.get_saved, public.get_post, public.set_like, public.set_saved, public.get_comments,
  public.add_comment, public.delete_comment, public.get_person, public.get_followers, public.get_following,
  public.search_people, public.search_bottles, public.follow_person, public.unfollow_person, public.get_requests,
  public.answer_request, public.block_person, public.unblock_person, public.get_blocked, public.send_report,
  public.get_cellar, public.get_favorites, public.set_favorites, public.save_bottle, public.save_memory,
  public.remove_memory, public.remove_bottle, public.save_photos, public.my_collection, public.my_files,
  public.delete_account to authenticated;
grant execute on all functions in schema private to authenticated;
-- These answer, or lock, about anybody: only for the functions above.
revoke execute on function private.post_photos, private.is_original, private.lock_people from authenticated;

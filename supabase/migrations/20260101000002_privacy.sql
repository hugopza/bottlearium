-- Who may read and write what. The interface is never trusted: these rules hold for direct API calls too.
-- Security definer functions stay in the private schema, with an empty search_path, and answer only about the caller.

create function private.blocked_with(person uuid) returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (select from public.blocks where (blocker_id = auth.uid() and blocked_id = person)
    or (blocker_id = person and blocked_id = auth.uid()))
$$;

create function private.blocked_by(person uuid) returns boolean
language sql stable security definer set search_path = ''
as $$ select exists (select from public.blocks where blocker_id = person and blocked_id = auth.uid()) $$;

-- The same for everybody at once: whom a block separates from the caller, on either side.
create function private.separated_people() returns setof uuid
language sql stable security definer set search_path = ''
as $$
  select blocked_id from public.blocks where blocker_id = auth.uid()
  union all select blocker_id from public.blocks where blocked_id = auth.uid()
$$;

create function private.is_follower(person uuid) returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (select from public.follows where follower_id = auth.uid() and followee_id = person and accepted)
$$;

create function private.can_view_profile(person uuid) returns boolean
language sql stable security definer set search_path = ''
as $$
  select coalesce(person = auth.uid() or (
    auth.uid() is not null
    and not private.blocked_with(person)
    and exists (select from public.profiles where id = person and (not is_private or private.is_follower(person)))
  ), false)
$$;

-- Everybody for whom can_view_profile is true. To search among all, instead of asking about each row.
create function private.visible_people() returns setof uuid
language sql stable security definer set search_path = ''
as $$
  select id from public.profiles where id = auth.uid() or (
    auth.uid() is not null
    and id not in (select private.separated_people())
    and (not is_private or id in (select followee_id from public.follows where follower_id = auth.uid() and accepted)))
$$;

create function private.can_view_post(author uuid, audience text) returns boolean
language sql stable security definer set search_path = ''
as $$
  select private.can_view_profile(author) and (audience = 'public' or author = auth.uid() or private.is_follower(author))
$$;

create function private.is_original(owner uuid, photo uuid) returns boolean
language sql stable security definer set search_path = ''
as $$ select exists (select from public.photos where owner_id = owner and id = photo and kind <> 'memory') $$;

create function private.can_read_photo(path text) returns boolean
language plpgsql stable security definer set search_path = ''
as $$
declare
  folder uuid;
  photo uuid;
begin
  if starts_with(path, auth.uid() || '/') then return true; end if;
  if auth.uid() is null or path !~ '^[0-9a-f-]{36}/[0-9a-f-]{36}$' then return false; end if;
  folder := split_part(path, '/', 1)::uuid;
  photo := split_part(path, '/', 2)::uuid;
  if private.is_original(folder, photo) then return false; end if;
  return exists (select from public.profiles where id = folder and avatar_id = photo and not private.blocked_with(folder))
    or exists (select from public.posts where author_id = folder and photo = any (photo_ids)
      and private.can_view_post(author_id, audience));
exception when invalid_text_representation then
  return false;
end
$$;

create function private.can_read_label(path text) returns boolean
language plpgsql stable security definer set search_path = ''
as $$
declare
  folder uuid;
begin
  if auth.uid() is null or path !~ '^[0-9a-f-]{36}/[0-9a-f-]{36}$' then return false; end if;
  folder := split_part(path, '/', 1)::uuid;
  return folder = auth.uid() or (private.can_view_profile(folder) and exists (
    select from public.bottles where owner_id = folder
      and (appearance #>> '{label,id}' = split_part(path, '/', 2) or appearance #>> '{backLabel,id}' = split_part(path, '/', 2))));
exception when invalid_text_representation then
  return false;
end
$$;

-- What a post shows: never an original of a bottle.
create function private.post_photos(owner uuid, memory uuid) returns uuid[]
language sql stable security definer set search_path = ''
as $$
  select array(select id from public.photos where owner_id = owner and item_id = memory and kind = 'memory' and not removed
    and not private.is_original(owner, id) order by position, added_at, id)
$$;

create function private.publish_memory() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.audience is null then
    delete from public.posts where author_id = new.owner_id and memory_id = new.id;
    return null;
  end if;
  insert into public.posts as post (author_id, memory_id, bottle_id, audience, title, comment, location, region, exact, lat, lon, date, rating, photo_ids)
  values (new.owner_id, new.id, new.bottle_id, new.audience, new.title, new.comment,
    case new.precision
      when 'region' then nullif(btrim(new.region), '')
      when 'exact' then nullif(concat_ws(', ', nullif(btrim(new.exact), ''), nullif(btrim(new.region), '')), '')
    end,
    case when new.precision in ('region', 'exact') then nullif(btrim(new.region), '') end,
    case when new.precision = 'exact' then nullif(btrim(new.exact), '') end,
    case when new.precision = 'exact' then new.lat end,
    case when new.precision = 'exact' then new.lon end,
    new.date, new.rating,
    private.post_photos(new.owner_id, new.id))
  on conflict (author_id, memory_id) do update set
    bottle_id = excluded.bottle_id, audience = excluded.audience, title = excluded.title, comment = excluded.comment,
    location = excluded.location, region = excluded.region, exact = excluded.exact, lat = excluded.lat, lon = excluded.lon,
    date = excluded.date, rating = excluded.rating, photo_ids = excluded.photo_ids;
  return null;
end
$$;
create trigger publish_memory after insert or update on public.memories
for each row execute function private.publish_memory();

-- Each change of a bottle or a memory gets a number, and a deleted one leaves its id behind (unless the whole account is going).
create function private.count_revision() returns trigger
language plpgsql set search_path = ''
as $$ begin new.revision := case tg_op when 'INSERT' then 1 else old.revision + 1 end; return new; end $$;
create trigger count_revision before insert or update on public.bottles for each row execute function private.count_revision();
create trigger count_revision before insert or update on public.memories for each row execute function private.count_revision();

-- After count_revision: triggers run in order of name.
create function private.note_sharing() returns trigger
language plpgsql set search_path = ''
as $$
begin
  new.shared_revision := case
    when tg_op = 'INSERT' then case when new.audience is null then 0 else 1 end
    when (new.audience, new.precision) is distinct from (old.audience, old.precision) then new.revision
    else old.shared_revision end;
  return new;
end
$$;
create trigger note_sharing before insert or update on public.memories for each row execute function private.note_sharing();

create function private.note_removal() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  insert into private.removed (owner_id, id) select old.owner_id, old.id from public.profiles where id = old.owner_id
  on conflict do nothing;
  update public.photos set removed = true where owner_id = old.owner_id and item_id = old.id and not removed;
  return null;
end
$$;
create trigger note_removal after delete on public.bottles for each row execute function private.note_removal();
create trigger note_removal after delete on public.memories for each row execute function private.note_removal();

-- A block and any contact between the same two people wait for each other, always locking in the same order. Whoever comes
-- second sees what the first did.
create function private.lock_people(a uuid, b uuid, block boolean) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if block then perform from public.profiles where id in (a, b) order by id for update;
  else perform from public.profiles where id in (a, b) order by id for share;
  end if;
end
$$;

create function private.check_contact() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  author uuid := (select author_id from public.posts where id = new.post_id);
begin
  perform private.lock_people(auth.uid(), author, false);
  if private.blocked_with(author) then
    raise exception 'new row violates row-level security policy for table "%"', tg_table_name using errcode = '42501';
  end if;
  return new;
end
$$;
create trigger check_contact before insert on public.comments for each row execute function private.check_contact();
create trigger check_contact before insert on public.likes for each row execute function private.check_contact();

-- Limits against abuse. Volatile, so that they also count the rows of the same request. Requests of one person at the same time
-- wait for each other before counting, or each would miss the others.
create function private.take_turn(what text) returns void
language sql volatile security definer set search_path = ''
as $$ select pg_advisory_xact_lock(hashtextextended(what || ' ' || auth.uid(), 0)) $$;
create function private.may_comment() returns boolean
language plpgsql volatile security definer set search_path = ''
as $$ begin perform private.take_turn('comments'); return (select count(*) < 60 from public.comments where author_id = auth.uid() and created_at > now() - interval '1 hour'); end $$;
create function private.may_report() returns boolean
language plpgsql volatile security definer set search_path = ''
as $$ begin perform private.take_turn('reports'); return (select count(*) < 30 from public.reports where reporter_id = auth.uid() and created_at > now() - interval '1 day'); end $$;
create function private.may_upload() returns boolean
language plpgsql volatile security definer set search_path = ''
as $$
declare
  folder text := auth.uid() || '/'; -- In a variable, so that the index on names can be used.
begin
  -- An account being deleted waits for this, or this finds it gone.
  perform from public.profiles where id = auth.uid() for key share;
  if not found then return false; end if;
  perform private.take_turn('files');
  return (select count(*) < 3000 and coalesce(sum((metadata ->> 'size')::bigint), 0) < 300 * 1048576
    from storage.objects where bucket_id in ('photos', 'labels') and starts_with(name, folder));
end
$$;

-- Far above any real collection, so that one account cannot fill the database for everybody.
create function private.limit_rows() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  most bigint;
begin
  perform private.take_turn(tg_table_name);
  execute format('select max(n) from (select count(*) as n from %I.%I where owner_id in (select owner_id from added) group by owner_id) as counts',
    tg_table_schema, tg_table_name) into most;
  if most > tg_argv[0]::bigint then raise exception 'too_many' using errcode = '23514'; end if;
  return null;
end
$$;
create trigger limit_rows after insert on public.bottles referencing new table as added
for each statement execute function private.limit_rows(3000);
create trigger limit_rows after insert on public.memories referencing new table as added
for each statement execute function private.limit_rows(5000);
create trigger limit_rows after insert on private.removed referencing new table as added
for each statement execute function private.limit_rows(100000);

create function private.end_contact() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  delete from public.follows where (follower_id = new.blocker_id and followee_id = new.blocked_id)
    or (follower_id = new.blocked_id and followee_id = new.blocker_id);
  -- What each left on the other's posts goes too: neither could see it any more, let alone delete it.
  delete from public.comments c using public.posts p where p.id = c.post_id
    and (c.author_id, p.author_id) in ((new.blocker_id, new.blocked_id), (new.blocked_id, new.blocker_id));
  delete from public.likes l using public.posts p where p.id = l.post_id
    and (l.user_id, p.author_id) in ((new.blocker_id, new.blocked_id), (new.blocked_id, new.blocker_id));
  return null;
end
$$;
create trigger end_contact after insert on public.blocks
for each row execute function private.end_contact();

alter table public.profiles enable row level security;
alter table public.bottles enable row level security;
alter table public.photos enable row level security;
alter table public.favorites enable row level security;
alter table public.memories enable row level security;
alter table public.posts enable row level security;
alter table public.follows enable row level security;
alter table public.likes enable row level security;
alter table public.saves enable row level security;
alter table public.comments enable row level security;
alter table public.blocks enable row level security;
alter table public.reports enable row level security;
alter table private.removed enable row level security;

-- Start from nothing, whatever the project's defaults are. Signed-out visitors get no access at all.
revoke all on public.profiles, public.bottles, public.photos, public.favorites, public.memories, public.posts,
  public.follows, public.likes, public.saves, public.comments, public.blocks, public.reports from public, anon, authenticated;

grant select on public.profiles, public.bottles, public.photos, public.favorites, public.memories,
  public.follows, public.likes, public.saves, public.comments, public.blocks to authenticated;
-- memory_id stays hidden.
grant select (id, author_id, bottle_id, audience, title, comment, location, region, exact, lat, lon, date, rating, photo_ids, published_at)
  on public.posts to authenticated;

grant insert (id, handle, name), update (handle, name, bio, avatar_id, is_private) on public.profiles to authenticated;
grant insert (id, name, producer, edition, vintage, volume, abv, category, origin, shape, appearance, added_on, change),
  update (name, producer, edition, vintage, volume, abv, category, origin, shape, appearance, change), delete on public.bottles to authenticated;
grant insert, delete on public.favorites to authenticated;
grant insert, delete,
  update (bottle_id, title, comment, date, region, exact, lat, lon, rating, audience, precision, change) on public.memories to authenticated;
grant update (accepted), delete on public.follows to authenticated;
grant insert (post_id), delete on public.likes, public.saves to authenticated;
grant insert (post_id, body), delete on public.comments to authenticated;
grant delete on public.blocks to authenticated;
grant insert (post_id, comment_id, reason) on public.reports to authenticated;

create policy "Visible profiles" on public.profiles for select to authenticated using (private.can_view_profile(id));
create policy "Own profile" on public.profiles for insert to authenticated with check (id = (select auth.uid()));
create policy "Edit own profile" on public.profiles for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));

create policy "Visible collections" on public.bottles for select to authenticated using (private.can_view_profile(owner_id));
create policy "Add own bottles" on public.bottles for insert to authenticated with check (owner_id = (select auth.uid()));
create policy "Edit own bottles" on public.bottles for update to authenticated
  using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
create policy "Delete own bottles" on public.bottles for delete to authenticated using (owner_id = (select auth.uid()));

create policy "Own photos" on public.photos for select to authenticated using (owner_id = (select auth.uid()));

create policy "Visible favourites" on public.favorites for select to authenticated using (private.can_view_profile(owner_id));
create policy "Add own favourites" on public.favorites for insert to authenticated with check (owner_id = (select auth.uid()));
create policy "Delete own favourites" on public.favorites for delete to authenticated using (owner_id = (select auth.uid()));

create policy "Own memories" on public.memories for all to authenticated
  using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));

create policy "Visible posts" on public.posts for select to authenticated using (private.can_view_post(author_id, audience));

create policy "Own follows" on public.follows for select to authenticated
  using ((select auth.uid()) in (follower_id, followee_id));
create policy "Accept followers" on public.follows for update to authenticated
  using (followee_id = (select auth.uid())) with check (followee_id = (select auth.uid()));
create policy "Unfollow or remove a follower" on public.follows for delete to authenticated
  using ((select auth.uid()) in (follower_id, followee_id));

-- The inner select obeys the rules of posts, so a hidden post and one that does not exist look the same.
create policy "Own likes" on public.likes for select to authenticated using (user_id = (select auth.uid()));
create policy "Like visible posts" on public.likes for insert to authenticated
  with check (user_id = (select auth.uid()) and exists (select from public.posts where id = post_id));
create policy "Remove own likes" on public.likes for delete to authenticated using (user_id = (select auth.uid()));

create policy "Own saves" on public.saves for select to authenticated using (user_id = (select auth.uid()));
create policy "Save visible posts" on public.saves for insert to authenticated
  with check (user_id = (select auth.uid()) and exists (select from public.posts where id = post_id));
create policy "Remove own saves" on public.saves for delete to authenticated using (user_id = (select auth.uid()));

create policy "Comments of visible posts" on public.comments for select to authenticated
  using (author_id = (select auth.uid()) or (exists (select from public.posts where id = post_id) and not private.blocked_with(author_id)));
create policy "Comment visible posts" on public.comments for insert to authenticated
  with check (author_id = (select auth.uid()) and exists (select from public.posts where id = post_id) and private.may_comment());
create policy "Delete own comments or those on own posts" on public.comments for delete to authenticated
  using (author_id = (select auth.uid())
    or exists (select from public.posts where id = post_id and posts.author_id = (select auth.uid())));

-- Trying to block somebody hidden does not reveal that they exist.
create policy "Own blocks" on public.blocks for select to authenticated
  using (blocker_id = (select auth.uid()) and (handle is not null or not private.blocked_by(blocked_id)));
create policy "Unblock" on public.blocks for delete to authenticated using (blocker_id = (select auth.uid()));

-- Reports can be sent, not read back. The owner reviews them in the dashboard.
create policy "Report what you can see" on public.reports for insert to authenticated
  with check (reporter_id = (select auth.uid())
    and (post_id is null or exists (select from public.posts where id = post_id))
    and (comment_id is null or exists (select from public.comments where id = comment_id)) and private.may_report());

create policy "Read permitted files" on storage.objects for select to authenticated
  using (case bucket_id when 'photos' then private.can_read_photo(name) when 'labels' then private.can_read_label(name) else false end);
create policy "Upload own files" on storage.objects for insert to authenticated
  with check (bucket_id in ('photos', 'labels') and name ~ '^[^/]+/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and private.may_upload());
create policy "Delete own files" on storage.objects for delete to authenticated
  using (bucket_id in ('photos', 'labels') and (storage.foldername(name))[1] = (select auth.uid())::text);

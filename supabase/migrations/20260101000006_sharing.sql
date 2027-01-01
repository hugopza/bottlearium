-- One private membership per taster. A null memory is an invitation, never a participant.
-- No foreign key to the host: the other diaries and their links survive the host's departure.
create table private.tastings (
  id uuid primary key default gen_random_uuid(),
  gathering uuid not null default gen_random_uuid(),
  person_id uuid not null references public.profiles on delete cascade,
  memory_id uuid,
  host boolean not null default false check (not host or memory_id is not null),
  created_at timestamptz not null default clock_timestamp(),
  unique (gathering, person_id),
  unique (person_id, memory_id),
  foreign key (person_id, memory_id) references public.memories on delete cascade
);
create unique index tasting_host on private.tastings (gathering) where host;
create index invitations_received on private.tastings (person_id, created_at desc) where memory_id is null;

-- Cancellations and refusals must not reset the hourly allowance. No recipient or memory is kept here.
create table private.invite_log (
  owner_id uuid not null references public.profiles on delete cascade,
  request_id uuid not null,
  invitation_id uuid not null,
  sent_at timestamptz not null default clock_timestamp(),
  primary key (owner_id, request_id)
);
create index invitations_sent on private.invite_log (owner_id, sent_at);
alter table private.tastings enable row level security;
alter table private.invite_log enable row level security;
revoke all on private.tastings, private.invite_log from public, anon, authenticated;

create function private.cancel_invitations() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  delete from private.tastings where gathering = old.gathering and memory_id is null;
  return null;
end
$$;
create trigger cancel_invitations after delete on private.tastings
for each row when (old.host) execute function private.cancel_invitations();

create function private.block_invitations() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  delete from private.tastings i using private.tastings h
  where h.host and h.gathering = i.gathering and i.memory_id is null
    and (h.person_id, i.person_id) in ((new.blocker_id, new.blocked_id), (new.blocked_id, new.blocker_id));
  return null;
end
$$;
create trigger block_invitations after insert on public.blocks
for each row execute function private.block_invitations();

create function public.get_mutuals(me uuid, query text default '') returns setof jsonb
language sql stable set search_path = ''
as $$
  select private.expect(me);
  select private.person_ref(p.id) from public.follows a
  join public.follows b on b.follower_id = a.followee_id and b.followee_id = a.follower_id
  join public.profiles p on p.id = a.followee_id
  where a.follower_id = auth.uid() and a.accepted and b.accepted and not private.blocked_with(p.id)
    and p.search like private.like_pattern(query)
  order by p.handle limit 50
$$;

create function private.invite_taster(memory uuid, person uuid, request uuid) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  self uuid := auth.uid();
  meeting uuid;
  ticket uuid;
begin
  perform private.lock_people(self, person, true);
  perform private.take_turn('invitations');
  select invitation_id into ticket from private.invite_log where owner_id = self and request_id = request;
  if found then return ticket; end if;
  -- The two accepted follows are locked until the invitation exists. Ending one later leaves it intact.
  perform from public.follows where accepted and (follower_id, followee_id) in ((self, person), (person, self))
    order by follower_id for share;
  if private.blocked_with(person) or not private.is_follower(person) or not exists (
    select from public.follows where follower_id = person and followee_id = self and accepted
  ) then raise exception 'not_found' using errcode = 'P0002'; end if;

  perform from public.memories where owner_id = self and id = memory for update;
  if not found then raise exception 'not_found' using errcode = 'P0002'; end if;
  select gathering into meeting from private.tastings where person_id = self and memory_id = memory and host;
  if not found then
    if exists (select from private.tastings where person_id = self and memory_id = memory)
      then raise exception 'not_found' using errcode = 'P0002'; end if;
    insert into private.tastings (person_id, memory_id, host) values (self, memory, true) returning gathering into meeting;
  end if;
  delete from private.invite_log where owner_id = self and sent_at <= clock_timestamp() - interval '1 hour';
  if (select count(*) >= 60 from private.invite_log where owner_id = self)
    then raise exception 'too_many' using errcode = '23514'; end if;
  select id into ticket from private.tastings where gathering = meeting and person_id = person;
  if not found then
    if (select count(*) >= 10 from private.tastings where gathering = meeting and not host)
      then raise exception 'too_many' using errcode = '23514'; end if;
    insert into private.tastings (gathering, person_id) values (meeting, person) returning id into ticket;
  end if;
  -- Two tabs may have sent different requests for the same ticket. Remember both across a withdrawal.
  insert into private.invite_log (owner_id, request_id, invitation_id) values (self, request, ticket);
  return ticket;
end
$$;

create function public.invite_taster(me uuid, memory uuid, person uuid, request uuid default gen_random_uuid()) returns uuid
language sql set search_path = ''
as $$ select private.expect(me); select private.invite_taster(memory, person, request) $$;

-- Pending recipients see only the inviter and the bottle, never the diary or the guest list.
create function private.invitations() returns setof jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object('id', i.id, 'person', private.person_ref(h.person_id),
    'bottle', private.bottle_json(b), 'revision', b.revision)
  from private.tastings i join private.tastings h on h.gathering = i.gathering and h.host
  join public.memories m on m.owner_id = h.person_id and m.id = h.memory_id
  join public.bottles b on b.owner_id = m.owner_id and b.id = m.bottle_id
  where i.person_id = auth.uid() and i.memory_id is null and not private.blocked_with(h.person_id)
  order by i.created_at desc, i.id limit 100
$$;
create function public.get_invitations(me uuid) returns setof jsonb
language sql stable set search_path = ''
as $$ select private.expect(me); select private.invitations() $$;

create function private.invitation_count() returns jsonb
language sql stable security definer set search_path = ''
as $$
  select case when count(*) = 0 then '{}'::jsonb else jsonb_build_object('invitations', count(*)) end
  from (select from private.tastings where person_id = auth.uid() and memory_id is null limit 100) waiting
$$;
create or replace function public.get_news(me uuid) returns jsonb
language sql stable set search_path = ''
as $$ select private.expect(me); select private.my_news() || private.invitation_count() $$;

-- A still valid invitation can be accepted after an unfollow. Only the two flattened labels qualify.
create function private.invited_label(path text) returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select from private.tastings i join private.tastings h on h.gathering = i.gathering and h.host
    join public.memories m on m.owner_id = h.person_id and m.id = h.memory_id
    join public.bottles b on b.owner_id = m.owner_id and b.id = m.bottle_id
    where i.person_id = auth.uid() and i.memory_id is null and not private.blocked_with(h.person_id)
      and path in (b.owner_id || '/' || (b.appearance #>> '{label,id}'), b.owner_id || '/' || (b.appearance #>> '{backLabel,id}')))
$$;
create policy "Invited label crops" on storage.objects for select to authenticated
  using (bucket_id = 'labels' and private.invited_label(name));

-- Storage files are copied through the authenticated Storage API, never by writing its catalogue.
-- Use a fresh id for each copy. A stale drawing or a missing file leaves the invitation pending.
create function private.copied_look(source public.bottles, labels jsonb) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  look jsonb := source.appearance;
  side text;
  copy uuid;
begin
  foreach side in array array['label','backLabel'] loop
    if look ? side then
      copy := (labels -> side ->> 'id')::uuid;
      if (labels -> side ->> 'source') is distinct from (look -> side ->> 'id')
        or not exists (select from storage.objects where bucket_id = 'labels' and name = auth.uid() || '/' || copy)
        then raise exception 'label_missing'; end if;
      look := jsonb_set(look, array[side,'id'], to_jsonb(copy));
    end if;
  end loop;
  return look;
end
$$;

-- As in bottleMatch: a missing category or strength does not conflict with a known one.
create function private.receive_bottle(source public.bottles, labels jsonb) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  mine public.bottles;
begin
  select b.* into mine from public.bottles b
  where b.owner_id = auth.uid() and private.identity_part(b.name) = private.identity_part(source.name)
    and private.identity_part(b.producer) = private.identity_part(source.producer)
    and private.identity_part(b.edition) = private.identity_part(source.edition)
    and private.identity_part(b.vintage) = private.identity_part(source.vintage)
    and b.volume is not distinct from source.volume
    and (b.category is null or source.category is null or b.category = source.category)
    and (b.abv is null or source.abv is null or b.abv = source.abv)
  order by (b.identity = source.identity) desc, b.added_on, b.id limit 1 for update;
  if found then
    if mine.appearance is null and source.appearance is not null then
      update public.bottles set appearance = private.copied_look(source, labels), change = null
        where owner_id = auth.uid() and id = mine.id;
    end if;
    return mine.id;
  end if;
  insert into public.bottles (owner_id, name, producer, edition, vintage, volume, abv, category, origin, shape, appearance)
  values (auth.uid(), source.name, source.producer, source.edition, source.vintage, source.volume, source.abv,
    source.category, source.origin, source.shape, private.copied_look(source, labels))
  returning id into mine.id;
  return mine.id;
end
$$;

create function private.answer_invitation(invitation uuid, accept boolean, labels jsonb, bottle uuid, revision text) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  self uuid := auth.uid();
  inviter uuid;
  link private.tastings;
  source public.bottles;
  day date;
  source_id uuid;
  own_id uuid;
begin
  select h.person_id into inviter from private.tastings i join private.tastings h on h.gathering = i.gathering and h.host
    where i.id = invitation and i.person_id = self;
  if inviter is null then return null; end if;
  perform private.lock_people(self, inviter, true);
  select * into link from private.tastings where id = invitation and person_id = self for update;
  if not found or private.blocked_with(inviter) then return null; end if;
  if link.memory_id is not null then return link.memory_id; end if;
  if accept is not true then
    delete from private.tastings where id = invitation;
    return null;
  end if;

  select m.date, m.bottle_id into day, source_id from private.tastings h
  join public.memories m on m.owner_id = h.person_id and m.id = h.memory_id
  where h.host and h.gathering = link.gathering and h.person_id = inviter for share of m, h;
  if not found then return null; end if;
  select * into source from public.bottles where owner_id = inviter and id = source_id for share;
  if (bottle is not null and bottle <> source.id) or (revision is not null and revision <> source.revision::text)
    then raise exception 'stale'; end if;
  -- Even an exact location stays a live projection. Nothing another person wrote becomes ours to publish.
  insert into public.memories (owner_id, id, bottle_id, date)
    values (self, gen_random_uuid(), private.receive_bottle(source, labels), day) returning id into own_id;
  update private.tastings set memory_id = own_id where id = invitation;
  return own_id;
end
$$;
create function public.answer_invitation(me uuid, invitation uuid, accept boolean, labels jsonb default '{}',
  bottle uuid default null, revision text default null) returns uuid
language sql set search_path = ''
as $$ select private.expect(me); select private.answer_invitation(invitation, accept, labels, bottle, revision) $$;

-- Only a member's own memory id opens this view. The post already projects the place at the right precision.
create function private.gathering(memory uuid) returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object('host', mine.host,
    'pending', array(select jsonb_build_object('id', i.id, 'person', private.person_ref(i.person_id))
      from private.tastings i where mine.host and i.gathering = mine.gathering and i.memory_id is null
        and not private.blocked_with(i.person_id) order by i.created_at),
    'members', array(select jsonb_build_object('id', t.id, 'person', private.person_ref(t.person_id),
        'title', m.title, 'comment', m.comment, 'rating', m.rating, 'date', m.date,
        'region', p.region, 'exact', p.exact, 'lat', p.lat, 'lon', p.lon,
        'photoIds', private.post_photos(m.owner_id, m.id))
      from private.tastings t join public.memories m on m.owner_id = t.person_id and m.id = t.memory_id
      left join public.posts p on p.author_id = m.owner_id and p.memory_id = m.id
      where t.gathering = mine.gathering and t.person_id <> auth.uid() and not private.blocked_with(t.person_id)
      order by t.host desc, t.created_at))
  from private.tastings mine where mine.person_id = auth.uid() and mine.memory_id = memory
$$;
create function public.get_gathering(me uuid, memory uuid) returns jsonb
language sql stable set search_path = ''
as $$ select private.expect(me); select private.gathering(memory) $$;

create function private.gathering_photo(path text) returns boolean
language plpgsql stable security definer set search_path = ''
as $$
declare
  folder uuid;
  photo uuid;
begin
  if auth.uid() is null or path !~ '^[0-9a-f-]{36}/[0-9a-f-]{36}$' then return false; end if;
  folder := split_part(path, '/', 1)::uuid;
  photo := split_part(path, '/', 2)::uuid;
  return not private.blocked_with(folder) and not private.is_original(folder, photo) and exists (
    select from public.photos f join private.tastings t on t.person_id = f.owner_id and t.memory_id = f.item_id
    join private.tastings mine on mine.gathering = t.gathering
    where f.owner_id = folder and f.id = photo and f.kind = 'memory' and not f.removed
      and mine.person_id = auth.uid() and mine.memory_id is not null);
exception when invalid_text_representation then
  return false;
end
$$;
create policy "Participants read memory photos" on storage.objects for select to authenticated
  using (bucket_id = 'photos' and private.gathering_photo(name));

-- A host can revoke only this particular invitation, even if the person has since been invited again.
create function private.remove_taster(memory uuid, invitation uuid) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform from public.profiles where id = auth.uid() for update;
  delete from private.tastings t using private.tastings h
    where h.person_id = auth.uid() and h.memory_id = memory and h.host
      and t.gathering = h.gathering and t.id = invitation and not t.host;
end
$$;
create function public.remove_taster(me uuid, memory uuid, invitation uuid) returns void
language sql set search_path = ''
as $$ select private.expect(me); select private.remove_taster(memory, invitation) $$;

create function private.leave_gathering(memory uuid) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform from public.profiles where id = auth.uid() for update;
  delete from private.tastings where person_id = auth.uid() and memory_id = memory;
end
$$;
create function public.leave_gathering(me uuid, memory uuid) returns void
language sql set search_path = ''
as $$ select private.expect(me); select private.leave_gathering(memory) $$;

-- One post for the whole table: the host's. It is also on the profile of whoever accepted, and their followers see it.
-- What a guest publishes stays theirs alone, or the same evening would appear twice.
create function private.joint_people(author uuid, memory uuid) returns setof uuid
language sql stable security definer set search_path = ''
as $$
  select t.person_id from private.tastings h join private.tastings t on t.gathering = h.gathering and not t.host
  where h.person_id = author and h.memory_id = memory and h.host and t.memory_id is not null
    and not exists (select from public.blocks where (blocker_id, blocked_id) in ((t.person_id, author), (author, t.person_id)))
$$;

create function private.can_see_post(author uuid, memory uuid, audience text) returns boolean
language sql stable security definer set search_path = ''
as $$
  select private.can_view_post(author, audience) or (auth.uid() is not null and not private.blocked_with(author) and exists (
    select from private.joint_people(author, memory) person where private.can_view_post(person, audience)))
$$;
alter policy "Visible posts" on public.posts using (private.can_see_post(author_id, memory_id, audience));

create function private.joint_posts(person uuid) returns setof uuid
language sql stable security definer set search_path = ''
as $$
  select p.id from private.tastings t join private.tastings h on h.gathering = t.gathering and h.host
  join public.posts p on p.author_id = h.person_id and p.memory_id = h.memory_id
  where t.person_id = person and t.memory_id is not null and not t.host and private.can_view_profile(person)
    and person in (select private.joint_people(p.author_id, p.memory_id))
    and private.can_see_post(p.author_id, p.memory_id, p.audience)
$$;

create or replace function private.latest_posts(after text) returns table (id uuid)
language sql stable security definer rows 21 set search_path = ''
as $$
  with people as (
    select auth.uid() as person union all select followee_id from public.follows where follower_id = auth.uid() and accepted
  )
  select latest.id from (
    (select own.id, own.published_at from people cross join lateral (
      select p.id, p.published_at from public.posts p where p.author_id = people.person
        and (after is null or (p.published_at, p.id) < (split_part(after, '|', 1)::timestamptz, split_part(after, '|', 2)::uuid))
      order by p.published_at desc, p.id desc limit 21
    ) own)
    union
    (select p.id, p.published_at from people cross join lateral private.joint_posts(people.person) joint
      join public.posts p on p.id = joint
      where after is null or (p.published_at, p.id) < (split_part(after, '|', 1)::timestamptz, split_part(after, '|', 2)::uuid))
  ) latest order by latest.published_at desc, latest.id desc limit 21
$$;

create or replace function public.get_posts(me uuid, person uuid, after text default null) returns setof jsonb
language sql stable set search_path = ''
as $$
  select private.expect(me);
  select private.post_json(p.id) || jsonb_build_object('cursor', p.published_at::text || '|' || p.id)
  from public.posts p
  where (p.author_id = person or p.id in (select private.joint_posts(person)))
    and (after is null or (p.published_at, p.id) < (split_part(after, '|', 1)::timestamptz, split_part(after, '|', 2)::uuid))
  order by p.published_at desc, p.id desc limit 21
$$;

create or replace function private.like_count(post uuid) returns bigint
language sql stable security definer set search_path = ''
as $$
  select case when exists (select from public.posts where id = post and private.can_see_post(author_id, memory_id, audience)) then
    (select count(*) from public.likes where post_id = post) else 0 end
$$;

create or replace function private.comment_count(post uuid) returns bigint
language sql stable security definer set search_path = ''
as $$
  select case when exists (select from public.posts where id = post and private.can_see_post(author_id, memory_id, audience)) then
    (select count(*) from public.comments where post_id = post and author_id not in (select private.separated_people())) else 0 end
$$;

-- A follower of a guest may see the post without seeing the host's cellar: only this bottle, and only what is drawn of it.
create function private.post_bottle(post uuid) returns jsonb
language sql stable security definer set search_path = ''
as $$
  select private.bottle_json(b) from public.posts p join public.bottles b on b.owner_id = p.author_id and b.id = p.bottle_id
  where p.id = post and private.can_see_post(p.author_id, p.memory_id, p.audience)
$$;

create function private.joint_file(path text) returns boolean
language plpgsql stable security definer set search_path = ''
as $$
declare
  folder uuid;
  file text := split_part(path, '/', 2);
begin
  if auth.uid() is null or path !~ '^[0-9a-f-]{36}/[0-9a-f-]{36}$' then return false; end if;
  folder := split_part(path, '/', 1)::uuid;
  return exists (select from public.posts p join public.bottles b on b.owner_id = p.author_id and b.id = p.bottle_id
    where p.author_id = folder and private.can_see_post(p.author_id, p.memory_id, p.audience)
      and ((file::uuid = any (p.photo_ids) and not private.is_original(folder, file::uuid))
        or file in (b.appearance #>> '{label,id}', b.appearance #>> '{backLabel,id}')));
exception when invalid_text_representation then
  return false;
end
$$;
create policy "Files of joint posts" on storage.objects for select to authenticated
  using (bucket_id in ('photos', 'labels') and private.joint_file(name));

-- Apply both profile checks on every reading. Never materialise a guest list in public.posts.
create function private.companions(post uuid) returns jsonb
language sql stable security definer set search_path = ''
as $$
  select case when count(*) = 0 then '{}'::jsonb else
    jsonb_build_object('companions', jsonb_agg(private.person_ref(t.person_id) order by t.created_at), 'joint', bool_or(a.host)) end
  from public.posts p join private.tastings a on a.person_id = p.author_id and a.memory_id = p.memory_id
  join private.tastings t on t.gathering = a.gathering and t.memory_id is not null and t.person_id <> a.person_id
  where p.id = post and private.can_see_post(p.author_id, p.memory_id, p.audience) and private.can_view_profile(t.person_id)
    and not exists (select from public.blocks where (blocker_id, blocked_id) in
      ((t.person_id, a.person_id), (a.person_id, t.person_id)))
$$;
create or replace function private.post_json(post uuid) returns jsonb
language sql stable set search_path = ''
as $$
  select jsonb_build_object('id', p.id, 'author', private.person_ref(p.author_id), 'bottle', private.post_bottle(p.id),
    'title', p.title, 'comment', p.comment, 'location', p.location,
    'region', p.region, 'exact', p.exact, 'lat', p.lat, 'lon', p.lon, 'date', p.date, 'rating', p.rating,
    'photoIds', p.photo_ids, 'publishedAt', p.published_at,
    'likes', private.like_count(p.id),
    'liked', exists (select from public.likes where post_id = p.id and user_id = auth.uid()),
    'saved', exists (select from public.saves where post_id = p.id and user_id = auth.uid()),
    'comments', private.comment_count(p.id)) || private.companions(p.id)
  from public.posts p where p.id = post
$$;

revoke all on function private.cancel_invitations, private.block_invitations, private.receive_bottle, private.copied_look,
  private.invite_taster, private.invitations, private.invitation_count, private.invited_label,
  private.answer_invitation, private.gathering, private.gathering_photo, private.remove_taster, private.leave_gathering,
  private.companions, private.joint_people, private.can_see_post, private.joint_posts, private.post_bottle, private.joint_file, public.get_mutuals, public.invite_taster, public.get_invitations, public.answer_invitation,
  public.get_gathering, public.remove_taster, public.leave_gathering from public, anon, authenticated;
grant execute on function private.invite_taster, private.invitations, private.invitation_count, private.invited_label,
  private.answer_invitation, private.gathering, private.gathering_photo, private.remove_taster, private.leave_gathering,
  private.companions, private.can_see_post, private.joint_posts, private.post_bottle, private.joint_file, public.get_mutuals, public.invite_taster, public.get_invitations, public.answer_invitation,
  public.get_gathering, public.remove_taster, public.leave_gathering to authenticated;

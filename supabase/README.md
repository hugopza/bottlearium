# Bottlearium server

Postgres, Auth and Storage on Supabase. The app works without it: with no keys, everything stays in the browser.

- `migrations/`: tables, privacy rules and the calls the app makes.
- `tests/`: run with `npm run test:server` in `app/`. They use Postgres 17 in WebAssembly, so no Docker and no account.

## Set it up

1. Create a project at [supabase.com](https://supabase.com) on the Free plan. Choose a region near the users. Keep the database password.
2. Apply the files in `migrations/`, in order. In **SQL Editor**, paste them all at once between `begin;` and `commit;`, so that a failure leaves nothing halfway. Or, from this repository: `npx supabase login`, `npx supabase link`, `npx supabase db push`.
3. **Settings > API**: only `public` should be exposed. Never expose `private`. In **Realtime > Settings**, turn off public access: nothing uses it, and it is open to anybody with the public key.
4. **Authentication > URL Configuration**: set the Site URL to the production address, and add it to Redirect URLs together with `http://localhost:5173/**`.
5. **Authentication**: leave anonymous sign-ins off, and the **Email** provider too if only Google is used. While it is on, anybody can create accounts with a password by calling the API, although the app has no such screen.
6. Turn on at least one way in (below).
7. In Vercel, add `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` (the publishable key) and deploy again. Never add a secret or `service_role` key: every `VITE_` value is public.
8. In `app/vercel.json`, allow that one project in the `Content-Security-Policy`, or the browser blocks every call to it (see below). Do it in the same deployment as step 7.
9. Check **Advisors > Security**, then repeat the checks under "Only on the real project" with two accounts.

### Letting the app reach the project

`vercel.json` cannot read environment variables, so the address goes in by hand. Add the exact origin of `VITE_SUPABASE_URL`, without a path, at the end of two directives of the `Content-Security-Policy`, and nothing else:

- `connect-src`: the calls, signing in, and the files that go up and down.
- `img-src`: the photos of posts and profiles.

Write the whole host of this project, never `https://*.supabase.co`: anybody can open a project there, so a wildcard would let injected code send what it reads to one of theirs. The address is no secret, as the published app already contains it. No `wss:` is needed, because nothing uses Realtime, nor any address of Google, because signing in leaves the page. With a custom domain or another project, replace it instead of adding one more.

## Ways in

There are no passwords. Entering and signing up are the same steps.

**Google** costs nothing to set up here and sends no email, so it is the quickest to open to everybody. In Google Cloud, create an OAuth client of type *Web application*, with the callback address shown in Supabase under **Authentication > Providers > Google**, and copy the client ID and secret there. Ask only for `openid`, `email` and `profile`. While the Google app is in testing, only up to 100 listed people can enter; publish it to open it. Those basic permissions need no full verification, but showing a name and logo does need brand verification. Google shows the `supabase.co` address unless the project has a custom domain, which is paid.

**A 6-digit code by email** is better than a link: on an iPhone, a link opens Safari, not the installed web app. It needs an email service of your own:

- The one included with Supabase only writes to members of the project, 2 messages an hour, and its templates cannot be edited on new Free projects, so it sends a link and not a code.
- With custom SMTP the default is 30 messages an hour, which can be raised. [Resend](https://resend.com/pricing) is free up to 100 a day and 3,000 a month, but needs a domain you own. [Brevo](https://www.brevo.com/free-smtp-server/) is free up to 300 a day; check whether it accepts a sender without a domain.
- After adding it under **Authentication > Emails > SMTP Settings**, put `{{ .Token }}` in both the **Magic link or OTP** and **Confirm sign up** templates, and remove the link. Codes last an hour by default; 10 minutes is enough.

**Apple** needs the Apple Developer Program, 99 USD a year, and a new secret every 6 months. Not included.

## Free plan limits

Checked on 30 December 2026: [pricing](https://supabase.com/pricing), [bandwidth](https://supabase.com/docs/guides/storage/serving/bandwidth), [pausing](https://supabase.com/docs/guides/platform/free-project-pausing), [email](https://supabase.com/docs/guides/auth/auth-smtp), [templates](https://supabase.com/docs/guides/auth/auth-email-templates).

| | |
|---|---|
| Database | 500 MB |
| Files | 1 GB |
| Traffic | 5 GB, plus 5 GB cached |
| Monthly users | 50,000 |
| Projects | 2 active |
| Backups | None |
| Inactivity | May pause after 7 days of low activity. It can be resumed for a year |

Files run out first, so only small copies go up (JPEG, quality 0.75). Full-size originals stay on the device that took them.

| Image | Long side | Estimate |
|---|---|---|
| Whole bottle, private | 800 px | 80 KB |
| Front and back label, private | 1024 px each | 120 KB each |
| Flattened labels, front and back, seen by others | 640 px each | 60 KB each |
| Photo of a memory | 1280 px | 200 KB |

That is about 440 KB a bottle: some 2,300 bottles in 1 GB, among everybody, fewer with photos of memories. The weights are estimates to measure with real photos. If space gets short, stop uploading the back label first: its text is already in the form. The buckets refuse photos over 1 MB and labels over 256 KB.

The address of a photo is signed for an hour and reused for 48 minutes, also between openings (`app/src/social/links.ts`), so the browser does not download it again. Blocking somebody drops theirs, and signing out drops all.

With no backups, export the database now and then, delete each export within 30 days as the privacy page says, and tell people that the copy on their device matters.

## Privacy rules

- Visitors who are not signed in can read nothing.
- A memory is private. Sharing it creates a separate post, written only by the database, with the place already reduced to the chosen precision: nothing, the zone, or the zone with the name and the point on the map. The post has no trace of the rest, so no call nor reading the table can give it away. Reducing it later clears the post at once.
- The picture of the map kept with a memory is centred on the point, so it never leaves the device that made it. On another one the place is shown without it.
- A private profile shows its name, handle, picture and counts; the rest is for accepted followers. New profiles are private.
- A block hides each person from the other, ends their follows and removes the comments and likes each left on the other's posts. Unblocking brings nothing back. Blocking somebody who had already blocked you works, but it is not shown until they unblock, as it would reveal it.
- Every call, without exception, names the person it is for, and is refused if somebody else is signed in by then. A bottle or a memory is also saved with the revision it was based on, so a late request can never share again what was withdrawn, reduced or deleted.
- Whoever can see a bottle sees its drawn appearance and flattened labels, front and back. Its original photos (whole, front label, back label) are for the owner only. A photo that has ever been one is left out of posts for good, even if a memory includes it, it is removed, or the bottle changes or goes. The app notes which ones they are before any text.
- Per account: 60 comments an hour, 30 reports a day (one of each thing), 3,000 files and 300 MB, 3,000 bottles and 5,000 memories. Uploads sent at the same instant can go slightly over, as Storage checks before it writes.
- Nothing is open by default: a later migration has to grant by name each table and function that the app uses.
- Deleting the account deletes its files and then every row about it, including reports.
- The files of photos that were removed, or replaced, go once per opening of the app, if they were uploaded more than a day before.

## Collections and devices

Each person has a collection of their own on each device, and so has nobody: the one used without signing in. Entering, leaving or changing person is opening another one, so they are never mixed. `app/src/social/sync.ts` keeps that of a person the same on all their devices. Offline changes need no connection and survive closing the app.

- Edited on both: the last to sync stays. For sharing, the more private choice stays, also when an answer was lost.
- Deleted on one: deleted, even if edited on the other. A bottle survives only with a memory that the device deleting it had never seen.
- Photos travel apart from the text and are only ever added. One that cannot go up stops nothing else. Removing one is an order of its own, for good.
- The same bottle with different photos on two devices: each keeps its own, and a new device gets the latest.
- Favourites: the list of the last to change it. The first time on a device, both are joined.

What the screens have to do (`app/src/social/Account.tsx` does it, and is only loaded when both variables are set):

- Whenever the session changes, once it is not `loading`: close the collection and open `openBase(session.person())`. Use only its `store`. Its changes are noticed there.
- Call `session.sync(base)` on opening, after each change and on recovering the connection. If it says `changed`, read the collection again. `base.pending()` is how much the account does not have yet: show it before signing out or deleting the account.
- When somebody takes a photo away or replaces it in a form, call `base.removePhotos(id, [photo ids])` before saving the rest. Saving without a photo does not remove it.
- `otherPerson`, from any call: nothing was done, and `session.getState()` is already that of the person who is signed in now. Never repeat it on its own.
- After signing in, if the collection of nobody has something of the person's, ask whether to copy it to the account. Show the list of `sharedIn(guest, base)`, each with its audience and place: only those they choose are shared, with `bringTo(base, guest, [ids])`. Never do it by default. It is a copy: nothing is ever deleted from the first collection, and each keeps its own photo of a bottle that both had. Repeating it, or going back, brings only what is new or changed. What was changed or deleted in the second stays that way. It returns the ids of what changed in both, to say so. Example bottles without memories, even edited ones, are not copied. Only the collection of nobody has examples.
- Signing out leaves the collection on the device, unless the person asks for it to go. That is only offered when nothing is left to upload. It goes the next time that the app opens (`removeForgotten`, in `leaving.ts`), which checks it again: if anything is not in the account by then, it stays.
- Not done yet: emptying the collection of nobody. It has to be an action of its own, asked for by the person, and never part of `bringTo` nor of signing in.
- A memory read from `store` carries, unseen, how it was shared by then. If a form saves it with that same sharing, the current one is kept, in case it was reduced meanwhile. So a form must save a copy made with `{ ...memory }`, not rebuild it field by field.
- Before deleting the account, offer to keep the collection, with `keepCopy` and `sendDeletion` (`leaving.ts`), which copies again before each attempt. `session.deleteAccount(person)` refuses if the session is of anybody else. The copy is not `bringTo`: everything of the account is kept, both versions when in doubt, and if anything cannot be kept it fails and the account must not be deleted. While the answer to the deletion is not known, nothing can be changed. Once the server confirms, `leaving.ts` notes it, and the next time the app opens it copies what was still changed in another tab and removes the collection of that person from this device. Other devices keep theirs, where nobody can open it from the app.

Each sync reads the whole collection as text (not the photos). While the app is open, it is not repeated within a minute without something to send (`app/src/social/keep.ts`). That is fine for hundreds of bottles; with many thousands, read only what changed.

## Open to the public

The privacy and terms pages (`app/legal/`) say who is responsible. That is not in this repository: set `VITE_CONTACT_NAME` and `VITE_CONTACT_EMAIL` in Vercel, for Production, and deploy again. Without both, the build warns, and `/privacitat`, `/condicions`, their links, the 18+ line and its confirmation are left out. Whatever changes in what the app stores or whom it contacts has to change there too.

## Reports and moderation

Nothing tells you that a report has arrived, so look every few days. Reports from people without an account come by email. The app has no screen for this, on purpose: everything is done in the project's dashboard, where only its owner enters. In **SQL Editor**, run these one at a time, replacing the word in capitals between the quotes with the id. The first only reads. The others change things for good.

```sql
-- See the reports, the newest first
select r.id as report_id, r.created_at, r.reason, who.handle as reported_by, (select email from auth.users where id = r.reporter_id) as reporter_email,
  about.handle as about, about.id as person_id, (select email from auth.users where id = about.id) as person_email, r.post_id, r.comment_id,
  case when r.comment_id is not null then c.body when r.post_id is not null then concat_ws(' | ', p.title, p.comment, p.location)
    else concat_ws(' | ', about.name, about.bio) end as text,
  case when r.post_id is not null then array(select p.author_id || '/' || photo from unnest(p.photo_ids) as photo)
    when r.person_id is not null and about.avatar_id is not null then array[about.id || '/' || about.avatar_id] end as photos
from public.reports r
left join public.comments c on c.id = r.comment_id
left join public.posts p on p.id = r.post_id
join public.profiles who on who.id = r.reporter_id
join public.profiles about on about.id = coalesce(r.person_id, p.author_id, c.author_id)
order by r.created_at desc;
```

`photos` are paths in **Storage > photos**, where they can be seen. Before removing anything, copy the row: a report goes with what it is about.

```sql
-- Withdraw a post. The memory stays, private, with its author, who could share it again
update public.memories m set audience = null, precision = null
from public.posts p where p.id = 'POST_ID' and m.owner_id = p.author_id and m.id = p.memory_id;
```

```sql
-- Delete a comment
delete from public.comments where id = 'COMMENT_ID';
```

```sql
-- Empty a profile: name, bio and picture
update public.profiles set name = 'Perfil', bio = '', avatar_id = null where id = 'PERSON_ID';
```

```sql
-- Close a report that needs nothing
delete from public.reports where id = 'REPORT_ID';
```

If the picture itself is illegal, delete its file too, in **Storage > photos**. The device of whoever took it keeps its own copy.

**To suspend somebody**, in **Authentication > Users**, open the person and choose **Ban user**, for as long as needed. They cannot enter again, but an app already open may go on for up to an hour, and what they published stays. **To close the account** of somebody who must not return, ban them for many years first, so that the same Google account cannot sign up again. An hour later, remove all the rest: run this, and then delete the folder with their id in both **Storage > photos** and **Storage > labels**. Deleting the user instead would let them come back.

```sql
-- Remove everything of somebody, except the account that keeps them banned
delete from public.profiles where id = 'PERSON_ID';
```

Then write, as the terms promise and the EU's Digital Services Act asks of any host (Regulation 2022/2065):

- To whoever reported it by email: that it has arrived; and later, what was decided and how to object. To whoever reported it in the app, the decision.
- To whom it affects, no later than when it is done: what was removed or suspended, and for how long; the facts, and whether it came from a report (not whose, unless it cannot be avoided); the law or the rule of the terms that it breaks, and why; that no automatic means were used; and that they can answer to have it looked at again, or go to court.
- To the police, at once, if it suggests a crime that threatens somebody's life or safety. Then do not delete it without asking them.

**When somebody asks for their data**, from the address of their account, send them the result of this, and their folder in **Storage > photos**, within a month:

```sql
-- Everything about somebody
select jsonb_pretty(jsonb_build_object(
  'account', (select jsonb_build_object('email', u.email, 'google', to_jsonb(u) -> 'raw_user_meta_data', 'created', to_jsonb(u) -> 'created_at', 'last_sign_in', to_jsonb(u) -> 'last_sign_in_at') from auth.users u where u.id = me.id),
  'profile', to_jsonb(me) - 'search',
  'bottles', (select jsonb_agg(to_jsonb(b) - array['search', 'identity', 'change']) from public.bottles b where b.owner_id = me.id),
  'memories', (select jsonb_agg(to_jsonb(m) - 'change') from public.memories m where m.owner_id = me.id),
  'photos', (select jsonb_agg(to_jsonb(f)) from public.photos f where f.owner_id = me.id),
  'favourites', (select jsonb_agg(f.bottle_id order by f.position) from public.favorites f where f.owner_id = me.id),
  'posts', (select jsonb_agg(to_jsonb(p)) from public.posts p where p.author_id = me.id),
  'comments', (select jsonb_agg(to_jsonb(c)) from public.comments c where c.author_id = me.id),
  'likes', (select jsonb_agg(to_jsonb(l)) from public.likes l where l.user_id = me.id),
  'saved', (select jsonb_agg(to_jsonb(s)) from public.saves s where s.user_id = me.id),
  'follows', (select jsonb_agg(to_jsonb(f)) from public.follows f where me.id in (f.follower_id, f.followee_id)),
  'blocked', (select jsonb_agg(to_jsonb(b)) from public.blocks b where b.blocker_id = me.id),
  'reports', (select jsonb_agg(to_jsonb(r)) from public.reports r where r.reporter_id = me.id)
)) as data
from public.profiles me where me.id = 'PERSON_ID';
```

## Only on the real project

The local tests prove the tables, the rules and the calls. They imitate Auth, Storage and the network, so these need repeating:

- Migrations apply with Supabase's own roles, including the policies on `storage.objects` and deleting from `auth.users`.
- Storage refuses files that are too big or not JPEG, and addresses for somebody else's files.
- Signing in by code and with Google, also from the web app installed on an iPhone.
- Two requests at the same instant: following while being blocked, uploading while deleting the account. Row locks order them, but the local database runs one thing at a time. Storage also writes the file outside the database, so a file could remain after deleting an account; nobody can open it. To find them: `select name from storage.objects o where not exists (select from public.profiles p where starts_with(o.name, p.id || '/'))`, and delete them from the dashboard.
- Shrinking photos in Safari, speed with many people, and traffic used by labels.

A photo address already handed out keeps working after a block or after the post is withdrawn: an hour for those the app asks for. Whoever can see a photo can ask Storage for a longer one, just as they can keep a copy.

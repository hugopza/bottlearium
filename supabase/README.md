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

With no backups, export the database now and then, and tell people that the copy on their device matters.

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
- Not done yet: emptying the collection of nobody. It has to be an action of its own, asked for by the person, and never part of `bringTo` nor of signing in.
- A memory read from `store` carries, unseen, how it was shared by then. If a form saves it with that same sharing, the current one is kept, in case it was reduced meanwhile. So a form must save a copy made with `{ ...memory }`, not rebuild it field by field.
- Before deleting the account, offer to keep the collection, with `keepCopy` and `sendDeletion` (`leaving.ts`), which copies again before each attempt. `session.deleteAccount(person)` refuses if the session is of anybody else. The copy is not `bringTo`: everything of the account is kept, both versions when in doubt, and if anything cannot be kept it fails and the account must not be deleted. While the answer to the deletion is not known, nothing can be changed. Once the server confirms, `leaving.ts` notes it, and the next time the app opens it copies what was still changed in another tab and removes the collection of that person from this device. Other devices keep theirs, where nobody can open it from the app.

Each sync reads the whole collection as text (not the photos). That is fine for hundreds of bottles; with many thousands, read only what changed.

## Only on the real project

The local tests prove the tables, the rules and the calls. They imitate Auth, Storage and the network, so these need repeating:

- Migrations apply with Supabase's own roles, including the policies on `storage.objects` and deleting from `auth.users`.
- Storage refuses files that are too big or not JPEG, and addresses for somebody else's files.
- Signing in by code and with Google, also from the web app installed on an iPhone.
- Two requests at the same instant: following while being blocked, uploading while deleting the account. Row locks order them, but the local database runs one thing at a time. Storage also writes the file outside the database, so a file could remain after deleting an account; nobody can open it. To find them: `select name from storage.objects o where not exists (select from public.profiles p where starts_with(o.name, p.id || '/'))`, and delete them from the dashboard.
- Shrinking photos in Safari, speed with many people, and traffic used by labels.

A photo address already handed out keeps working after a block or after the post is withdrawn: an hour for those the app asks for. Whoever can see a photo can ask Storage for a longer one, just as they can keep a copy.

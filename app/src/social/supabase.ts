import type { SupabaseClient } from '@supabase/supabase-js';
import type { Appearance, Audience, BottleView, Category, GeometryFamily, LabelPicture, Photo, Precision } from '../model.ts';
import type { Point as MapPoint, PublicPlace } from '../place/place.ts';
import type { Activity, News, Page, Person, PersonRef, Post, PostComment, Relation, SocialApi } from './api.ts';
import { HandleTakenError } from './errors.ts';
import { forgetLinks, linksOf } from './links.ts';

// The server version of SocialApi, and the user's own collection for sync.ts. Every privacy rule is
// enforced by the database (supabase/migrations); nothing here is a safeguard.

const url: string | undefined = import.meta.env?.VITE_SUPABASE_URL;
const key: string | undefined = import.meta.env?.VITE_SUPABASE_ANON_KEY;
const storageKey = 'bottlearium-account';
const pageSize = 20;
const linkSeconds = 3600;

/** false: the app has no server and stays local. */
export const hasServer = Boolean(url && key);

/** Who is signed in on this browser, by id, in all its tabs. Without asking the server, so also without connection. */
export function storedPerson(): string | null {
  try { return JSON.parse(localStorage.getItem(storageKey) ?? 'null')?.user?.id ?? null; } catch { return null; }
}

/** Cheap check, without loading the client: signed in before, or coming back from Google. */
export function mayBeSignedIn() {
  const query = new URLSearchParams(location.search);
  return hasServer && (localStorage.getItem(storageKey) !== null || query.has('code') || query.has('error'));
}

/** Whether Google sent the person back without letting them in. Also tidies the address. */
export function redirectFailed() {
  if (!new URLSearchParams(location.search).has('error')) return false;
  history.replaceState(history.state, '', location.pathname);
  return true;
}

/** Whether the code that Google gave is still in the address after trying it: it was not accepted. Also tidies the address. */
export function codeRefused() {
  if (!new URLSearchParams(location.search).has('code')) return false;
  history.replaceState(history.state, '', location.pathname);
  return true;
}

export type Bucket = 'photos' | 'labels';
export const labelSides = ['label', 'backLabel'] as const;
type LabelRow = Omit<LabelPicture, 'blob'>;
export type AppearanceRow = Omit<Appearance, typeof labelSides[number]> & Partial<Record<typeof labelSides[number], LabelRow>>;
type BottleRow = {
  id: string; name: string; producer: string | null; edition: string | null; vintage: string | null; volume: number | null;
  abv: number | null; category: Category | null; origin: string | null; shape: GeometryFamily['shape'] | null; addedOn: string;
  appearance: AppearanceRow | null;
};
type RefRow = { id: string; handle: string; name: string; avatarId: string | null };
type PersonRow = RefRow & {
  bio: string; isPrivate: boolean; relation: Relation; visible: boolean;
  bottles: number; followers: number; following: number; preview: BottleRow[];
};
type PostRow = {
  companions?: RefRow[];
  joint?: boolean;
  id: string; author: RefRow; bottle: BottleRow; title: string; comment: string; location: string | null; date: string;
  /** The place in parts. Without `exact`, `lat` and `lon` unless the author shares exactly where. */
  region: string | null; exact: string | null; lat: number | null; lon: number | null;
  publishedAt: string; rating: number | null; photoIds: string[]; likes: number; liked: boolean; saved: boolean; comments: number;
};
type CommentRow = { id: string; author: RefRow; text: string; createdAt: string; mine: boolean };
type ActivityRow = {
  id: string; kind: Activity['kind']; at: string; person: RefRow & Pick<Person, 'isPrivate' | 'relation'>; others: number | null; text: string | null;
  post: { id: string; title: string; photoId: string | null; bottle: BottleRow | null } | null;
};
type Row<T> = T & { cursor: string };

/** A bottle and a memory as their owner stores them, with the private parts. `revision`: the one on the server, null if new. */
export type OwnBottle = {
  id: string; name: string; producer: string | null; edition: string | null; vintage: string | null; volume: number | null;
  abv: number | null; category: Category | null; origin: string | null; shape: GeometryFamily['shape'] | null; added_on: string;
  appearance: AppearanceRow | null; revision: number | null; change: string | null;
};
export type OwnMemory = {
  id: string; bottle_id: string; title: string; comment: string; date: string; region: string; exact: string; rating: number | null;
  /** The point on the map: both or neither. */
  lat: number | null; lon: number | null;
  audience: Audience | null; precision: Precision | null; revision: number | null; change: string | null;
  /** The revision that last changed its sharing; 0 if never shared. */
  shared_revision?: number; published_at?: string | null;
};
export type PhotoKind = 'whole' | 'front' | 'back' | 'memory';
/** That a bottle or a memory has a photo, or no longer has it. */
export type PhotoRow = { item_id: string; id: string; kind: PhotoKind; position: number; removed: boolean };
export type OwnCollection = {
  owner: string; bottles: OwnBottle[]; memories: OwnMemory[]; favorites: string[]; photos: PhotoRow[];
  /** Ids of deleted bottles and memories. */
  removed: string[];
  /** Images that something refers to and are not stored. */
  missing: string[];
};

export class ServerError extends Error {
  code?: string;
  status?: number;
  constructor(message: string, code?: string, status?: number) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

export const cleanHandle = (handle: string) => handle.trim().replace(/^@/, '').toLowerCase();
const filePath = (owner: string, id: string) => `${owner}/${id}`;
export const isId = (value: string) => /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(value);

/** A smaller copy for the server. Drawing it again also leaves out any metadata. The original stays on this device. */
async function shrinkImage(blob: Blob, side: number): Promise<Blob> {
  const image = await createImageBitmap(blob);
  try {
    const scale = Math.min(1, side / Math.max(image.width, image.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    const context = canvas.getContext('2d', { alpha: false });
    if (!context) throw new Error('Canvas unavailable');
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return await new Promise((resolve, reject) => canvas.toBlob(
      (result) => result ? resolve(result) : reject(new Error('Image encoding failed')), 'image/jpeg', 0.75));
  } finally { image.close(); }
}
/** Long side in pixels. The originals of a bottle only have to let its owner recognise it and read its labels on another device. */
export const imageSide = { memory: 1280, whole: 800, front: 1024, back: 1024, label: 640, avatar: 512 };

type Point = [number, number];
const triangle = ([ax, ay]: Point, [bx, by]: Point, [cx, cy]: Point) => Math.abs((bx - ax) * (cy - ay) - (cx - ax) * (by - ay)) / 2;
const area = (line: Point[]) => Math.abs(line.reduce((sum, [x, y], i) => sum + x * line[(i + 1) % line.length][1] - line[(i + 1) % line.length][0] * y, 0)) / 2;
/** Up to 4 outlines, the largest, of up to 96 points: those that change the shape the least are left out. As in private.is_outline. */
function cleanOutline(outline: unknown, fraction: (value: number) => number): Point[][] | undefined {
  if (!Array.isArray(outline)) return undefined;
  const lines = outline.flatMap((line): Point[][] => {
    if (!Array.isArray(line)) return [];
    const points = line.filter((point) => Array.isArray(point) && point.length === 2 && point.every(Number.isFinite)).map(([x, y]): Point => [fraction(x), fraction(y)]);
    while (points.length > 96) {
      const sizes = points.map((point, i) => triangle(points.at(i - 1)!, point, points[(i + 1) % points.length]));
      points.splice(sizes.indexOf(Math.min(...sizes)), 1);
    }
    return area(points) > 0 ? [points] : [];
  });
  const largest = [...lines].sort((a, b) => area(b) - area(a)).slice(0, 4);
  return lines.length ? lines.filter((line) => largest.includes(line)) : undefined;
}

/** Keeps the parts the database accepts, so a doubtful reading never stops the bottle from being saved. */
export function cleanAppearance({ profile, glass, capsule, capsuleFrom, ...labels }: Appearance): AppearanceRow | undefined {
  const fraction = (value: number) => Math.round(Math.min(1, Math.max(0, value)) * 10000) / 10000;
  const color = (value?: string) => value && /^#[0-9a-f]{6}$/i.test(value) ? value.toLowerCase() : undefined;
  const result: AppearanceRow = { glass: color(glass), capsule: color(capsule) };
  if (Number.isFinite(capsuleFrom)) result.capsuleFrom = fraction(capsuleFrom!);
  const points = profile?.filter((point) => point.every(Number.isFinite)) ?? [];
  if (points.length > 1) {
    const count = Math.min(64, points.length);
    result.profile = Array.from({ length: count }, (_, index) => {
      const [height, radius] = points[Math.round(index * (points.length - 1) / (count - 1))];
      return [fraction(height), fraction(radius)];
    });
  }
  for (const side of labelSides) {
    const label = labels[side];
    if (!label || ![label.bottom, label.top, label.width].every(Number.isFinite)) continue;
    const outline = cleanOutline(label.outline, fraction);
    const place = { id: label.id, bottom: fraction(label.bottom), top: fraction(label.top), width: fraction(label.width), ...(outline && { outline }) };
    if (place.bottom < place.top) result[side] = place;
  }
  return Object.values(result).some((value) => value !== undefined) ? result : undefined;
}

/** Storage answers 400 to almost everything and puts the real status inside. 0: no answer. */
const storageStatus = (error: object) => Number(('statusCode' in error && error.statusCode) || ('status' in error && error.status) || 0);

/** Like publicPlace, which is what the same post shows without a server. */
function toPlace({ region, exact, lat, lon }: Pick<PostRow, 'region' | 'exact' | 'lat' | 'lon'>): PublicPlace | undefined {
  const point = pointOf({ lat, lon });
  return region || exact || point ? { ...(region && { region }), ...(exact && { exact }), ...(point && { point }) } : undefined;
}
export const pointOf = ({ lat, lon }: { lat: number | null; lon: number | null }): MapPoint | undefined => lat == null || lon == null ? undefined : { lat, lon };

/** The server as one person sees it. Every call says who, and fails with 'other_person' if by then it is somebody else. */
export function createServer(client: SupabaseClient, me: string, shrink = shrinkImage, links = linksOf(me)) {
  const labels = new Map<string, Promise<Blob | undefined>>();

  async function call<T>(name: string, args: Record<string, unknown> = {}): Promise<T> {
    const { data, error, status } = await client.rpc(name, { ...args, me });
    if (error) throw new ServerError(error.message, error.code, status);
    return data as T;
  }

  /** Temporary addresses for private photos, asked for together and reused while valid. */
  async function sign(paths: string[]) {
    const missing = [...new Set(paths)].filter((path) => !links.get(path));
    if (missing.length) {
      const { data, error } = await client.storage.from('photos').createSignedUrls(missing, linkSeconds);
      if (error) throw new ServerError(error.message);
      const until = Date.now() + linkSeconds * 800;
      links.add(data.flatMap(({ path, signedUrl }) => path && signedUrl ? [[path, { url: signedUrl, until }]] : []));
    }
    return (path: string) => links.get(path);
  }

  /** A label never changes under the same id. Without it the bottle is still drawn, only plainer. */
  function readLabel(path: string) {
    let label = labels.get(path);
    if (!label) {
      label = client.storage.from('labels').download(path).then(({ data }) => data ?? undefined, () => undefined);
      labels.set(path, label);
      void label.then((blob) => { if (!blob) labels.delete(path); });
    }
    return label;
  }

  async function toView(row: BottleRow, owner: string): Promise<BottleView> {
    const productId = `${row.id}-product`, editionId = `${row.id}-edition`, variantId = `${row.id}-variant`;
    const geometry = row.shape ? { id: `family-${row.shape}`, shape: row.shape } : undefined;
    let appearance: Appearance | undefined;
    if (row.appearance) {
      const { label: _, backLabel: __, ...rest } = row.appearance;
      const labels = await Promise.all(labelSides.map(async (side) => {
        const label = row.appearance![side], blob = label && await readLabel(filePath(owner, label.id));
        return blob ? { [side]: { ...label, blob } } : {};
      }));
      appearance = Object.assign(rest, ...labels) as Appearance;
    }
    return {
      product: { id: productId, name: row.name, producer: row.producer ?? undefined, category: row.category ?? undefined, origin: row.origin ?? undefined },
      edition: { id: editionId, productId, name: row.edition ?? undefined, vintage: row.vintage ?? undefined },
      variant: { id: variantId, editionId, geometryId: geometry?.id, volume: row.volume ?? undefined, abv: row.abv ?? undefined },
      bottle: { id: row.id, variantId, addedAt: row.addedOn, appearance },
      geometry,
    };
  }
  const toViews = (rows: BottleRow[], owner: string) => Promise.all(rows.map((row) => toView(row, owner)));

  const avatarPaths = (people: RefRow[]) => people.flatMap(({ id, avatarId }) => avatarId ? [filePath(id, avatarId)] : []);

  function toRef({ id, handle, name, avatarId }: RefRow, link: (path: string) => string | undefined): PersonRef {
    return { id, handle, name, avatar: avatarId ? link(filePath(id, avatarId)) : undefined };
  }

  async function toPeople(rows: PersonRow[]): Promise<Person[]> {
    const link = await sign(avatarPaths(rows));
    return Promise.all(rows.map(async (row) => ({
      ...toRef(row, link), bio: row.bio || undefined, isPrivate: row.isPrivate, relation: row.relation, visible: row.visible,
      bottles: row.bottles, followers: row.followers, following: row.following, preview: await toViews(row.preview, row.id),
    })));
  }

  async function toPosts(rows: PostRow[]): Promise<Post[]> {
    const link = await sign([...avatarPaths(rows.map(({ author }) => author)),
      ...rows.flatMap(({ author, photoIds }) => photoIds.map((id) => filePath(author.id, id)))]);
    return Promise.all(rows.map(async (row) => ({
      id: row.id, author: toRef(row.author, link), bottle: await toView(row.bottle, row.author.id), title: row.title, comment: row.comment,
      location: row.location ?? undefined, where: toPlace(row), date: row.date, publishedAt: row.publishedAt, rating: row.rating ?? undefined,
      photos: row.photoIds.flatMap((id) => link(filePath(row.author.id, id)) ?? []),
      companions: row.companions?.map((row) => toRef(row, link)), joint: row.joint,
      likes: row.likes, liked: row.liked, saved: row.saved, comments: row.comments,
    })));
  }

  async function toComments(rows: CommentRow[]): Promise<PostComment[]> {
    const link = await sign(avatarPaths(rows.map(({ author }) => author)));
    return rows.map(({ id, author, text, createdAt, mine }) => ({ id, author: toRef(author, link), text, createdAt, mine }));
  }

  async function toActivity(rows: ActivityRow[]): Promise<Activity[]> {
    const link = await sign([...avatarPaths(rows.map(({ person }) => person)), ...rows.flatMap(({ post }) => post?.photoId ? [filePath(me, post.photoId)] : [])]);
    return Promise.all(rows.map(async ({ id, kind, at, person, others, text, post }) => ({
      id, kind, at, person: { ...toRef(person, link), isPrivate: person.isPrivate, relation: person.relation }, others: others ?? 0, text: text ?? '',
      post: post && {
        id: post.id, title: post.title, picture: post.photoId ? link(filePath(me, post.photoId)) : undefined,
        bottle: post.bottle ? await toView(post.bottle, me) : undefined,
      },
    }) as Activity));
  }

  async function page<R, T>(name: string, args: Record<string, unknown>, convert: (rows: R[]) => Promise<T[]>): Promise<Page<T>> {
    const rows = await call<Row<R>[]>(name, args);
    const items = rows.slice(0, pageSize);
    return { items: await convert(items), next: rows.length > pageSize ? items[pageSize - 1].cursor : undefined };
  }

  async function onePerson(row: PersonRow | null) {
    return row ? (await toPeople([row]))[0] : undefined;
  }

  async function upload(bucket: Bucket, path: string, image: Blob) {
    const { error } = await client.storage.from(bucket).upload(path, image, { contentType: 'image/jpeg', cacheControl: '31536000' });
    // The same image already arrived in an earlier attempt.
    if (error && storageStatus(error) !== 409) throw new ServerError(error.message, undefined, storageStatus(error));
  }

  async function removeFiles(unused: boolean) {
    const files = await call<{ bucket: Bucket; path: string }[]>('my_files', { unused });
    for (const bucket of ['photos', 'labels'] as const) {
      const paths = files.filter((file) => file.bucket === bucket).map(({ path }) => path);
      for (let start = 0; start < paths.length; start += 500) {
        const { error } = await client.storage.from(bucket).remove(paths.slice(start, start + 500));
        if (error) throw new ServerError(error.message);
      }
    }
  }

  /** undefined: signed in, but still without a name and a handle. */
  async function profile() { return onePerson(await call('my_profile')); }

  async function withHandle(work: Promise<PersonRow>) {
    try { return (await onePerson(await work))!; }
    catch (error) {
      if (error instanceof ServerError && error.message === 'handle_taken') throw new HandleTakenError();
      throw error;
    }
  }

  const social: SocialApi = {
    async me() {
      const person = await profile();
      if (!person) throw new ServerError('no_profile');
      return person;
    },
    async updateMe({ name, handle, bio, avatar, isPrivate }) {
      const changes: Record<string, unknown> = {};
      if (name !== undefined) changes.name = name.trim();
      if (handle !== undefined) changes.handle = cleanHandle(handle);
      if (bio !== undefined) changes.bio = bio.trim();
      if (isPrivate !== undefined) changes.isPrivate = isPrivate;
      if (avatar === null) changes.avatarId = null;
      if (avatar instanceof Blob) {
        const avatarId = crypto.randomUUID();
        await upload('photos', filePath(me, avatarId), await shrink(avatar, imageSide.avatar));
        changes.avatarId = avatarId;
      }
      return withHandle(call('update_profile', { changes }));
    },

    feed: (after) => page('get_feed', { after }, toPosts),
    async post(id) {
      const row = isId(id) ? await call<PostRow | null>('get_post', { post: id }) : null;
      return row ? (await toPosts([row]))[0] : undefined;
    },
    saved: (after) => page('get_saved', { after }, toPosts),

    async person(handle) { return onePerson(await call('get_person', { handle: handle.replace(/^@/, '') })); },
    posts: (person, after) => page('get_posts', { person, after }, toPosts),
    async cellar(person) { return toViews(await call('get_cellar', { person }), person); },
    async favorites(person) { return toViews(await call('get_favorites', { person }), person); },
    async setFavorites(bottles) { await call('set_favorites', { bottles }); },
    followers: (person, after) => page('get_followers', { person, after }, toPeople),
    following: (person, after) => page('get_following', { person, after }, toPeople),

    searchPeople: (query, after) => page('search_people', { query: query.trim().replace(/^@/, ''), after }, toPeople),
    searchBottles: (query, after) => page('search_bottles', { query, after }, async (rows: { bottle: BottleRow; owner: RefRow }[]) => {
      const link = await sign(avatarPaths(rows.map(({ owner }) => owner)));
      return Promise.all(rows.map(async ({ bottle, owner }) => ({ bottle: await toView(bottle, owner.id), owner: toRef(owner, link) })));
    }),

    follow: (person) => call('follow_person', { person }),
    async unfollow(person) { await call('unfollow_person', { person }); },
    async requests() { return toPeople(await call('get_requests')); },
    async answerRequest(person, accept) { await call('answer_request', { person, accept }); },
    async mutuals(query) {
      const rows = await call<RefRow[]>('get_mutuals', { query: cleanHandle(query) });
      const link = await sign(avatarPaths(rows));
      return rows.map((row) => toRef(row, link));
    },
    inviteTaster: (memory, person, request) => call('invite_taster', { memory, person, request }),
    async invitations() {
      const rows = await call<{ id: string; person: RefRow; bottle: BottleRow; revision: number }[]>('get_invitations');
      const link = await sign(avatarPaths(rows.map(({ person }) => person)));
      return Promise.all(rows.map(async ({ id, person, bottle, revision }) => ({
        id, person: toRef(person, link), revision,
        // Fetch the two crops only on acceptance, even for a long list of invitations.
        bottle: await toView({ ...bottle, appearance: null }, person.id),
        labels: { label: bottle.appearance?.label?.id, backLabel: bottle.appearance?.backLabel?.id },
      })));
    },
    async answerInvitation(invitation, accept) {
      const labels: Record<string, { source: string; id: string }> = {};
      const answer = () => call<string | null>('answer_invitation', { invitation: invitation.id, accept, labels,
        bottle: invitation.bottle.bottle.id, revision: String(invitation.revision) });
      // Repeated answers and an existing drawing need no copies at all.
      try { return await answer(); }
      catch (error) {
        if (!accept || !(error instanceof ServerError) || error.message !== 'label_missing') throw error;
      }
      for (const side of labelSides) {
        const source = invitation.labels[side];
        if (!source) continue;
        const blob = await readLabel(filePath(invitation.person.id, source));
        if (!blob) throw new ServerError('label_missing');
        const id = crypto.randomUUID();
        await upload('labels', filePath(me, id), blob);
        labels[side] = { source, id };
      }
      return answer();
    },
    async gathering(memory, withPhotos = true) {
      type Entry = { id: string; person: RefRow };
      type Member = Entry & Pick<PostRow, 'title' | 'comment' | 'date' | 'region' | 'exact' | 'lat' | 'lon' | 'rating' | 'photoIds'>;
      const row = await call<{ host: boolean; members: Member[]; pending: Entry[] } | null>('get_gathering', { memory });
      if (!row) return null;
      const link = await sign(avatarPaths([...row.members, ...row.pending].map(({ person }) => person)));
      const entry = ({ id, person }: Entry) => ({ id, person: toRef(person, link) });
      // Private group photos never enter the cache of signed post URLs. Storage checks membership on each request.
      const members = [];
      for (const member of row.members) {
        const photos: Blob[] = [];
        if (withPhotos) for (const id of member.photoIds) {
          const { data } = await client.storage.from('photos').download(filePath(member.person.id, id));
          if (data) photos.push(data);
        }
        members.push({ ...entry(member), title: member.title, date: member.date, comment: member.comment,
          where: toPlace(member), rating: member.rating ?? undefined, photos });
      }
      return { host: row.host, pending: row.pending.map(entry), members };
    },
    async removeTaster(memory, invitation) { await call('remove_taster', { memory, invitation }); },
    async leaveGathering(memory) { await call('leave_gathering', { memory }); },
    activity: (after) => page('get_activity', { after }, toActivity),
    news: () => call<News>('get_news'),
    async seeActivity(until) { await call('see_activity', { until }); },
    async block(person) { await call('block_person', { person }); links.forget(person); },
    async unblock(person) { await call('unblock_person', { person }); },
    async blocked() { return (await call<RefRow[]>('get_blocked')).map((row) => toRef(row, () => undefined)); },
    async report(target, reason) {
      await call('send_report', {
        reason, person: 'personId' in target ? target.personId : null,
        post: 'postId' in target ? target.postId : null, comment: 'commentId' in target ? target.commentId : null,
      });
    },

    async like(post, liked) { await call('set_like', { post, liked }); },
    async save(post, saved) { await call('set_saved', { post, saved }); },
    comments: (post, after) => page('get_comments', { post, after }, toComments),
    async addComment(post, body) { return (await toComments([await call('add_comment', { post, body })]))[0]; },
    async deleteComment(comment) { await call('delete_comment', { comment }); },
  };

  /** The user's own collection, for sync.ts. */
  const own = {
    async read() {
      const collection = await call<OwnCollection | null>('my_collection');
      if (!collection) throw new ServerError('no_profile');
      return collection;
    },
    /** Fails with 'stale' if it is not based on the latest revision. Another id: an identical bottle was already there. */
    save: (kind: 'bottle' | 'memory', item: OwnBottle | OwnMemory) => call<{ id: string; revision: number }>(`save_${kind}`, { [kind]: item }),
    /** A bottle that still has memories fails with 'stale'. */
    async remove(kind: 'bottle' | 'memory', id: string) { await call(`remove_${kind}`, { [kind]: id }); },
    async savePhotos(photos: PhotoRow[]) { await call('save_photos', { photos }); },
    async setFavorites(bottles: string[]) { await call('set_favorites', { bottles }); },
    /** false when the image cannot be read or the server refuses it. */
    async upload(bucket: Bucket, { id, blob }: Photo, kind: keyof typeof imageSide) {
      let small: Blob;
      try { small = await shrink(blob, imageSide[kind]); } catch { return false; }
      try { await upload(bucket, filePath(me, id), small); } catch (error) {
        if (error instanceof ServerError && (error.status === 403 || error.status === 413)) return false;
        throw error;
      }
      return true;
    },
    /** undefined when the file no longer exists. Fails if it could not be asked for. */
    async download(bucket: Bucket, id: string) {
      const { data, error } = await client.storage.from(bucket).download(filePath(me, id));
      if (data) return data;
      if (storageStatus(error) === 404) return undefined;
      throw new ServerError(error.message, undefined, storageStatus(error));
    },
  };

  return {
    social, own, profile,
    createProfile: (name: string, handle: string) => withHandle(call('create_profile', { name: name.trim(), handle: cleanHandle(handle) })),
    handleFree: (handle: string) => call<boolean>('handle_free', { handle: cleanHandle(handle) }),
    /** Frees the space of images no longer used by anything. */
    removeUnusedFiles: () => removeFiles(true),
    /** Permanent. Files first, because the database cannot delete them; if it is cut short, repeat it. */
    async deleteAccount() {
      await removeFiles(false);
      await call('delete_account');
    },
  };
}

async function connect() {
  if (!url || !key) throw new Error('No server configured');
  const { createClient } = await import('@supabase/supabase-js');
  // PKCE returns ?code= and leaves the hash, which this app uses for its routes, alone.
  const client = createClient(url, key, { auth: { flowType: 'pkce', storageKey } });
  let server: { person: string; api: ReturnType<typeof createServer> } | undefined;
  function check({ error }: { error: { message: string; code?: string; status?: number } | null }) {
    if (error) throw new ServerError(error.message, error.code, error.status);
  }
  const home = () => location.origin + location.pathname;
  return {
    as(person: string) {
      if (server?.person !== person) server = { person, api: createServer(client, person, shrinkImage, linksOf(person, localStorage, () => storedPerson() === person)) };
      return server.api;
    },
    /** Who is signed in, by id. Fails, instead of answering null, when an old session cannot be renewed for lack of connection. */
    async signedIn() {
      const { data, error } = await client.auth.getSession();
      if (error && (error.name === 'AuthRetryableFetchError' || !error.status)) check({ error });
      return data.session?.user.id ?? null;
    },
    /** Returns the function that stops listening. */
    onSignedIn(listener: (person: string | null) => void) {
      const { data } = client.auth.onAuthStateChange((_event, session) => {
        forgetLinks(session?.user.id ?? null);
        setTimeout(() => listener(session?.user.id ?? null));
      });
      return () => data.subscription.unsubscribe();
    },
    /** Creates the account the first time. The email carries a code only if the project's templates include it. */
    async sendCode(email: string) { check(await client.auth.signInWithOtp({ email, options: { emailRedirectTo: home() } })); },
    async enterCode(email: string, token: string) { check(await client.auth.verifyOtp({ email, token, type: 'email' })); },
    /** Leaves the page and comes back to it with ?code=. */
    async withGoogle() { check(await client.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: home() } })); },
    async signOut() {
      const { error } = await client.auth.signOut({ scope: 'local' });
      // Without connection the server is not told, but this device has forgotten the session, which is what matters.
      if (localStorage.getItem(storageKey) !== null) check({ error });
      forgetLinks(null);
    },
  };
}

export type Account = Awaited<ReturnType<typeof connect>>;
export type Server = ReturnType<typeof createServer>;
let account: Promise<Account> | undefined;

/** Loads the client the first time it is needed. Only call it when `hasServer` is true. */
export function openAccount(): Promise<Account> {
  account ??= connect().catch((error) => { account = undefined; throw error; });
  return account;
}

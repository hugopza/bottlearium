import type { BottleView } from '../model.ts';
import { bottleMetadata, bottleName, projectMemory } from '../model.ts';
import type { CollectionStore } from '../storage.ts';
import type { Activity, ActivityPost, Page, Person, PersonRef, Picture, Post, PostComment, ProfileChanges, Relation, SocialApi } from './api.ts';
import { HandleTakenError } from './errors.ts';
import { examplePeople, exampleReactions } from './examples.ts';
import type { ExamplePerson, ExamplePost } from './examples.ts';
import { normalize } from './format.ts';

// The social side without a server: the user's own collection, the fictional profiles and what the user does with them.
// Every count is the sum of those two; nothing is made up along the way.

const storageKey = 'bottlearium-social';
const pageSize = 12;
const meId = 'me';

type State = {
  me: { name: string; handle: string; bio: string; isPrivate: boolean; avatar?: string };
  following: string[];
  requested: string[];
  /** Answers to the people who asked to follow the user. */
  accepted: string[];
  declined: string[];
  blocked: string[];
  liked: string[];
  /** Newest last. */
  saved: string[];
  comments: { id: string; postId: string; text: string; createdAt: string }[];
  /** Activity up to then has been seen. */
  seenAt: string;
  reports: { target: Record<string, string>; reason: string; createdAt: string }[];
};

const initial: State = {
  me: { name: 'Tu', handle: 'convidat', bio: '', isPrivate: false },
  following: ['example-laia', 'example-marc', 'example-claudia'],
  requested: [], accepted: [], declined: [], blocked: [], liked: [], saved: [], comments: [], seenAt: '', reports: [],
};

/** A post with what is needed to decide who sees it. */
type Entry = { post: Post; authorId: string; isPublic: boolean };
type Collection = Awaited<ReturnType<CollectionStore['snapshot']>>;

const without = (list: string[], id: string) => list.filter((item) => item !== id);
const including = (list: string[], id: string) => [...without(list, id), id];
const latest = (bottles: BottleView[]) => [...bottles].sort((a, b) => b.bottle.addedAt.localeCompare(a.bottle.addedAt));

function page<T>(items: T[], idOf: (item: T) => string, after?: string): Page<T> {
  const start = after === undefined ? 0 : items.findIndex((item) => idOf(item) === after) + 1;
  if (after !== undefined && !start) return { items: [] };
  const shown = items.slice(start, start + pageSize);
  return { items: shown, next: start + pageSize < items.length ? idOf(shown[shown.length - 1]) : undefined };
}

async function toDataUrl(picture: Picture): Promise<string> {
  if (typeof picture === 'string') return picture;
  const bytes = new Uint8Array(await picture.arrayBuffer());
  let binary = '';
  for (let start = 0; start < bytes.length; start += 8192) binary += String.fromCharCode(...bytes.subarray(start, start + 8192));
  return `data:${picture.type || 'image/jpeg'};base64,${btoa(binary)}`;
}

export class LocalSocial implements SocialApi {
  private store: Pick<CollectionStore, 'snapshot' | 'setFavorites'>;
  private storage: Pick<Storage, 'getItem' | 'setItem'>;
  private people: ExamplePerson[];

  constructor(store: Pick<CollectionStore, 'snapshot' | 'setFavorites'>, storage: Pick<Storage, 'getItem' | 'setItem'> = localStorage, people = examplePeople) {
    this.store = store;
    this.storage = storage;
    this.people = people;
  }

  // Read every time, so two open tabs never undo each other.
  private read(): State {
    try {
      const saved = JSON.parse(this.storage.getItem(storageKey) ?? '{}') as Partial<State>;
      return { ...initial, ...saved, me: { ...initial.me, ...saved.me } };
    } catch { return structuredClone(initial); }
  }

  private change(update: (state: State) => Partial<State>) {
    const state = this.read();
    this.storage.setItem(storageKey, JSON.stringify({ ...state, ...update(state) }));
  }

  private find(state: State, personId: string) {
    return state.blocked.includes(personId) ? undefined : this.people.find(({ id }) => id === personId);
  }

  private canSee(state: State, person: ExamplePerson) {
    return !state.blocked.includes(person.id) && (!person.isPrivate || state.following.includes(person.id));
  }

  /** People who follow the given one. The user is not in the list. */
  private exampleFollowers(state: State, personId: string) {
    return this.people.filter((person) => !state.blocked.includes(person.id) && (personId === meId
      ? !state.declined.includes(person.id) && (person.toUser === 'follower' || state.accepted.includes(person.id))
      : person.follows.includes(personId)));
  }

  private meRef(state: State): PersonRef {
    const { name, handle, avatar } = state.me;
    return { id: meId, name, handle, avatar };
  }

  private ref({ id, handle, name }: ExamplePerson): PersonRef {
    return { id, handle, name, example: true };
  }

  private toMe(state: State, { bottles }: Collection): Person {
    const favorites = this.ownFavorites(bottles);
    return {
      ...this.meRef(state), bio: state.me.bio, isPrivate: state.me.isPrivate, relation: 'self', visible: true,
      bottles: bottles.length, followers: this.exampleFollowers(state, meId).length,
      following: state.following.filter((id) => this.find(state, id)).length,
      preview: [...favorites, ...latest(bottles).filter((view) => !favorites.includes(view))].slice(0, 3),
    };
  }

  private toPerson(state: State, person: ExamplePerson): Person {
    const visible = this.canSee(state, person);
    const favorites = this.favoritesOf(person);
    return {
      ...this.ref(person), bio: visible ? person.bio : undefined, isPrivate: Boolean(person.isPrivate), visible,
      relation: state.following.includes(person.id) ? 'following' : state.requested.includes(person.id) ? 'requested' : 'none',
      bottles: person.bottles.length,
      followers: this.exampleFollowers(state, person.id).length + Number(state.following.includes(person.id)),
      following: person.follows.filter((id) => this.find(state, id)).length + Number(person.toUser === 'follower' || state.accepted.includes(person.id)),
      preview: visible ? [...favorites, ...latest(person.bottles).filter((view) => !favorites.includes(view))].slice(0, 3) : [],
    };
  }

  private ownFavorites(bottles: BottleView[]) {
    return bottles.filter(({ bottle }) => bottle.favorite !== undefined)
      .sort((a, b) => a.bottle.favorite! - b.bottle.favorite!);
  }

  private favoritesOf(person: ExamplePerson) {
    return person.favorites.flatMap((id) => person.bottles.find(({ bottle }) => bottle.id === id) ?? []);
  }

  private exampleEntry(state: State, person: ExamplePerson, source: ExamplePost): Entry {
    const { id, title, comment, date, rating, place, precision, publishedAt, photos } = source;
    const { location, where } = projectMemory({ id, bottleId: '', title, comment, date, rating, place, photos: [] }, precision);
    return {
      authorId: person.id, isPublic: !person.isPrivate && source.audience === 'public',
      post: {
        id, author: this.ref(person), bottle: person.bottles[source.bottle], title, comment, location, where, date, rating, publishedAt, photos,
        ...this.reactions(state, id, publishedAt, source),
      },
    };
  }

  /** What the example followers have left on a post of the user, by now. */
  private received(state: State, { memoryId, publishedAt }: Pick<Collection['publications'][number], 'memoryId' | 'publishedAt'>) {
    const { likes, comments } = exampleReactions[memoryId] ?? { likes: [], comments: [] };
    const followers = new Set(this.exampleFollowers(state, meId).map(({ id }) => id));
    const arrived = <T extends { by: string; after: number }>(list: T[]) => list
      .map((item) => ({ ...item, at: new Date(Date.parse(publishedAt) + item.after * 60_000).toISOString() }))
      .filter(({ by, at }) => followers.has(by) && Date.parse(at) <= Date.now());
    return { likes: arrived(likes), comments: arrived(comments) };
  }

  private reactions(state: State, id: string, publishedAt: string, source: Pick<ExamplePost, 'likes' | 'comments'>) {
    const liked = state.liked.includes(id);
    const likes = source.likes.filter((person) => !state.blocked.includes(person)).length;
    const comments = source.comments.filter(({ by }) => !state.blocked.includes(by)).length;
    return {
      liked, likes: likes + Number(liked), saved: state.saved.includes(id),
      comments: comments + this.ownComments(state, id, publishedAt).length,
    };
  }

  // A post withdrawn and shared again starts without its old conversation.
  private ownComments(state: State, postId: string, publishedAt: string) {
    return state.comments.filter((comment) => comment.postId === postId && comment.createdAt >= publishedAt);
  }

  /** Every post the user may see, newest first. */
  private entries(state: State, { bottles, publications }: Collection): Entry[] {
    const own = publications.flatMap(({ id, memoryId, bottleId, publishedAt, sharing, content }): Entry[] => {
      const bottle = bottles.find((view) => view.bottle.id === bottleId);
      if (!bottle) return [];
      const { title, comment, date, rating, location, where, photos } = content;
      const { likes, comments } = this.received(state, { memoryId, publishedAt });
      return [{
        authorId: meId, isPublic: sharing.audience === 'public',
        post: {
          id, author: this.meRef(state), bottle, title, comment, date, rating, location, where, publishedAt,
          photos: photos.map(({ blob }) => blob), ...this.reactions(state, id, publishedAt, { likes: likes.map(({ by }) => by), comments }),
        },
      }];
    });
    const others = this.people.filter((person) => this.canSee(state, person)).flatMap((person) => person.posts
      .map((source) => this.exampleEntry(state, person, source))
      .filter(({ isPublic }) => isPublic || state.following.includes(person.id)));
    return [...own, ...others].sort((a, b) => b.post.publishedAt.localeCompare(a.post.publishedAt) || a.post.id.localeCompare(b.post.id));
  }

  private async visiblePosts(filter: (entry: Entry, state: State) => boolean) {
    const collection = await this.store.snapshot();
    const state = this.read();
    return this.entries(state, collection).filter((entry) => filter(entry, state)).map(({ post }) => post);
  }

  async me() {
    const collection = await this.store.snapshot();
    return this.toMe(this.read(), collection);
  }

  async updateMe({ avatar, handle, ...changes }: ProfileChanges) {
    if (handle !== undefined && this.people.some((person) => person.handle === handle)) throw new HandleTakenError();
    const picture = avatar ? await toDataUrl(avatar) : undefined;
    this.change((state) => {
      const me = { ...state.me, ...changes, ...(handle !== undefined && { handle }) };
      if (avatar !== undefined) me.avatar = picture;
      return { me };
    });
    return this.me();
  }

  async feed(after?: string) {
    const posts = await this.visiblePosts(({ authorId }, { following }) => authorId === meId || following.includes(authorId));
    return page(posts, ({ id }) => id, after);
  }

  async post(id: string) {
    return (await this.visiblePosts(({ post }) => post.id === id))[0];
  }

  async saved(after?: string) {
    const { saved } = this.read();
    const posts = await this.visiblePosts(({ post }) => post.saved);
    return page(posts.sort((a, b) => saved.indexOf(b.id) - saved.indexOf(a.id)), ({ id }) => id, after);
  }

  async person(handle: string) {
    const state = this.read();
    if (handle === state.me.handle) return this.me();
    const person = this.people.find((entry) => entry.handle === handle && !state.blocked.includes(entry.id));
    return person && this.toPerson(state, person);
  }

  async posts(personId: string, after?: string) {
    return page(await this.visiblePosts(({ authorId }) => authorId === personId), ({ id }) => id, after);
  }

  async cellar(personId: string) {
    if (personId === meId) return (await this.store.snapshot()).bottles;
    const state = this.read();
    const person = this.find(state, personId);
    return person && this.canSee(state, person) ? person.bottles : [];
  }

  async favorites(personId: string) {
    if (personId === meId) return this.ownFavorites((await this.store.snapshot()).bottles);
    const state = this.read();
    const person = this.find(state, personId);
    return person && this.canSee(state, person) ? this.favoritesOf(person) : [];
  }

  setFavorites(bottleIds: string[]) {
    return this.store.setFavorites(bottleIds);
  }

  async followers(personId: string, after?: string) {
    const collection = await this.store.snapshot();
    const state = this.read();
    const person = this.find(state, personId);
    if (personId !== meId && !(person && this.canSee(state, person))) return { items: [] };
    const people = this.exampleFollowers(state, personId).map((entry) => this.toPerson(state, entry));
    if (person && state.following.includes(personId)) people.unshift(this.toMe(state, collection));
    return page(people, ({ id }) => id, after);
  }

  async following(personId: string, after?: string) {
    const collection = await this.store.snapshot();
    const state = this.read();
    const person = this.find(state, personId);
    if (personId !== meId && !(person && this.canSee(state, person))) return { items: [] };
    const people = (person ? person.follows : state.following)
      .flatMap((id) => this.find(state, id) ?? []).map((entry) => this.toPerson(state, entry));
    if (person && (person.toUser === 'follower' || state.accepted.includes(personId)) && !state.declined.includes(personId)) {
      people.unshift(this.toMe(state, collection));
    }
    return page(people, ({ id }) => id, after);
  }

  async searchPeople(query: string, after?: string) {
    const state = this.read();
    const text = normalize(query).replace(/^@/, '');
    const people = this.people.filter((person) => this.find(state, person.id) && normalize(`${person.name} ${person.handle}`).includes(text));
    return page(people.map((person) => this.toPerson(state, person)), ({ id }) => id, after);
  }

  async searchBottles(query: string, after?: string) {
    const { bottles } = await this.store.snapshot();
    const state = this.read();
    const text = normalize(query);
    const all = [
      ...bottles.map((bottle) => ({ bottle, owner: this.meRef(state) })),
      ...this.people.filter((person) => this.canSee(state, person))
        .flatMap((person) => person.bottles.map((bottle) => ({ bottle, owner: this.ref(person) }))),
    ];
    return page(all.filter(({ bottle }) => normalize([bottleName(bottle), bottle.product.producer, bottleMetadata(bottle)].join(' ')).includes(text)),
      ({ bottle }) => bottle.bottle.id, after);
  }

  async follow(personId: string): Promise<Relation> {
    const person = this.find(this.read(), personId);
    if (!person) throw new Error('Person not available');
    let relation: Relation = 'following';
    this.change((state) => {
      if (state.following.includes(personId)) return {};
      if (!person.isPrivate) return { following: including(state.following, personId) };
      relation = 'requested';
      return { requested: including(state.requested, personId) };
    });
    return relation;
  }

  async unfollow(personId: string) {
    this.change((state) => ({ following: without(state.following, personId), requested: without(state.requested, personId) }));
  }

  async requests() {
    const state = this.read();
    if (!state.me.isPrivate) return [];
    return this.people.filter(({ id, toUser }) => toUser === 'request' && this.find(state, id)
      && !state.accepted.includes(id) && !state.declined.includes(id)).map((person) => this.toPerson(state, person));
  }

  async answerRequest(personId: string, accept: boolean) {
    this.change((state) => accept ? { accepted: including(state.accepted, personId) } : { declined: including(state.declined, personId) });
  }

  private async allActivity(): Promise<Activity[]> {
    const { bottles, publications } = await this.store.snapshot();
    const state = this.read();
    const refOf = (id: string) => this.ref(this.people.find((person) => person.id === id)!);
    const onPosts = publications.flatMap((publication): Activity[] => {
      const bottle = bottles.find((view) => view.bottle.id === publication.bottleId);
      if (!bottle) return [];
      const { id, content: { title, photos } } = publication;
      const post: ActivityPost = { id, title: title || bottleName(bottle), picture: photos[0]?.blob, bottle: photos.length ? undefined : bottle };
      const { likes, comments } = this.received(state, publication);
      const [last] = [...likes].sort((a, b) => b.at.localeCompare(a.at));
      return [
        ...(last ? [{ id: `like-${id}`, kind: 'like' as const, at: last.at, person: refOf(last.by), others: likes.length - 1, post }] : []),
        ...comments.map(({ by, text, at }, index) => ({ id: `comment-${id}-${index}`, kind: 'comment' as const, at, person: refOf(by), text, post })),
      ];
    });
    const follows = this.exampleFollowers(state, meId).map((person): Activity => {
      const { isPrivate, relation } = this.toPerson(state, person);
      return { id: `follow-${person.id}`, kind: 'follow', at: person.toUserAt ?? '', person: { ...this.ref(person), isPrivate, relation } };
    });
    return [...onPosts, ...follows].sort((a, b) => b.at.localeCompare(a.at) || a.id.localeCompare(b.id));
  }

  async activity(after?: string) {
    return page(await this.allActivity(), ({ id }) => id, after);
  }

  async news() {
    const [activity, requests] = await Promise.all([this.allActivity(), this.requests()]);
    const { seenAt } = this.read();
    return { requests: requests.length, activity: activity.filter(({ at }) => at > seenAt).length };
  }

  async seeActivity(until: string) {
    this.change(({ seenAt }) => ({ seenAt: until > seenAt ? until : seenAt }));
  }

  async unblock(personId: string) {
    this.change((state) => ({ blocked: without(state.blocked, personId) }));
  }

  async blocked() {
    return this.read().blocked.flatMap((id) => this.people.find((person) => person.id === id) ?? []).map((person) => this.ref(person)).reverse();
  }

  async block(personId: string) {
    this.change((state) => ({
      blocked: including(state.blocked, personId), following: without(state.following, personId),
      requested: without(state.requested, personId), accepted: without(state.accepted, personId),
    }));
  }

  async report(target: { personId: string } | { postId: string } | { commentId: string }, reason: string) {
    this.change((state) => ({ reports: [...state.reports, { target, reason, createdAt: new Date().toISOString() }] }));
  }

  async like(postId: string, liked: boolean) {
    this.change((state) => ({ liked: liked ? including(state.liked, postId) : without(state.liked, postId) }));
  }

  async save(postId: string, saved: boolean) {
    this.change((state) => ({ saved: saved ? including(state.saved, postId) : without(state.saved, postId) }));
  }

  async comments(postId: string, after?: string) {
    const post = await this.post(postId);
    if (!post) return { items: [] };
    const publication = (await this.store.snapshot()).publications.find(({ id }) => id === postId);
    const state = this.read();
    const source = publication ? this.received(state, publication) : this.people.flatMap((person) => person.posts).find(({ id }) => id === postId);
    const comments: PostComment[] = [
      ...(source?.comments ?? []).flatMap(({ by, text, at }, index) => {
        const author = this.find(state, by);
        return author ? [{ id: `${postId}-comment-${index}`, author: this.ref(author), text, createdAt: at, mine: false }] : [];
      }),
      ...this.ownComments(state, postId, post.publishedAt)
        .map(({ id, text, createdAt }) => ({ id, author: this.meRef(state), text, createdAt, mine: true })),
    ];
    return page(comments.sort((a, b) => a.createdAt.localeCompare(b.createdAt)), ({ id }) => id, after);
  }

  async addComment(postId: string, text: string) {
    if (!await this.post(postId)) throw new Error('Post not available');
    const comment = { id: crypto.randomUUID(), postId, text: text.trim(), createdAt: new Date().toISOString() };
    this.change((state) => ({ comments: [...state.comments, comment] }));
    return { id: comment.id, author: this.meRef(this.read()), text: comment.text, createdAt: comment.createdAt, mine: true };
  }

  async deleteComment(commentId: string) {
    this.change((state) => ({ comments: state.comments.filter(({ id }) => id !== commentId) }));
  }
}

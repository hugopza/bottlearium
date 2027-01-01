import type { BottleView } from '../model.ts';
import type { PublicPlace } from '../place/place.ts';

// What the screens need from the social side. The browser version and the server version both implement SocialApi.

/** A photo kept on this device, or the address of one on the server. */
export type Picture = Blob | string;

/** 'requested': waiting for a private profile to accept. */
export type Relation = 'self' | 'none' | 'requested' | 'following';

export type PersonRef = { id: string; handle: string; name: string; avatar?: Picture; example?: boolean };

export type Person = PersonRef & {
  bio?: string;
  isPrivate: boolean;
  relation: Relation;
  /** false when the profile is private and not followed: only the name and the counts are shown. */
  visible: boolean;
  bottles: number;
  followers: number;
  following: number;
  /** A few bottles to recognise the collection at a glance: favourites first, in their order, then the latest. */
  preview: BottleView[];
};

export type Post = {
  id: string;
  author: PersonRef;
  companions?: PersonRef[];
  /** One post of them all: it is also on the profiles of the companions. */
  joint?: boolean;
  bottle: BottleView;
  title: string;
  comment: string;
  /** Already reduced to the precision the author chose. */
  location?: string;
  /** The same in parts, for the map. The point only comes with the precision 'exact'. */
  where?: PublicPlace;
  /** Day of the memory, YYYY-MM-DD. */
  date: string;
  publishedAt: string;
  rating?: number;
  photos: Picture[];
  likes: number;
  liked: boolean;
  saved: boolean;
  comments: number;
};

export type PostComment = { id: string; author: PersonRef; text: string; createdAt: string; mine: boolean };

/** Something others did around the user. `at` is the time of the latest, when there are several together. */
export type Activity = { id: string; at: string } & (
  | { kind: 'like'; person: PersonRef; others: number; post: ActivityPost }
  | { kind: 'comment'; person: PersonRef; text: string; post: ActivityPost }
  | { kind: 'follow'; person: PersonRef & Pick<Person, 'isPrivate' | 'relation'> }
  | { kind: 'accepted'; person: PersonRef }
);
/** Enough to recognise the post: its photo or, without one, its bottle. */
export type ActivityPost = { id: string; title: string; picture?: Picture; bottle?: BottleView };
/** How many people wait for an answer and how much activity is unseen. 100 means more than 99. */
export type News = { requests: number; activity: number; invitations?: number };

export type Invitation = {
  id: string; person: PersonRef; bottle: BottleView; revision: number;
  labels: Partial<Record<'label' | 'backLabel', string>>;
};
export type Contribution = {
  id: string; person: PersonRef; title: string; comment: string; date: string;
  where?: PublicPlace; rating?: number; photos: Picture[];
};
export type Gathering = {
  host: boolean; members: Contribution[]; pending: { id: string; person: PersonRef }[];
};

export type Page<T> = { items: T[]; next?: string };

export type ProfileChanges = { name?: string; handle?: string; bio?: string; avatar?: Picture | null; isPrivate?: boolean };

export interface SocialApi {
  me(): Promise<Person>;
  updateMe(changes: ProfileChanges): Promise<Person>;

  /** Own posts and those of the people followed, newest first. */
  feed(after?: string): Promise<Page<Post>>;
  post(id: string): Promise<Post | undefined>;
  saved(after?: string): Promise<Page<Post>>;

  person(handle: string): Promise<Person | undefined>;
  posts(personId: string, after?: string): Promise<Page<Post>>;
  /** The whole collection, for the list and the 3D cellar. Empty when the profile is not visible. */
  cellar(personId: string): Promise<BottleView[]>;
  /** Bottles the person marked as favourites, in the order they chose. Empty when the profile is not visible. */
  favorites(personId: string): Promise<BottleView[]>;
  /** Replaces the user's own favourites. The order is the order on the shelf. */
  setFavorites(bottleIds: string[]): Promise<void>;
  followers(personId: string, after?: string): Promise<Page<Person>>;
  following(personId: string, after?: string): Promise<Page<Person>>;

  searchPeople(query: string, after?: string): Promise<Page<Person>>;
  searchBottles(query: string, after?: string): Promise<Page<{ bottle: BottleView; owner: PersonRef }>>;

  follow(personId: string): Promise<Relation>;
  unfollow(personId: string): Promise<void>;
  requests(): Promise<Person[]>;
  answerRequest(personId: string, accept: boolean): Promise<void>;
  /** Available only with an account. Each participant edits an ordinary memory of their own. */
  mutuals?(query: string): Promise<PersonRef[]>;
  inviteTaster?(memory: string, person: string, request: string): Promise<string>;
  invitations?(): Promise<Invitation[]>;
  answerInvitation?(invitation: Invitation, accept: boolean): Promise<string | null>;
  gathering?(memory: string, withPhotos?: boolean): Promise<Gathering | null>;
  removeTaster?(memory: string, invitation: string): Promise<void>;
  leaveGathering?(memory: string): Promise<void>;
  /** Likes (together for each post), comments, new followers and accepted requests, newest first. Never the user's own. */
  activity(after?: string): Promise<Page<Activity>>;
  news(): Promise<News>;
  /** Everything up to that `at` has been seen. */
  seeActivity(until: string): Promise<void>;
  block(personId: string): Promise<void>;
  /** The follows ended by the block do not come back. */
  unblock(personId: string): Promise<void>;
  /** People the user has blocked, latest first. Without pictures. */
  blocked(): Promise<PersonRef[]>;
  report(target: { personId: string } | { postId: string } | { commentId: string }, reason: string): Promise<void>;

  like(postId: string, liked: boolean): Promise<void>;
  save(postId: string, saved: boolean): Promise<void>;
  comments(postId: string, after?: string): Promise<Page<PostComment>>;
  addComment(postId: string, text: string): Promise<PostComment>;
  deleteComment(commentId: string): Promise<void>;
}

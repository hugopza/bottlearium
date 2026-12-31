import type { Person, SocialApi } from './api.ts';
import { HandleTakenError } from './errors.ts';
import { cleanHandle, codeRefused, hasServer, mayBeSignedIn, openAccount, redirectFailed, ServerError, storedPerson } from './supabase.ts';
import type { Account, Server } from './supabase.ts';
import type { Base } from './sync.ts';

// Who is using the app, without any interface. Entering and signing up are the same steps, and there are no passwords.
// Each person has a collection of their own on this device (openBase in sync.ts), and so has nobody. Entering, leaving or changing
// person is opening another one: whenever the state changes, open that of `person()`. Nothing here deletes any of them.

export type SessionState =
  | { status: 'loading' }
  /** No server configured: the app works only on this device. */
  | { status: 'local' }
  /** With a problem when coming back from Google without having entered. */
  | { status: 'signedOut'; problem?: Problem }
  /** There is a session, but no connection to check it. Try again with start(). */
  | { status: 'offline' }
  /** First time: ask for a name and a handle, then call createProfile. */
  | { status: 'newProfile' }
  | { status: 'signedIn'; person: Person };

export type Problem =
  /** Wrong or expired: the server does not say which. */
  | 'badCode'
  | 'tooManyAttempts'
  | 'offline'
  | 'badEmail'
  /** The email service included with Supabase only writes to members of the project. */
  | 'emailNotAllowed'
  /** Cancelled, or Google is not set up in the project. */
  | 'googleFailed'
  | 'badName'
  | 'badHandle'
  | 'handleTaken'
  /** Another person is signed in by now, and nothing was done. The state is already theirs. */
  | 'otherPerson'
  /** The account was deleted, perhaps from another device, or by a request whose answer was lost. */
  | 'noProfile'
  | 'unknown';

export class SessionError extends Error {
  problem: Problem;
  constructor(problem: Problem, cause?: unknown) {
    super(problem, { cause });
    this.problem = problem;
  }
}

const problems: Record<string, Problem> = {
  otp_expired: 'badCode', over_email_send_rate_limit: 'tooManyAttempts', over_request_rate_limit: 'tooManyAttempts',
  email_address_invalid: 'badEmail', validation_failed: 'badEmail', email_address_not_authorized: 'emailNotAllowed',
};

function toProblem(error: unknown): SessionError {
  if (error instanceof SessionError) return error;
  if (error instanceof HandleTakenError) return new SessionError('handleTaken', error);
  if (error instanceof ServerError) {
    if (error.message === 'no_profile') return new SessionError('noProfile', error);
    const known = problems[error.code ?? ''];
    if (known) return new SessionError(known, error);
    if (error.status === 429) return new SessionError('tooManyAttempts', error);
    if (error.status === 0 || (error.status ?? 0) >= 502) return new SessionError('offline', error);
  }
  // A failed download of the client itself, and requests outside the calls above.
  if (/fetch|network|load failed/i.test(String(error))) return new SessionError('offline', error);
  return new SessionError('unknown', error);
}

const isHandle = (handle: string) => /^[a-z0-9_.]{3,30}$/.test(handle);

export type Device = {
  hasServer: boolean;
  mayBeSignedIn: () => boolean;
  redirectFailed: () => boolean;
  codeRefused: () => boolean;
  openAccount: () => Promise<Account>;
  storedPerson: () => string | null;
};

export function createSession(device: Device) {
  let state: SessionState = { status: 'loading' };
  /** Who the state is about, by id. */
  let who: string | null = null;
  let listening = false;
  let latest = 0;
  const listeners = new Set<() => void>();

  function set(next: SessionState, person: string | null = null) {
    state = next;
    who = person;
    for (const listener of listeners) listener();
  }

  async function attempt<T>(work: (account: Account) => Promise<T>): Promise<T> {
    try { return await work(await device.openAccount()); }
    catch (error) {
      if (error instanceof ServerError && error.message === 'other_person') {
        await read();
        throw new SessionError('otherPerson', error);
      }
      throw toProblem(error);
    }
  }

  /** For the person on the screen, whoever is signed in by now. */
  async function mine<T>(work: (server: Server) => Promise<T>) {
    if (state.status !== 'signedIn') throw new SessionError('unknown');
    const { id } = state.person;
    return attempt((account) => work(account.as(id)));
  }

  /** Reads who is signed in. An answer that arrives late never replaces a newer one. */
  async function read() {
    const turn = ++latest;
    let next: SessionState, id: string | null = null;
    try {
      next = await attempt(async (account) => {
        if (!listening) {
          listening = true;
          // Another tab signed in or out or changed the person, or the session was ended from the server.
          account.onSignedIn((id) => { if (state.status !== 'loading' && id !== who) void read(); });
        }
        id = await account.signedIn();
        if (!id) return { status: 'signedOut' };
        const person = await account.as(id).profile();
        return person ? { status: 'signedIn', person } : { status: 'newProfile' };
      });
    } catch { next = { status: 'offline' }; id = device.storedPerson(); }
    if (turn === latest) set(next, id);
  }

  /** The server said that this person, and nobody else, has no account now. */
  const isGone = (person: string) => state.status === 'newProfile' && who === person && device.storedPerson() === person;

  return {
    isGone,
    // Both ready for useSyncExternalStore.
    getState: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },

    /** Call it once on opening the app, and again to retry when offline. Loads the client only if someone may be signed in. */
    async start() {
      if (!device.hasServer) set({ status: 'local' });
      else if (!device.mayBeSignedIn()) set({ status: 'signedOut' });
      else {
        const failed = device.redirectFailed();
        await read();
        // Offline it may still be good.
        const refused = state.status !== 'offline' && device.codeRefused();
        if ((failed || refused) && state.status === 'signedOut') set({ status: 'signedOut', problem: 'googleFailed' });
      }
    },

    /** Emails a code of 6 digits, for new and known people alike. Another can be asked for after a minute. */
    async sendCode(email: string) {
      const address = email.trim();
      if (!/^\S+@\S+\.\S+$/.test(address)) throw new SessionError('badEmail');
      await attempt((account) => account.sendCode(address));
    },
    async enterCode(email: string, code: string) {
      const digits = code.replace(/\s/g, '');
      if (!/^\d{6,10}$/.test(digits)) throw new SessionError('badCode');
      await attempt((account) => account.enterCode(email.trim(), digits));
      await read();
    },
    /** Leaves the page. On return, start() finishes the job. */
    async withGoogle() {
      try { await attempt((account) => account.withGoogle()); }
      catch (error) { throw (error as SessionError).problem === 'offline' ? error : new SessionError('googleFailed', error); }
    },

    /** For a check while typing. createProfile checks again. */
    async checkHandle(handle: string): Promise<'free' | 'taken' | 'invalid'> {
      if (!isHandle(cleanHandle(handle))) return 'invalid';
      return await attempt((account) => account.as(who ?? '').handleFree(handle)) ? 'free' : 'taken';
    },
    /** The profile starts private. */
    async createProfile(name: string, handle: string) {
      const length = [...name.trim()].length;
      if (!length || length > 60) throw new SessionError('badName');
      if (!isHandle(cleanHandle(handle))) throw new SessionError('badHandle');
      const person = await attempt((account) => account.as(who ?? '').createProfile(name, handle));
      latest += 1;
      set({ status: 'signedIn', person }, person.id);
    },
    /** After updateMe, so that the whole app shows the change. */
    setPerson(person: Person) { if (person.id === who) set({ status: 'signedIn', person }, who); },

    /** Whose collection to open, by id: openBase(person()). Null for that of nobody. */
    person: () => state.status === 'signedIn' || state.status === 'offline' ? who : null,
    /** The network of the person on the screen. */
    social: () => mine(async (server) => server.social),
    /** One call to that network, which also notices that somebody else is signed in by now. */
    ask: <T>(work: (api: SocialApi) => Promise<T>) => mine((server) => work(server.social)),
    /** Brings a collection and its account together (see sync.ts). On opening, after each change, and on recovering the connection. */
    sync: (base: Base, onProgress?: (done: number, total: number) => void) => attempt((account) => base.sync(account.as(base.person ?? '').own, onProgress)),

    /** Deletes from the server the files of photos that were removed. */
    tidy: (base: Base) => attempt((account) => account.as(base.person ?? '').removeUnusedFiles()),

    /** Before deleting the account with a copy: brings all of it here. Returns the photos that have no place in the collection. */
    async bringAll(base: Base) {
      return attempt(async (account) => {
        const { own } = account.as(base.person ?? '');
        await base.sync(own);
        return base.photosElsewhere(own);
      });
    },

    /** Leaves everything on this device as it is. */
    async signOut() {
      await attempt((account) => account.signOut());
      latest += 1;
      set({ status: 'signedOut' });
    },
    /**
     * Deletes everything that `person` has on the server, for good, and refuses if the session is of anybody else, or of nobody. If
     * it fails halfway, repeat it. `confirmed` is called as soon as it is done: from
     * then on nobody can enter the collection of that person on this device, so note it to be removed (leaving.ts). Offer before to
     * keep a copy, with bringAll and keepAll (sync.ts).
     */
    async deleteAccount(person: string, confirmed?: () => void) {
      if (who !== person) throw new SessionError('otherPerson');
      if (!isGone(person)) try { await mine((server) => server.deleteAccount()); } catch (error) {
        // An earlier attempt did it, although its answer was lost.
        if (!(error instanceof SessionError && error.problem === 'noProfile')) throw error;
      }
      confirmed?.();
      await attempt((account) => account.signOut());
      latest += 1;
      set({ status: 'signedOut' });
    },
  };
}

export type AccountSession = ReturnType<typeof createSession>;

/** The session of this browser. */
export function browserSession() {
  return createSession({ hasServer, mayBeSignedIn, redirectFailed, codeRefused, openAccount, storedPerson });
}

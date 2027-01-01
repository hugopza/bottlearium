// A connection to a local database that comes back by itself: iOS cuts them while the app is behind, for example to choose a
// photo, and from then on nothing could be read or saved until the page was loaded again.

const cut = (error: unknown) => error instanceof DOMException && (['InvalidStateError', 'UnknownError'].includes(error.name) || /connection|closing/i.test(error.message));

export class Connection {
  private database: IDBDatabase;
  /** Closed on purpose, here or because the database is being deleted. */
  private ended = false;

  constructor(database: IDBDatabase) {
    this.database = this.watch(database);
  }

  private watch(database: IDBDatabase) {
    database.onversionchange = () => this.close();
    return database;
  }

  close() {
    this.ended = true;
    this.database.close();
  }

  private async reopen() {
    const before = this.database, { name } = before;
    before.close();
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      const opening = indexedDB.open(name);
      // It was deleted meanwhile: it must not come back empty.
      opening.onupgradeneeded = () => opening.transaction!.abort();
      opening.onsuccess = () => resolve(opening.result);
      opening.onerror = () => reject(opening.error);
    });
    // Two that failed together: the last one to arrive stays.
    if (this.database !== before) this.database.close();
    this.database = this.watch(database);
    if (this.ended) database.close();
  }

  private async once<T>(names: string[], mode: IDBTransactionMode, work: (transaction: IDBTransaction) => T | Promise<T>) {
    const transaction = this.database.transaction(names, mode);
    const done = new Promise<void>((resolve, reject) => {
      transaction.oncomplete = () => resolve();
      transaction.onabort = () => reject(transaction.error ?? new Error('Transaction aborted'));
    });
    try {
      const [result] = await Promise.all([work(transaction), done]);
      return result;
    } catch (error) {
      let ending = true;
      try { transaction.abort(); } catch { ending = false; /* The transaction already ended. */ }
      if (ending) await done.catch(() => {});
      throw error;
    }
  }

  /** Everything or nothing. `work` may run twice, so it only writes through its transaction. */
  async transact<T>(names: string[], mode: IDBTransactionMode, work: (transaction: IDBTransaction) => T | Promise<T>): Promise<T> {
    try { return await this.once(names, mode, work); } catch (error) {
      if (this.ended || !cut(error)) throw error;
      await this.reopen();
      return this.once(names, mode, work);
    }
  }
}

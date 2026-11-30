// Storage: IndexedDB, one record per page+container (regions), plus per-page history and
// picked containers. If IndexedDB is unavailable, everything falls back to localStorage.
const DB = "anno";
const STORE = "records";

export const createStorage = (pageKey) => {
  const cache = new Map();      // "kind|id" -> data
  const pending = new Map();    // "kind|id" -> record waiting to be written
  let db = null;
  let timer = 0;
  let frozen = false;
  const recordKey = (kind, id) => `${pageKey}|${kind}|${id}`;
  const clone = (v) => JSON.parse(JSON.stringify(v));
  const regionPrefix = `anno:${pageKey}|`;
  const fallbackKey = (kind, id) =>
    kind === "regions" ? `${regionPrefix}${id}` : kind === "layer" ? `anno:layer:${pageKey}|${id}` : `anno:${kind}:${pageKey}`;

  const open = () => new Promise((resolve) => {
    let settled = false;
    const done = (v) => { if (!settled) { settled = true; resolve(v); } };
    try {
      const req = indexedDB.open(DB, 1);
      req.onupgradeneeded = () => {
        const store = req.result.createObjectStore(STORE, { keyPath: "key" });
        store.createIndex("page", "page");
      };
      req.onsuccess = () => done(req.result);
      req.onerror = () => done(null);
      req.onblocked = () => done(null);
      setTimeout(() => done(null), 2000);
    } catch {
      done(null);
    }
  });

  const init = async () => {
    db = await open();
    if (!db) return;
    try {
      const rows = await new Promise((resolve, reject) => {
        const req = db.transaction(STORE).objectStore(STORE).index("page").getAll(IDBKeyRange.only(pageKey));
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      for (const row of rows) cache.set(`${row.kind}|${row.id}`, row.data);
    } catch {
      db = null;
    }
  };

  const flush = () => {
    clearTimeout(timer);
    timer = 0;
    if (!db || !pending.size || frozen) return;
    const rows = [...pending.values()];
    pending.clear();
    try {
      const tx = db.transaction(STORE, "readwrite");
      const store = tx.objectStore(STORE);
      rows.forEach((row) => store.put(row));
    } catch {}
  };

  return {
    init,
    flush,
    get mode() { return db ? "indexeddb" : "localstorage"; },
    get(kind, id) {
      const key = `${kind}|${id}`;
      if (cache.has(key)) return clone(cache.get(key));
      if (!db) {
        try {
          const value = JSON.parse(localStorage.getItem(fallbackKey(kind, id)));
          if (value !== null && value !== undefined) return value;
        } catch {}
      }
      return null;
    },
    // Returns false only when a localStorage fallback write failed (out of space).
    set(kind, id, data) {
      if (frozen) return true;
      const key = `${kind}|${id}`;
      const value = clone(data);
      cache.set(key, value);
      if (!db) {
        try { localStorage.setItem(fallbackKey(kind, id), JSON.stringify(value)); return true; } catch { return false; }
      }
      pending.set(key, { key: recordKey(kind, id), page: pageKey, kind, id, data: value, updated: Date.now() });
      clearTimeout(timer);
      timer = setTimeout(flush, 150);
      return true;
    },
    // Forget everything saved for this page (used to reset an example).
    async clearPage() {
      frozen = true;
      clearTimeout(timer);
      pending.clear();
      cache.clear();
      try {
        const doomed = [];
        for (let i = 0; i < localStorage.length; i++) {
          const k = localStorage.key(i);
          if (k.startsWith(regionPrefix) || k.startsWith(`anno:layer:${pageKey}|`) || k === fallbackKey("history", "") || k === fallbackKey("containers", "")) doomed.push(k);
        }
        doomed.forEach((k) => localStorage.removeItem(k));
      } catch {}
      if (!db) return;
      await new Promise((resolve) => {
        const tx = db.transaction(STORE, "readwrite");
        const req = tx.objectStore(STORE).index("page").openCursor(IDBKeyRange.only(pageKey));
        req.onsuccess = () => {
          const cursor = req.result;
          if (cursor) { cursor.delete(); cursor.continue(); }
        };
        tx.oncomplete = tx.onerror = tx.onabort = () => resolve();
      });
    },
  };
};

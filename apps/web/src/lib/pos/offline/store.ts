// A tiny key-value store for the register's offline data. IndexedDB in the
// browser (survives a crash or a closed tab); an in-memory map in tests.

export interface KV {
  get<T>(key: string): Promise<T | undefined>;
  set<T>(key: string, value: T): Promise<void>;
  del(key: string): Promise<void>;
  /** Every entry whose key starts with `prefix`. */
  entries<T>(prefix: string): Promise<Array<[string, T]>>;
}

export function memoryKV(): KV {
  const map = new Map<string, unknown>();
  return {
    get: async <T,>(k: string) => structuredClone(map.get(k)) as T | undefined,
    set: async (k, v) => void map.set(k, structuredClone(v)),
    del: async (k) => void map.delete(k),
    entries: async <T,>(prefix: string) =>
      [...map.entries()].filter(([k]) => k.startsWith(prefix)).map(([k, v]) => [k, structuredClone(v) as T]),
  };
}

const STORE = "kv";

function request<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

/** One IndexedDB database per signed-in restaurant, so two shops on one PC never mix. */
export function idbKV(scope: string): KV {
  let db: Promise<IDBDatabase> | null = null;
  const open = () =>
    (db ??= new Promise<IDBDatabase>((resolve, reject) => {
      const r = indexedDB.open(`snapdine-pos-${scope}`, 1);
      r.onupgradeneeded = () => r.result.createObjectStore(STORE);
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => {
        db = null;
        reject(r.error);
      };
    }));
  const tx = async (mode: IDBTransactionMode) => (await open()).transaction(STORE, mode).objectStore(STORE);
  return {
    get: async <T,>(k: string) => (await request((await tx("readonly")).get(k))) as T | undefined,
    set: async (k, v) => void (await request((await tx("readwrite")).put(v, k))),
    del: async (k) => void (await request((await tx("readwrite")).delete(k))),
    entries: async <T,>(prefix: string) => {
      const store = await tx("readonly");
      const range = IDBKeyRange.bound(prefix, `${prefix}\uffff`);
      const [keys, values] = await Promise.all([request(store.getAllKeys(range)), request(store.getAll(range))]);
      return keys.map((k, i) => [String(k), values[i] as T]);
    },
  };
}

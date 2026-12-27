/** One small key-value store in the browser. Callers decide what is safe to put in it. */
export function store(name: string) {
  let db: Promise<IDBDatabase> | null = null
  const open = () => db ??= new Promise<IDBDatabase>((ok, no) => { const r = indexedDB.open(name, 1); r.onupgradeneeded = () => r.result.createObjectStore('kv'); r.onsuccess = () => { r.result.onversionchange = () => { r.result.close(); db = null }; ok(r.result) }; r.onerror = () => { db = null; no(r.error) } })
  // Resolves when the change is committed, not merely asked for.
  const run = async <T>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>) => { const d = await open(); return new Promise<T>((ok, no) => { const t = d.transaction('kv', mode), r = f(t.objectStore('kv')); t.oncomplete = () => ok(r.result); t.onerror = t.onabort = () => no(t.error ?? r.error) }) }
  return { get: <T>(k: string) => run<T | undefined>('readonly', s => s.get(k)), set: (k: string, v: unknown) => run('readwrite', s => s.put(v, k)), del: (k: string) => run('readwrite', s => s.delete(k)), keys: () => run('readonly', s => s.getAllKeys()) as Promise<string[]> }
}

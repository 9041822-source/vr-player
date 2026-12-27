// Плеєр не зберігає медіа: вибраний файл грає через URL.createObjectURL.
// Тут перевірка цього факту та прибирання всього, що могло б опинитися у сховищах сайту.

export interface SiteStorage { databases: number; caches: number; opfs: number; bytes: number | null }

async function opfsNames(): Promise<string[]> {
  const names: string[] = [];
  const root = await navigator.storage.getDirectory();
  for await (const name of root.keys()) names.push(name);
  return names;
}

const orEmpty = async <T>(read: () => Promise<T[]>): Promise<T[]> => {
  try { return await read(); } catch { return []; } // цього сховища в браузері немає
};
const databaseNames = () => orEmpty(async () => (await indexedDB.databases()).flatMap((d) => d.name ?? []));
const cacheNames = () => orEmpty(() => caches.keys());

export async function inspectStorage(): Promise<SiteStorage> {
  const [databases, cached, files] = await Promise.all([databaseNames(), cacheNames(), orEmpty(opfsNames)]);
  let bytes: number | null = null;
  try { bytes = (await navigator.storage.estimate()).usage ?? null; } catch { /* не підтримується */ }
  return { databases: databases.length, caches: cached.length, opfs: files.length, bytes };
}

/** Налаштування форматів і звіт лежать у localStorage, їх не чіпаємо. */
export async function clearStorage(): Promise<void> {
  for (const name of await databaseNames()) {
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.deleteDatabase(name);
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error('база даних зайнята іншою вкладкою'));
    });
  }
  for (const name of await cacheNames()) await caches.delete(name);
  const files = await orEmpty(opfsNames);
  if (files.length) {
    const root = await navigator.storage.getDirectory();
    for (const name of files) await root.removeEntry(name, { recursive: true });
  }
}

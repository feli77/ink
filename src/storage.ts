/** Reads a localStorage entry, migrating from its legacy key when the current key is absent. */
export function readStorage(key: string, legacyKey: string): string | null {
  const value = localStorage.getItem(key);
  if (value !== null) return value;
  const legacy = localStorage.getItem(legacyKey);
  if (legacy === null) return null;
  try {
    localStorage.setItem(key, legacy);
    localStorage.removeItem(legacyKey);
  } catch { /* Migration write-back is optional when storage access is restricted. */ }
  return legacy;
}

interface BackgroundImage {
  name: string;
  blob: Blob;
}

async function backgroundRequest<T>(
  mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const database = await new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open('ink.assets', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('draft');
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = database.transaction('draft', mode);
      const request = run(transaction.objectStore('draft'));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    database.close();
  }
}

export function readBackgroundImage(): Promise<BackgroundImage | undefined> {
  return backgroundRequest('readonly', store => store.get('background'));
}

export async function saveBackgroundImage(image?: BackgroundImage): Promise<void> {
  if (image) await backgroundRequest('readwrite', store => store.put(image, 'background'));
  else await backgroundRequest('readwrite', store => store.delete('background'));
}

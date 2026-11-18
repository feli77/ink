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

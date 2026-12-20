type StorageKind = 'localStorage' | 'sessionStorage'

/**
 * Web Storage that never throws. Storage can be blocked (privacy settings, sandboxed iframes),
 * full, or missing entirely; the app must keep working with defaults in every case.
 */
export function readStorage(key: string, kind: StorageKind = 'localStorage'): string | null {
  try {
    return window[kind].getItem(key)
  } catch {
    return null
  }
}

export function writeStorage(key: string, value: string, kind: StorageKind = 'localStorage'): void {
  try {
    window[kind].setItem(key, value)
  } catch {
    // Best effort: the preference just won't survive a reload.
  }
}

export function removeStorage(key: string, kind: StorageKind = 'localStorage'): void {
  try {
    window[kind].removeItem(key)
  } catch {
    // Ignore, as above.
  }
}

/** Reads a JSON array of strings; anything else (or nothing) gives an empty list. */
export function readStringList(key: string, kind: StorageKind = 'localStorage'): string[] {
  const raw = readStorage(key, kind)
  if (raw === null) return []
  try {
    const value: unknown = JSON.parse(raw)
    return Array.isArray(value)
      ? value.filter((item): item is string => typeof item === 'string')
      : []
  } catch {
    return []
  }
}

export function writeStringList(
  key: string,
  list: readonly string[],
  kind: StorageKind = 'localStorage',
): void {
  writeStorage(key, JSON.stringify(list), kind)
}

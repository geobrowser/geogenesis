'use client';

import * as React from 'react';

/**
 * Minimal item contract required by any named Space user collection
 * (Travel Trips, Film Watchlists, Book Reading Lists, Music Playlists, Saved Places, etc.).
 */
export interface SpaceCollectionItemBase {
  readonly id: string;
  readonly spaceId: string;
  readonly name: string;
  readonly addedAt: string;
}

export interface SpaceCollection<TItem extends SpaceCollectionItemBase> {
  readonly id: string;
  readonly name: string;
  readonly dates?: string | null;
  readonly notes?: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly items: readonly TItem[];
}

export interface SpaceCollectionStore<TItem extends SpaceCollectionItemBase> {
  useCollections: () => readonly SpaceCollection<TItem>[];
  getSnapshot: () => readonly SpaceCollection<TItem>[];
  create: (params: {
    name: string;
    dates?: string;
    notes?: string;
    initialItem?: Omit<TItem, 'addedAt'>;
  }) => SpaceCollection<TItem>;
  update: (id: string, patch: { name?: string; dates?: string | null; notes?: string | null }) => void;
  remove: (id: string) => void;
  toggleItem: (collectionId: string, item: Omit<TItem, 'addedAt'>) => boolean;
  removeItem: (collectionId: string, itemId: string) => void;
  reset: () => void;
}

function canUseLocalStorage(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return typeof window.localStorage?.getItem === 'function' && typeof window.localStorage?.setItem === 'function';
  } catch {
    return false;
  }
}

function createId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * Factory for a reactive, SSR-safe, `localStorage`-persisted named collections store.
 * Lets any Space app stand up user-curated lists (Trips, Watchlists, Reading Lists, Playlists)
 * without duplicating store plumbing.
 */
export function createSpaceCollectionStore<TItem extends SpaceCollectionItemBase>(config: {
  storageKey: string;
  idPrefix: string;
}): SpaceCollectionStore<TItem> {
  const EMPTY: readonly SpaceCollection<TItem>[] = [];
  let cached: readonly SpaceCollection<TItem>[] = EMPTY;
  let hydrated = false;
  const listeners = new Set<() => void>();

  function emit() {
    for (const listener of listeners) listener();
  }

  function readFromStorage(): readonly SpaceCollection<TItem>[] {
    if (!canUseLocalStorage()) return cached;
    try {
      const raw = window.localStorage.getItem(config.storageKey);
      if (!raw) return EMPTY;
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return EMPTY;
      return parsed.filter(
        (entry): entry is SpaceCollection<TItem> =>
          Boolean(entry) &&
          typeof entry.id === 'string' &&
          typeof entry.name === 'string' &&
          Array.isArray(entry.items)
      );
    } catch {
      return EMPTY;
    }
  }

  function writeToStorage(next: readonly SpaceCollection<TItem>[]) {
    cached = next;
    hydrated = true;
    if (canUseLocalStorage()) {
      try {
        window.localStorage.setItem(config.storageKey, JSON.stringify(next));
      } catch {
        /* ignore quota / private-mode errors */
      }
    }
    emit();
  }

  function getSnapshot(): readonly SpaceCollection<TItem>[] {
    if (!hydrated && canUseLocalStorage()) {
      cached = readFromStorage();
      hydrated = true;
    }
    return cached;
  }

  function subscribe(listener: () => void): () => void {
    listeners.add(listener);
    if (typeof window === 'undefined') {
      return () => {
        listeners.delete(listener);
      };
    }
    const onStorage = (event: StorageEvent) => {
      if (event.key === config.storageKey) {
        cached = readFromStorage();
        hydrated = true;
        emit();
      }
    };
    window.addEventListener('storage', onStorage);
    return () => {
      listeners.delete(listener);
      window.removeEventListener('storage', onStorage);
    };
  }

  return {
    useCollections() {
      return React.useSyncExternalStore(subscribe, getSnapshot, () => EMPTY);
    },
    getSnapshot,
    create(params) {
      const trimmedName = params.name.trim();
      const now = new Date().toISOString();
      const initialItems: TItem[] = params.initialItem
        ? [{ ...params.initialItem, addedAt: now } as TItem]
        : [];
      const created: SpaceCollection<TItem> = {
        id: createId(config.idPrefix),
        name: trimmedName || 'Untitled list',
        dates: params.dates?.trim() || null,
        notes: params.notes?.trim() || null,
        createdAt: now,
        updatedAt: now,
        items: initialItems,
      };
      writeToStorage([created, ...getSnapshot()]);
      return created;
    },
    update(id, patch) {
      const now = new Date().toISOString();
      const next = getSnapshot().map(col => {
        if (col.id !== id) return col;
        return {
          ...col,
          name: patch.name !== undefined ? patch.name.trim() || col.name : col.name,
          dates: patch.dates !== undefined ? patch.dates?.trim() || null : col.dates,
          notes: patch.notes !== undefined ? patch.notes?.trim() || null : col.notes,
          updatedAt: now,
        };
      });
      writeToStorage(next);
    },
    remove(id) {
      writeToStorage(getSnapshot().filter(col => col.id !== id));
    },
    toggleItem(collectionId, item) {
      let added = false;
      const now = new Date().toISOString();
      const next = getSnapshot().map(col => {
        if (col.id !== collectionId) return col;
        const exists = col.items.some(existing => existing.id === item.id);
        if (exists) {
          added = false;
          return {
            ...col,
            updatedAt: now,
            items: col.items.filter(existing => existing.id !== item.id),
          };
        }
        added = true;
        return {
          ...col,
          updatedAt: now,
          items: [...col.items, { ...item, addedAt: now } as TItem],
        };
      });
      writeToStorage(next);
      return added;
    },
    removeItem(collectionId, itemId) {
      const now = new Date().toISOString();
      const next = getSnapshot().map(col => {
        if (col.id !== collectionId) return col;
        return {
          ...col,
          updatedAt: now,
          items: col.items.filter(existing => existing.id !== itemId),
        };
      });
      writeToStorage(next);
    },
    reset() {
      cached = EMPTY;
      hydrated = false;
      if (canUseLocalStorage()) {
        try {
          window.localStorage.removeItem(config.storageKey);
        } catch {
          /* ignore */
        }
      }
      emit();
    },
  };
}

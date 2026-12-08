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
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly items: readonly TItem[];
  /** The signed-in account (lowercase wallet) that made it; absent on collections made signed out or before tagging. */
  readonly owner?: string;
}

export interface SpaceCollectionStore<TItem extends SpaceCollectionItemBase> {
  useCollections: () => readonly SpaceCollection<TItem>[];
  getSnapshot: () => readonly SpaceCollection<TItem>[];
  /** `id` lets a caller name the collection up front (optimistic UI, imports); otherwise one is minted. */
  create: (params: {
    id?: string;
    name: string;
    initialItem?: Omit<TItem, 'addedAt'>;
    owner?: string;
  }) => SpaceCollection<TItem>;
  rename: (id: string, name: string) => void;
  remove: (id: string) => void;
  /** Adds the item unless the collection already holds it. */
  addItem: (collectionId: string, item: Omit<TItem, 'addedAt'>) => void;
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
      return parsed
        .filter(
          (entry): entry is SpaceCollection<TItem> =>
            Boolean(entry) &&
            typeof entry.id === 'string' &&
            typeof entry.name === 'string' &&
            Array.isArray(entry.items)
        )
        .map(entry => ({
          id: entry.id,
          name: entry.name,
          createdAt: entry.createdAt,
          updatedAt: entry.updatedAt,
          items: entry.items,
          ...(typeof entry.owner === 'string' ? { owner: entry.owner } : {}),
        }));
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
      const initialItems: TItem[] = params.initialItem ? [{ ...params.initialItem, addedAt: now } as TItem] : [];
      const created: SpaceCollection<TItem> = {
        id: params.id ?? createId(config.idPrefix),
        name: trimmedName || 'Untitled list',
        createdAt: now,
        updatedAt: now,
        items: initialItems,
        ...(params.owner ? { owner: params.owner.toLowerCase() } : {}),
      };
      writeToStorage([created, ...getSnapshot().filter(col => col.id !== created.id)]);
      return created;
    },
    rename(id, name) {
      const trimmed = name.trim();
      if (!trimmed) return;
      const now = new Date().toISOString();
      writeToStorage(getSnapshot().map(col => (col.id === id ? { ...col, name: trimmed, updatedAt: now } : col)));
    },
    remove(id) {
      writeToStorage(getSnapshot().filter(col => col.id !== id));
    },
    addItem(collectionId, item) {
      const now = new Date().toISOString();
      writeToStorage(
        getSnapshot().map(col => {
          if (col.id !== collectionId || col.items.some(existing => existing.id === item.id)) return col;
          return { ...col, updatedAt: now, items: [...col.items, { ...item, addedAt: now } as TItem] };
        })
      );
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

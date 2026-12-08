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
 * A `localStorage`-persisted store of named collections (in memory without storage). Reads storage
 * each time, so another tab's writes show; fields it does not know are kept as stored.
 */
export function createSpaceCollectionStore<TItem extends SpaceCollectionItemBase>(config: {
  storageKey: string;
  idPrefix: string;
}): SpaceCollectionStore<TItem> {
  const EMPTY: readonly SpaceCollection<TItem>[] = [];
  let memory: readonly SpaceCollection<TItem>[] = EMPTY;

  function getSnapshot(): readonly SpaceCollection<TItem>[] {
    if (!canUseLocalStorage()) return memory;
    try {
      const parsed: unknown = JSON.parse(window.localStorage.getItem(config.storageKey) ?? '[]');
      if (!Array.isArray(parsed)) return EMPTY;
      return parsed.filter(
        (entry): entry is SpaceCollection<TItem> =>
          Boolean(entry) && typeof entry.id === 'string' && typeof entry.name === 'string' && Array.isArray(entry.items)
      );
    } catch {
      return EMPTY;
    }
  }

  function writeToStorage(next: readonly SpaceCollection<TItem>[]) {
    memory = next;
    if (!canUseLocalStorage()) return;
    try {
      window.localStorage.setItem(config.storageKey, JSON.stringify(next));
    } catch {
      /* ignore quota / private-mode errors */
    }
  }

  return {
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
      memory = EMPTY;
      if (!canUseLocalStorage()) return;
      try {
        window.localStorage.removeItem(config.storageKey);
      } catch {
        /* ignore */
      }
    },
  };
}

'use client';

import * as React from 'react';

type Registry = Map<string, readonly string[]>;

const ShownClaimsContext = React.createContext<React.RefObject<Registry> | null>(null);

/** Holds the claims a page's sections list, for "Find claims" to tell which it found again. */
export function ShownClaimsProvider({ children }: { children: React.ReactNode }) {
  const registry = React.useRef<Registry>(new Map());
  return <ShownClaimsContext.Provider value={registry}>{children}</ShownClaimsContext.Provider>;
}

/** Tells the page which claims a section has loaded, every page of it and rows still publishing included. */
export function ShownClaims({ claims }: { claims: readonly { title: string }[] }) {
  const registry = React.useContext(ShownClaimsContext);
  const id = React.useId();
  React.useEffect(() => {
    const shown = registry?.current;
    shown?.set(
      id,
      claims.map(claim => claim.title)
    );
    return () => {
      shown?.delete(id);
    };
  }, [claims, id, registry]);
  return null;
}

/** A claim's name as compared with another's: case, spacing, quote style and end punctuation don't count. */
export const claimNameKey = (name: string) =>
  name
    .normalize('NFKC')
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[\s.!?]+$/, '')
    .toLowerCase();

/** Reads the keys of the claims shown now. For event handlers, not render. */
export function useReadShownClaims(): () => ReadonlySet<string> {
  const registry = React.useContext(ShownClaimsContext);
  return React.useCallback(() => new Set([...(registry?.current.values() ?? [])].flat().map(claimNameKey)), [registry]);
}

import { createContext, useContext } from 'react';

import type { Row } from '~/core/pages/geo';
import { type SpacePick, pickForRow } from '~/core/pages/runtime/provenance';
import type { Ref, Resolved } from '~/core/pages/runtime/refs';
import { emptyResolved } from '~/core/pages/runtime/refs';
import type { NewEntity } from '~/core/pages/runtime/schema';

export type PageContextValue = {
  resolved: Resolved;
  /** true while links are still resolving (render quiet skeletons, not errors) */
  loading: boolean;
  refs: Ref[];
  /** citation ref key -> its number (runtime/citations.ts) */
  refNumber: Map<string, number>;
  /** The page root, where popovers portal to. */
  root: HTMLElement | null;
  newEntities: Map<string, NewEntity>;
  /** The editor's preview: entities not in Geo yet show as draft chips. Readers see plain text. */
  draft: boolean;
  values: Record<string, number | null>;
  setValue: (name: string, v: number) => void;
  colors: Record<string, string>;
  /** Meter scale name -> total */
  scales: Record<string, number>;
  /** Spaces the page itself points at (links, facts, queries), with weights. Drives provenance. */
  pageSpaces: Map<string, number>;
  /** The page's single references block: which node renders it, plus what every Sources node asked for. */
  /** Paths of nodes whose image already appeared earlier on the page. */
  hideImage: Set<string>;
  refBlock: {
    path: string | null;
    title?: string;
    from: 'all' | 'claims' | 'rows' | null;
    relation: string;
    rows: Row[];
    items: { label: string; url?: string }[];
  };
  /** All query rows on the page, in tree order (for Sources). */
  pageRows: Row[];
};

export const PageContext = createContext<PageContextValue>({
  resolved: emptyResolved(),
  loading: false,
  refs: [],
  refNumber: new Map(),
  root: null,
  newEntities: new Map(),
  draft: false,
  values: {},
  setValue: () => {},
  colors: {},
  scales: {},
  pageSpaces: new Map(),
  hideImage: new Set(),
  refBlock: { path: null, from: null, relation: 'Sources', rows: [], items: [] },
  pageRows: [],
});

export const usePage = () => useContext(PageContext);

/** Which space to credit/link for an entity or claim row (see runtime/provenance.ts). */
export function usePick() {
  const { resolved, pageSpaces } = usePage();
  return (row: Row | null | undefined, explicit?: string): SpacePick =>
    row ? pickForRow(row, { explicit, resolved, pageSpaces }) : { others: [], reason: 'none' };
}

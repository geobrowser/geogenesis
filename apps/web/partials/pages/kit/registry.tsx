import { type ComponentType, Suspense, lazy } from 'react';

import { Split } from './Split';
import * as cards from './cards';
import { ChartSkeleton } from './chart-skeleton';
import * as data from './data';
import * as layout from './layout';
import * as links from './links';
import * as numbers from './numbers';

const LazyChart = lazy(() => import('./Chart'));
const LazyGraph = lazy(() => import('./Graph'));
// the vote controls and their account hooks load only on pages that ask for a vote
const LazyClaimVote = lazy(() => import('./ClaimVote'));

type AnyC = ComponentType<any>;
const withSuspense =
  (C: AnyC, h = 300): AnyC =>
  (p: Record<string, unknown>) => (
    <Suspense fallback={<div className="g-skeleton" style={{ height: (p.height as number) ?? h }} />}>
      <C {...p} />
    </Suspense>
  );

/** Component name (as used in PageNode.type) -> React component. Must match runtime/schema.ts. */
export const registry: Record<string, AnyC> = {
  Page: layout.Page,
  Band: layout.Band,
  Section: layout.Section,
  Columns: layout.Columns,
  Column: layout.Column,
  Grid: layout.Grid,
  Card: layout.Card,
  Tabs: layout.Tabs,
  Tab: layout.Tab,
  Callout: layout.Callout,
  Hero: layout.Hero,
  Divider: layout.Divider,
  Heading: layout.Heading,
  Text: layout.Text,
  Caption: layout.Caption,
  Note: layout.Note,
  Image: layout.Image,
  EntityLink: links.EntityLink,
  EntityChip: links.EntityChip,
  SpaceLink: links.SpaceLink,
  ClaimCite: links.ClaimCite,
  FactRef: links.FactRef,
  EntityCard: cards.EntityCard,
  SpaceCard: cards.SpaceCard,
  ClaimCard: cards.ClaimCard,
  ClaimVote: withSuspense(LazyClaimVote, 150),
  Split,
  FactCard: cards.FactCard,
  References: cards.References,
  Sources: cards.Sources,
  Stat: numbers.Stat,
  StatRow: numbers.StatRow,
  Meter: numbers.Meter,
  Input: numbers.Input,
  Choice: numbers.Choice,
  Table: data.Table,
  List: data.List,
  Chart: (p: any) => (
    <Suspense fallback={<ChartSkeleton {...p} rows={Array.isArray(p.data) ? p.data.length : undefined} />}>
      <LazyChart {...p} />
    </Suspense>
  ),
  Graph: withSuspense(LazyGraph, 520),
};

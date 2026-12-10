import type { Row } from './types';

/** Fixture datasets by name. FIXTURE DATA, NOT FROM GEO. */
export type FixtureData = Record<string, Row[]>;

let provided: FixtureData | null = null;

/**
 * Enables `fixture:` ids and fixture queries. Only tests and the dev fixture route call this; real pages
 * never have fixture data, and the validator rejects any fixture use there.
 */
export function provideFixtureData(data: FixtureData | null) {
  provided = data;
}

export function fixtureData(): FixtureData | null {
  return provided;
}

export function fixtureEntity(id: string): Row | undefined {
  for (const rows of Object.values(provided ?? {})) {
    const r = rows.find(x => x.id === id);
    if (r) return r;
  }
  return undefined;
}

export const FIXTURES_UNAVAILABLE =
  'Fixture data (`fixture:` ids and fixture queries) is test-only and cannot appear in a page. Link real Geo entities instead.';

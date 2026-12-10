/** A claim's stance toward other claims, from Supports / Opposes relations in both directions. */
import { normalizeId } from '../geo';
import type { ClaimInfo, EntityRef } from '../geo';

export type StanceCheck = {
  /** Targets (on the page, or `of`) this claim supports / opposes according to Geo. */
  supports: EntityRef[];
  opposes: EntityRef[];
  /** What Geo says the claim supports/opposes anywhere (for hints). */
  allSupports: EntityRef[];
  allOpposes: EntityRef[];
};

/**
 * A claim's supporting or opposing count: its own argument lists plus incoming Supports/Opposes and
 * quote evidence, deduplicated (ClaimInfo). Claim cards, cites and stance values all count with this.
 */
export function stanceCount(c: ClaimInfo, side: 'supporting' | 'opposing'): number {
  return c[side].length;
}

export function claimStance(c: ClaimInfo, targets: (ClaimInfo | null | undefined)[]): StanceCheck {
  const ts = targets.filter((t): t is ClaimInfo => !!t && t.id !== c.id);
  const has = (list: EntityRef[], id: string) => list.some(x => x.id === id);
  const supports = ts
    .filter(t => has(c.supports, t.id) || has(t.supporting, c.id))
    .map(t => ({ id: t.id, name: t.statement }));
  const opposes = ts
    .filter(t => has(c.opposes, t.id) || has(t.opposing, c.id))
    .map(t => ({ id: t.id, name: t.statement }));
  return { supports, opposes, allSupports: c.supports, allOpposes: c.opposes };
}

/** Problem with a declared stance, or null if Geo backs it. */
export function stanceProblem(
  declared: 'supports' | 'opposes',
  c: ClaimInfo,
  targets: (ClaimInfo | null | undefined)[],
  of?: string
): { level: 'error' | 'warning'; message: string } | null {
  const s = claimStance(c, targets);
  const same = declared === 'supports' ? s.supports : s.opposes;
  const opposite = declared === 'supports' ? s.opposes : s.supports;
  const q = (t: EntityRef) => `"${t.name}" ${t.id}`;
  const what = of ? `claim ${normalizeId(of) ?? of}` : 'any other claim on this page';
  if (same.length) return null;
  if (opposite.length)
    return {
      level: 'error',
      message: `stance "${declared}" is wrong: in Geo "${c.statement}" ${declared === 'supports' ? 'OPPOSES' : 'SUPPORTS'} ${opposite.map(q).join(', ')}. Use stance:"${declared === 'supports' ? 'opposes' : 'supports'}".`,
    };
  const elsewhere = [...s.allSupports.map(t => `supports ${q(t)}`), ...s.allOpposes.map(t => `opposes ${q(t)}`)];
  if (elsewhere.length)
    return {
      level: 'error',
      message: `stance "${declared}" is not backed by Geo for ${what}. In Geo this claim ${elsewhere.slice(0, 3).join('; ')}. Set of:"<that claim id>" (and link it on the page), or drop stance.`,
    };
  return {
    level: 'error',
    message: `stance "${declared}" is not backed by Geo: "${c.statement}" has no Supports/Opposes relation to ${what}. Drop stance, or pick a claim from the motion's supporting/opposing lists (the claims whose Supports or Opposes relation points to it).`,
  };
}

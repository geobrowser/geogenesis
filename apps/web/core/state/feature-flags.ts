'use client';

import { useAtom, useAtomValue } from 'jotai';
import { atomWithStorage } from 'jotai/utils';

import { useAppHydrated } from '~/core/hooks/use-app-hydrated';

import { EXPLORE_REDESIGN_ENABLED_BY_DEFAULT } from './feature-flag-defaults';

export const featureFlagsStorageKey = 'geo:feature-flags';

export const featureFlagDefinitions = [
  {
    id: 'debateDebugging',
    label: 'Debate debugging',
    description: 'Show debate recording debug controls and the paused live-updates banner.',
    enabledByDefault: false,
  },
  {
    id: 'debateDeviceSwitchRecording',
    label: 'Debate recording: device switching experiment',
    description:
      'Record through canvas and Web Audio to follow device changes. Pending iPhone and background-tab validation (GEO-3404).',
    enabledByDefault: false,
  },
  {
    id: 'debateFormatSelector',
    label: 'Debate format selector',
    description: 'Allow the first matched debater to choose a format before accepting.',
    enabledByDefault: false,
  },
  {
    id: 'playbackDiagnostics',
    label: 'Playback diagnostics',
    description:
      'Pin a readout to the bottom of the screen showing, for every debate video on screen, whether play() was called and what happened to it. For autoplay faults that only happen on a real phone (GEO-2978).',
    enabledByDefault: false,
  },
  {
    id: 'debugDebatesPage',
    label: 'Debates debug tab per space',
    description: 'Enable per-space debate processing diagnostics.',
    enabledByDefault: false,
  },
  {
    id: 'previousDebateClaims',
    label: 'Claims from previous debate',
    description: 'Show claims extracted from the previous debate in the debate-again picker (GEO-3585).',
    enabledByDefault: false,
  },
  {
    id: 'exploreSidePanel',
    label: 'Explore side panel',
    description:
      'Bring back the right side panel on Explore — featured spaces and rankings, community calls, and the onboarding checklist. Off by default (GEO-2914).',
    // GEO-2914 hid the panel rather than deleting it, so this is off for everyone and the surface
    // it gates is still built, still fetched for, and one checkbox away from coming back.
    enabledByDefault: false,
  },
  {
    id: 'spaceHomepageSidePanel',
    label: 'Space homepage side panel',
    description:
      'Bring back the right side panel on space homepages: subspaces, daily activities and community calls. Off by default (GEO-3908).',
    // Hidden rather than deleted, as `exploreSidePanel` is: the panel is still built and the Community
    // tab still shows it. The header's first-paint width on the homepage routes follows this default
    // (`useIsSidebarSeedRoute` in space-chrome-gate.tsx), so turning it on for everyone needs no
    // other change.
    enabledByDefault: false,
  },
  {
    id: 'forYouFeed',
    label: 'For you feed',
    description:
      'Add a For you sort to Explore, built from the topics you follow, and open on it (GEO-3083). Needs the topic-ranked feed from gaia#983, which is on testnet only.',
    enabledByDefault: false,
  },
  {
    id: 'exploreRedesign',
    label: 'Explore redesign',
    description:
      'The redesigned Explore and claim page: left nav, category tabs, a feed that mixes debates, clips, claims and topics, the new cards, and the claim page with Supporting and Opposing tabs (GEO-3963).',
    // Off on preview and prod while the GEO-3963 PRs land; launch flips this default (in
    // feature-flag-defaults.ts, which the Explore document's preload reads too). Every surface of the
    // redesign reads this one flag, so the old Explore stays exactly as it is until then.
    enabledByDefault: EXPLORE_REDESIGN_ENABLED_BY_DEFAULT,
  },
  {
    id: 'lobbyHosting',
    label: 'Debate lobbies: hosting',
    description: 'Open a lobby or schedule one for later.',
    enabledByDefault: false,
  },
  {
    id: 'spaceCalls',
    label: 'Community calls',
    description:
      'Start, schedule and join a space’s calls, the Calls tab, agenda and reminders, recording and past calls on Explore. Needs geo-chat with space calls.',
    enabledByDefault: false,
  },
  {
    id: 'spaceChat',
    label: 'Space chat',
    description:
      'A Chat tab on every DAO space, readable signed out, with replies, reactions and mentions, and the same chat inside the space’s calls (GEO-3422). Needs geo-chat with space chat.',
    enabledByDefault: false,
  },
  {
    id: 'googleSignIn',
    label: 'Google sign-in',
    description:
      'Offer Google in every sign-in prompt (GEO-3139). Google redirects, so opted-in actions queued before signing in are restored on the return and carried out when a matching control is on screen. Google must also be enabled in the Privy dashboard.',
    enabledByDefault: false,
  },
  {
    id: 'bountiesTab',
    label: 'Bounties',
    description: 'Bounty board, space bounty tabs, and bounty detail surfaces. On by default; testnet only.',
    enabledByDefault: true,
  },
  {
    id: 'signInRecoveryAutoOpen',
    label: 'Reopen sign-in after a reload at the code step',
    description:
      'A page opened while an email code is outstanding from a page that is gone reopens sign-in, prefilled (GEO-3573). Turn off to stop the dialog opening by itself.',
    enabledByDefault: true,
  },
  {
    id: 'entityTemplatesV2',
    label: 'Entity templates v2',
    description:
      'Enable the redesigned Topic and Claim templates and register structured templates for News stories, Sources, Posts, and Events.',
    enabledByDefault: true,
  },
  {
    id: 'templateListRanking',
    label: 'Rank template lists',
    description:
      'Show the ranking control on template lists. Off until a ranking publishes to the graph (GEO-3835); it only saves to this browser.',
    enabledByDefault: false,
  },
] as const;

export type FeatureFlagId = (typeof featureFlagDefinitions)[number]['id'];
export type FeatureFlags = Record<FeatureFlagId, boolean>;
// Claims and debates shipped to everyone, so `questionsTab` (and `debatesTab`, the id it was
// renamed from) are no longer flags; nor is `peerAvailability`, since scheduling did too, nor
// `lobbyJoining`, since finding and joining lobbies did (GEO-3306), nor `debateVideo`, since video in
// the claim picker and lobbies did (GEO-3414), nor `ourSignInBox`, since every sign-in opens the box
// (GEO-3569), nor `googleCalendar` and `microsoftCalendar`, since connecting a calendar did
// (GEO-3598), nor `debateRankings`, since ranking on the Best debates block did (GEO-3591), nor
// `graphExplorer`, since the graph explorer's entry points did (GEO-3865). All of them are still sitting in browsers' stored flag objects; normalizing drops
// them on the next write rather than reading them back.
export type StoredFeatureFlags = Partial<
  Record<
    | FeatureFlagId
    | 'questionsTab'
    | 'debatesTab'
    | 'peerAvailability'
    | 'lobbyJoining'
    | 'debateVideo'
    | 'ourSignInBox'
    | 'googleCalendar'
    | 'microsoftCalendar'
    | 'debateRankings'
    | 'graphExplorer',
    boolean
  >
>;

/**
 * Both of these are derived from the definitions above rather than written out beside them.
 *
 * A flag used to be spelled three times in this file and five more across two test files, and the
 * copy that mattered most was the easiest to miss: `normalizeFeatureFlags` is what reads a flag
 * back out of storage, so an id absent from it is a flag that silently never persists. Adding one
 * is a single entry above now, and there is no second list to fall out of step with it.
 *
 * Deriving also keeps the retirement behaviour that has its own test: only ids the definitions
 * name are emitted, so `questionsTab` and `debatesTab` — still sitting in browsers that opened the
 * dialog before claims and debates shipped to everyone — are dropped on the next write.
 */
export const defaultFeatureFlags: FeatureFlags = Object.fromEntries(
  featureFlagDefinitions.map(definition => [definition.id, definition.enabledByDefault])
) as FeatureFlags;

export function normalizeFeatureFlags(flags: StoredFeatureFlags | null | undefined): FeatureFlags {
  return Object.fromEntries(
    featureFlagDefinitions.map(definition => [definition.id, flags?.[definition.id] ?? definition.enabledByDefault])
  ) as FeatureFlags;
}

/**
 * What to store after setting `id`: only the flags set away from their default, so a default that
 * later flips reaches every browser that did not override it. Rewrites an older, complete object.
 */
export function setFeatureFlagValue(
  flags: StoredFeatureFlags | null | undefined,
  id: FeatureFlagId,
  enabled: boolean
): StoredFeatureFlags {
  const next = { ...normalizeFeatureFlags(flags), [id]: enabled };
  return Object.fromEntries(
    featureFlagDefinitions
      .filter(definition => next[definition.id] !== definition.enabledByDefault)
      .map(definition => [definition.id, next[definition.id]])
  );
}

export const featureFlagsAtom = atomWithStorage<StoredFeatureFlags>(featureFlagsStorageKey, {}, undefined, {
  getOnInit: true,
});

/**
 * The default until the browser has hydrated, then whatever is stored.
 *
 * The atom is `getOnInit: true`, so on the client it reads `localStorage` during initialization —
 * before React's first render. The server has no `localStorage` and always renders the default. A
 * reader who has ever toggled a flag therefore gets a server tree and a first client tree that
 * disagree, and React resolves that by discarding the server HTML for the subtree: a hydration
 * mismatch, thrown by the one reader for whom the flag was doing something.
 *
 * Gated here rather than at each call site. None of the four consumers guarded, the gate is easy
 * to forget precisely because the default state looks fine, and the cost of forgetting lands on
 * whoever turned the flag on. The gate is app-wide (`useAppHydrated`), not per mount: a page a
 * client navigation mounts reads the stored flag on its first render, instead of drawing the
 * default for a frame and fetching for it (the claim page's old view, GEO-3999).
 *
 * The visible consequence is a flag's surface appearing one frame after the app hydrates rather
 * than in the server HTML. For a per-browser toggle that is the right trade; the alternative is a
 * mismatch.
 */
export function useFeatureFlag(id: FeatureFlagId) {
  const flags = useAtomValue(featureFlagsAtom);
  const hydrated = useAppHydrated();
  return hydrated ? normalizeFeatureFlags(flags)[id] : defaultFeatureFlags[id];
}

/**
 * A flag read that does not wait for hydration — for instrumentation, not for rendering.
 *
 * {@link useFeatureFlag} deliberately reports the default until the app has hydrated, which costs a
 * flag's surface one frame. That is the right trade for anything drawn on screen and the wrong one
 * for anything that has to be *installed* before the work it observes: a probe that arrives a frame
 * late reports nothing for the calls it missed, and "nothing" is indistinguishable from a real
 * negative. An instrument that can silently under-report is worse than no instrument, because it
 * answers confidently.
 *
 * Call this from an effect or an event handler only, never from render — that is exactly the
 * mismatch `useFeatureFlag` exists to prevent. Reads the same key the atom persists to.
 */
export function readStoredFeatureFlag(id: FeatureFlagId): boolean {
  if (typeof window === 'undefined') return defaultFeatureFlags[id];

  try {
    const stored = window.localStorage.getItem(featureFlagsStorageKey);
    return normalizeFeatureFlags(stored ? (JSON.parse(stored) as StoredFeatureFlags) : null)[id];
  } catch {
    // A browser with storage disabled, or a value some other tab left unparseable. Neither is a
    // reason to throw out of an effect.
    return defaultFeatureFlags[id];
  }
}

export function useDebugDebatesPageEnabled() {
  return useFeatureFlag('debugDebatesPage');
}

export function usePlaybackDiagnosticsEnabled() {
  return useFeatureFlag('playbackDiagnostics');
}

/**
 * Read *and* write, for the flags dialog. Deliberately not hydration-gated like
 * {@link useFeatureFlag}: the dialog's contents are inside a Radix `Root` that is closed until a
 * keyboard shortcut or the hidden route opens it, both of which happen after mount — so there is no
 * server render of these values to disagree with, and gating the read would only delay the
 * checkboxes catching up to what they are about to write.
 */
export function useFeatureFlags() {
  const [flags, setFlags] = useAtom(featureFlagsAtom);
  const normalizedFlags = normalizeFeatureFlags(flags);

  const setFeatureFlag = (id: FeatureFlagId, enabled: boolean) => {
    setFlags(currentFlags => setFeatureFlagValue(currentFlags, id, enabled));
  };

  return {
    flags: normalizedFlags,
    setFeatureFlag,
  };
}

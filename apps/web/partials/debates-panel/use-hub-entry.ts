'use client';

import { useDebatesHubStatus } from '~/core/debates/matchmaking/debates-hub-button';

import type { DebatesHubTab } from '~/atoms';

const FIND_A_DEBATE_TAB: DebatesHubTab = 'people';
// Where `/lobbies` lands too: the hub leads every tab with the live lobbies.
const LOBBIES_TAB: DebatesHubTab = 'lobby';

/** "Find a debate" and "Lobbies", shared by the panel and the phone heads. */
export function useHubEntries() {
  const hub = useDebatesHubStatus();
  const press = (tab: DebatesHubTab) => () => (hub.isOpen && hub.activeTab === tab ? hub.close() : hub.open(tab));
  const { live, requestCount } = hub;
  return {
    isOpen: hub.isOpen,
    findADebate: {
      onPress: press(FIND_A_DEBATE_TAB),
      count: requestCount,
      label:
        requestCount > 0
          ? `Find a debate, ${requestCount} pending ${requestCount === 1 ? 'request' : 'requests'}`
          : 'Find a debate',
    },
    lobbies: {
      onPress: press(LOBBIES_TAB),
      liveLabel: hub.liveLabel,
      label:
        live.length === 0
          ? 'Lobbies'
          : live.length === 1
            ? 'Lobbies, a lobby is live'
            : `Lobbies, ${live.length} lobbies are live`,
    },
  };
}

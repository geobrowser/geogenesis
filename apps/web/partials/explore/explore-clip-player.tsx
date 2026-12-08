'use client';

import * as React from 'react';

import { capture } from '~/core/analytics';
import { DebateMomentsPlayer } from '~/core/debates/moments-player/debate-moments-player';
import { claimPlayback } from '~/core/debates/moments-player/exclusive-playback';
import { useMomentsSpeakers } from '~/core/debates/moments-player/use-moments-speakers';

/** The Explore clips that pause each other: starting one stops the one before. */
export const EXPLORE_CLIPS_PLAYBACK_GROUP = 'explore-clips';

/** Not a member of the group, so claiming playback for it pauses every clip in it. */
const OFF_SCREEN = { pause: () => {} };

/**
 * The card that started the clip playing now. The group plays one clip at a time, so the last card
 * to start one is the card whose clip is playing, if any is.
 */
let playingCard: string | null = null;

type ExploreClipPlayerProps = {
  /** geo-chat's debate id, which is also the Debate entity's id. */
  debateId: string;
  entityId: string;
  spaceId: string;
  /** Names the player for assistive tech: the debate's claim. */
  label: string;
  /** Any part of the card is on screen. A clip scrolled off it stops. */
  onScreen: boolean;
};

/**
 * A debate card's media under Explore's Clips format (GEO-3966, decision A7): the debate's moments,
 * the same player the Best debates popup uses, falling back to the full debate when it has none.
 *
 * It plays on a tap, not in view as the feed's player does, so the card takes no part in the feed's
 * autoplay. Clips pause each other, and one that leaves the screen stops, so sound never carries on
 * from a card the reader scrolled past.
 */
export function ExploreClipPlayer({ debateId, entityId, spaceId, label, onScreen }: ExploreClipPlayerProps) {
  const card = React.useId();
  const speakers = useMomentsSpeakers(debateId);

  React.useEffect(() => {
    if (onScreen || playingCard !== card) return;
    playingCard = null;
    claimPlayback(EXPLORE_CLIPS_PLAYBACK_GROUP, OFF_SCREEN);
  }, [onScreen, card]);

  React.useEffect(
    () => () => {
      if (playingCard === card) playingCard = null;
    },
    [card]
  );

  const onPlay = React.useCallback(() => {
    playingCard = card;
    // The format isn't in the page URL the warehouse keeps, so a clip watched in Explore is named here.
    capture('element_clicked', {
      element_action: 'play_explore_clip',
      entity_id: entityId,
      space_id: spaceId,
    });
  }, [card, entityId, spaceId]);

  return (
    <DebateMomentsPlayer
      debateId={debateId}
      label={label}
      playbackGroup={EXPLORE_CLIPS_PLAYBACK_GROUP}
      speakers={speakers}
      onPlay={onPlay}
      // The card's media frame rounds and clips the picture, so the player's own frame draws neither.
      className="[&>div]:rounded-none [&>div]:shadow-none md:[&>div]:rounded-none"
    />
  );
}

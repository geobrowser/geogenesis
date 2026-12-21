'use client';

import type { AvailabilityPayload } from '~/core/availability/blocks';
import { capSearchQuery } from '~/core/io/search-query';
import { chunk } from '~/core/utils/chunk';

import {
  type GeoChatProfileState,
  type GeoChatRefusalReason,
  type GeoChatSessionProfile,
  acceptedStatus,
  sessionRefusalReason,
  setGeoChatAccountStatus,
} from './geo-chat-account-status';
import { getGeoChatApiBaseUrl } from './geo-chat-public-base-url';
import type { DebateExtractedClaimsResponse } from './server/extracted-claims';
import type { RecordingUrlVariant } from './stream-playback';

export type ParticipantSlot = 1 | 2;
export type DebateMatchStatus = 'pending' | 'accepted' | 'declined' | 'expired';
export type DebateStatus = 'ready' | 'connecting' | 'preflight' | 'in_progress' | 'thanking' | 'complete' | 'cancelled';
export type DebateRecordingSource = 'local';
export type DebateRematchStatus = 'deciding' | 'browsing' | 'request_pending' | 'converted' | 'ended' | 'expired';
export type DebateRematchRequestStatus = 'pending' | 'accepted' | 'rejected' | 'expired';
/**
 * How a claim's two sides are labelled: Agree and Disagree, for every claim.
 *
 * This used to be `'stance' | 'veracity'`, and a claim carrying the "Is factual" flag took the
 * second vocabulary — Verify and Dispute, published as its own vote kind. That split is gone, so
 * this is what the app resolves to and what it sends back.
 */
export type DebateResponseKind = 'stance';

/**
 * What geo-chat can actually put on a `response_kind` field, which is not the same thing.
 *
 * It still says `"veracity"` for a claim minted before the vocabularies merged. `geoChatRequest`
 * casts raw JSON straight to its type parameter, so there is no parse step that could narrow it —
 * declaring these fields as {@link DebateResponseKind} would be the type telling a lie the compiler
 * then enforces on everyone downstream.
 *
 * Typed apart instead, so the lie is gone and the compiler does the guarding: a `WireResponseKind`
 * will not fit anywhere a {@link DebateResponseKind} is wanted, which is every place a vocabulary
 * gets chosen. Nothing reads these fields today — surfaces take the kind from `CLAIM_RESPONSE_KIND`
 * — and anything that starts to has to say out loud what it means to do with a retired value.
 */
export type WireResponseKind = DebateResponseKind | 'veracity';

export type DebateParticipantSummary = {
  user_id: string;
  profile_space_id: string;
  display_name: string | null;
  avatar_cid: string | null;
};

export type DebateClaimSummary = {
  id: string;
  space_id: string;
  claim_entity_id: string;
  claim: string;
  description: string | null;
};

export type DebateMatch = {
  id: string;
  status: DebateMatchStatus;
  response_kind: WireResponseKind | null;
  cancellation_reason?: string | null;
  claim: DebateClaimSummary;
  participants: DebateMatchParticipant[];
  turn_format_id: string | null;
  debate_id: string | null;
  created_at: string;
  updated_at: string;
};

export type DebateMatchParticipant = DebateParticipantSummary & {
  participant_slot: ParticipantSlot;
  position: boolean;
  position_label: string;
  accepted: boolean;
};

export type DebateParticipant = DebateParticipantSummary & {
  participant_slot: ParticipantSlot;
  position: boolean;
  position_label: string;
  joined_at: string | null;
  ready_at: string | null;
};

export type DebateRecording = {
  id: string;
  participant_slot: ParticipantSlot;
  position: boolean;
  position_label: string;
  user_id: string;
  object_key: string;
  filename: string;
  source: DebateRecordingSource;
  content_type: string;
  started_at_ms: number;
  ended_at_ms: number;
  duration_seconds: number;
  byte_size: number;
  width: number | null;
  height: number | null;
  framerate: number | null;
  video_bits_per_second: number | null;
  /**
   * MIME type of the recording's feed rendition (GEO-3118) — 480p-capped H.264, played on every
   * device that can play it, though the variant is still called `mobile` — or null/absent until
   * geo-chat has written one. Sign it with `getRecordingUrl(..., { variant: 'mobile' })`.
   */
  mobile_content_type?: string | null;
  /**
   * Whether geo-chat has this recording's Cloudflare Stream HLS copy. Absent from a server that
   * predates Stream. Sign it with `variant: 'stream'`. See `stream-playback.ts`.
   */
  stream_ready?: boolean;
  /** Whether geo-chat has this recording's 4-second preview clip. Sign it with `variant: 'preview'`. */
  preview_ready?: boolean;
  /** Where the preview clip starts in this recording, in whole seconds; absent until it is cut. */
  preview_start_seconds?: number | null;
};

export type DebateMediaJobStatus = 'queued' | 'running' | 'succeeded' | 'failed';
export type DebateMediaArtifactKind =
  | 'final_video'
  | 'final_video_hevc'
  | 'preview_image'
  | 'social_video'
  /** The share video without spoken-word captions (GEO-3442); absent on debates rendered before it. */
  | 'social_video_uncaptioned'
  | 'social_preview_image'
  | 'speaker_still_slot_1'
  | 'speaker_still_slot_2'
  | 'transcript_json'
  | 'subtitle_srt'
  | 'subtitle_vtt'
  | 'subtitle_ass'
  | 'render_metadata'
  /**
   * The moments reel as ready-to-post files (GEO-3925): 9:16 and 4:5 MP4s and a cover PNG. Listed
   * only while they match the reel the feed serves; a stale cut is left out until it is re-made.
   */
  | 'moments_video_vertical'
  | 'moments_video_portrait'
  | 'moments_cover';

export type DebateMediaRegion = {
  x: number;
  y: number;
  width: number;
  height: number;
};

export type DebateMediaRenderLayout = {
  output_width: number;
  output_height: number;
  slot_1: DebateMediaRegion;
  subtitles: DebateMediaRegion;
  slot_2: DebateMediaRegion;
};

export type DebateMediaJobSummary = {
  id: string;
  status: DebateMediaJobStatus;
  attempt_count: number;
  locked_at: string | null;
  locked_by: string | null;
  available_at: string;
  last_error: string | null;
  created_at: string;
  updated_at: string;
  completed_at: string | null;
};

export type DebateMediaArtifact = {
  id: string;
  kind: DebateMediaArtifactKind;
  filename: string;
  content_type: string;
  byte_size: number;
  metadata: Record<string, unknown>;
  created_at: string;
};

/**
 * One turn as the render actually cut it, rather than as the format allowed for.
 *
 * `output_*` is the debate timeline the per-slot recordings play on. `countdown_start_ms` sits
 * later than `output_start_ms` by the handoff grace window — seconds the incoming speaker is
 * already talking through but their clock has not started (GEO-2754). Older API replicas omit it.
 */
export type DebateMediaTurnSegment = {
  turn_index: number;
  participant_slot: ParticipantSlot;
  output_start_ms: number;
  output_end_ms: number;
  duration_ms: number;
  countdown_start_ms?: number;
  /** Original clock deadline and allowance, independent of trimmed turn edges (GEO-3408). */
  countdown_end_ms?: number;
  countdown_duration_ms?: number;
  /** The same turn on the raw recordings' clock (GEO-3293). Absent where the two clocks agree: a
   * fixed format, or a render with no edits. See `recording-clock.ts`. */
  source_start_ms?: number;
  source_end_ms?: number;
};

/**
 * The media response serves times on two clocks: the *rendered video's* (`output_*`) and the raw
 * recordings' (`source_*`), which is what the web player plays. An Open rounds render cuts the pick
 * window and condenses breaks, so the two drift apart; `recording-clock.ts` reads the source side.
 *
 * A break between two Open rounds as a condensed render plays it (GEO-3276): its source stretch
 * sped up to `duration_ms` with the sound muted, on the same output timeline as the turns.
 * `round_index` is the round that ended at the break; `next_round_index` the one whose first turn
 * starts at `output_end_ms`, absent after the final End.
 */
export type DebateMediaCondensedBreak = {
  kind: 'lead_in' | 'extend' | 'final_end';
  round_index: number;
  next_round_index?: number | null;
  output_start_ms: number;
  output_end_ms: number;
  duration_ms: number;
  source_start_ms: number;
  source_end_ms: number;
  speed: number;
};

/** A served turn-edge silence cut (GEO-3408), or a legacy End turn handoff (GEO-3276). */
export type DebateMediaEarlyEndGap = {
  /** Absent on legacy End turn handoffs. Turn-edge edits have no on-screen cue. */
  kind?: 'turn_start' | 'turn_end';
  turn_index: number;
  next_turn_index: number;
  output_ms: number;
  source_start_ms: number;
  source_end_ms: number;
  removed_ms: number;
  quiet_kept_ms: number;
};

/** An Extend's reveal and count-in as the render kept it (GEO-3176), on both clocks. */
export type DebateMediaRoundResult = {
  round_index: number;
  output_start_ms: number;
  output_end_ms: number;
  duration_ms: number;
  source_start_ms: number;
  source_end_ms: number;
};

/** Every pick a debater saved for a round, in order; the last one per slot is what counted. */
export type DebateMediaRoundPick = {
  round_index: number;
  participant_slot: ParticipantSlot;
  pick: OpenRoundPick;
  previous_pick: OpenRoundPick | null;
  turn_index: number;
  during_decision: boolean;
  at: string;
  output_ms: number;
  /** When the pick was made, on the raw recordings' clock (GEO-3293). A pick made in a pick window the
   * render cut keeps its real time here, where `output_ms` puts it at the cut. */
  source_ms?: number;
};

export type DebateMediaResponse = {
  job: DebateMediaJobSummary | null;
  artifacts: DebateMediaArtifact[];
  transcript_segment_count: number;
  turn_segments?: DebateMediaTurnSegment[];
  /** Present only on an Open rounds debate rendered with condensed breaks (GEO-3276). */
  condensed_breaks?: DebateMediaCondensedBreak[];
  early_end_gaps?: DebateMediaEarlyEndGap[];
  round_picks?: DebateMediaRoundPick[];
  round_results?: DebateMediaRoundResult[];
  layout: DebateMediaRenderLayout;
  whisper_model_id: string;
  /**
   * The moments reel files (GEO-3925). Absent from older servers, and `null` while the feature is
   * off for this caller or the debate has no reel: the download step then offers no moment files.
   */
  moment_export?: DebateMomentExport | null;
};

export type DebateMomentExport = {
  /**
   * `ready`: the three moment artifacts are listed. `preparing`: the files are being made for the
   * current reel. `unavailable`: never made (an older debate awaiting backfill) or the render failed.
   */
  status: 'ready' | 'preparing' | 'unavailable';
  moment_count: number;
  /** Moments drawn from the feed's smaller clip because the recordings could not be re-cut. */
  reduced_clips: number;
};

export type DebateMediaProcessRequest = {
  force?: boolean;
};

export type DebateMediaArtifactUrlRequest = {
  kind?: DebateMediaArtifactKind;
  filename?: string;
};

export type DebateMediaArtifactUrlResponse = {
  upload: ObjectStoreUpload;
};

export type TranscriptFormat = 'json' | 'srt' | 'vtt' | 'ass';

export type DebateTranscriptSegment = {
  id: string;
  participant_slot: ParticipantSlot;
  position: boolean;
  position_label: string;
  sequence_index: number;
  start_ms: number;
  end_ms: number;
  /** The line on the raw recordings' clock (GEO-3293). Absent on a fixed format, where the clocks
   * agree, and on a line in a stretch an Open rounds render cut. */
  source_start_ms?: number;
  source_end_ms?: number;
  text: string;
  metadata: Record<string, unknown>;
  created_at: string;
};

/** What `include` adds to a JSON transcript (GEO-3349). Off by default, so a plain read stays small. */
export type TranscriptInclude = 'words' | 'sentences';

/** A word or a sentence `include` serves (GEO-3349), said by one debater, on both clocks like a line. */
export type DebateTranscriptSpan = Pick<
  DebateTranscriptSegment,
  'start_ms' | 'end_ms' | 'source_start_ms' | 'source_end_ms' | 'text'
> & { participant_slot: ParticipantSlot };

export type DebateTranscriptResponse = {
  format: TranscriptFormat;
  model_id: string;
  segments: DebateTranscriptSegment[];
  body?: string;
  /** False for a transcript made before word timing was kept: no words or sentences until retranscribed. */
  word_timing?: boolean;
  /** With `include=words`: every word, in time order. */
  words?: DebateTranscriptSpan[];
  /** With `include=sentences`: whole sentences with their punctuation. */
  sentences?: DebateTranscriptSpan[];
};

export type DebateTurnYield = {
  turn_index: number;
  user_id: string;
  participant_slot: ParticipantSlot;
  yielded_at: string;
  accepted_at: string;
  handoff_deadline_at: string;
};

export type Debate = {
  id: string;
  claim: DebateClaimSummary;
  status: DebateStatus;
  response_kind: WireResponseKind | null;
  room_name: string;
  first_participant_slot: ParticipantSlot;
  current_turn_index: number;
  current_speaker_slot: ParticipantSlot | null;
  connecting_started_at: string | null;
  connecting_deadline_at: string | null;
  turn_started_at: string | null;
  turn_ends_at: string | null;
  preflight_ends_at: string | null;
  turn_format_id: string;
  turn_durations_ms: number[];
  created_at: string;
  started_at: string | null;
  completed_at: string | null;
  rematch_session_id?: string | null;
  /** Dashless. The lobby the debate was requested in (GEO-3126); absent otherwise. */
  lobby_id?: string | null;
  participants: DebateParticipant[];
  turn_yields?: DebateTurnYield[];
  recordings: DebateRecording[];
  recording_error: string | null;
  cancellation_reason: string | null;
  recording_cancelled_at: string | null;
  recording_cancelled_by: string | null;
  /**
   * Media processing state (GEO-2985). Sent by `GET /spaces/{id}/debates` only, and only by a
   * geo-chat new enough to know it; absent on every by-id read and from an older geo-chat, so
   * absence means "unknown", never "fine".
   */
  media?: DebateListingMediaState | null;
  /**
   * Open rounds (GEO-3166), built for the viewer. Present only when `turn_format_id` is
   * `"open_rounds"`, in every status; absent on every fixed format, so absence means "fixed".
   * The contract is geo-chat `docs/open-rounds-contract.md`. Read timing through
   * `core/debates/open-rounds`, never by re-deriving it from these fields.
   */
  open_rounds?: DebateOpenRounds;
};

export type OpenRoundPick = 'extend' | 'end';
export type OpenRoundsPhase = 'speaking' | 'deciding' | 'result' | 'finished';
export type OpenRoundResolution = 'both_picked' | 'deadline';
export type OpenRoundTurnRole = 'opening' | 'rebuttal';

/** A slot's pick once its round has resolved. `null` means it never picked, which goes along with the other pick. */
export type OpenRoundRevealedPick = {
  participant_slot: ParticipantSlot;
  pick: OpenRoundPick | null;
};

/** Every set and change of a pick, in order (for playback and analytics). */
export type OpenRoundPickEvent = {
  participant_slot: ParticipantSlot;
  pick: OpenRoundPick;
  previous_pick: OpenRoundPick | null;
  turn_index: number;
  during_decision: boolean;
  at: string;
};

/** A resolved round. Only resolved rounds are listed, so nothing here is ever blind. */
export type OpenRoundHistoryEntry = {
  round_index: number;
  ended_at?: string | null;
  decision_deadline_at?: string | null;
  decision_resolved_at: string;
  outcome: OpenRoundPick;
  resolution: OpenRoundResolution;
  picks: OpenRoundRevealedPick[];
  pick_events?: OpenRoundPickEvent[];
};

/**
 * The per-viewer `open_rounds` block (contract §4). `phase` is the server's reading at `as_of`; the
 * room advances it locally from the timestamps, so read the room's phase rather than this field.
 */
export type DebateOpenRounds = {
  as_of: string;
  max_rebuttal_rounds: number;
  rebuttal_turn_ms: number;
  decision_window_ms: number;
  result_window_ms: number;
  /**
   * After an Extend, how long the opener is counted into the new round once the result window
   * closes (GEO-3179), so the next round starts at `decision_resolved_at + result_window_ms +
   * extend_count_in_ms`; `next_phase_starts_at` stays the end of the result window. An End goes to
   * thanking at the end of the result window as before. Snapshotted per debate, and absent from a
   * geo-chat that predates it, which reads as no count-in.
   */
  extend_count_in_ms?: number;
  /**
   * Rebuttal rounds every debate plays: rounds `1..=required_rebuttal_rounds` are appended with the
   * opening, and the first Extend / End decision window follows the last of them. Pre-picks open
   * during that last required round once its lead-in ends, unless it is the cap. Snapshotted per
   * debate like the cap; absent reads as `0`, so the opening itself ends on a decision.
   */
  required_rebuttal_rounds?: number;
  /**
   * The pause before each required round's first turn, in which the room announces the round and
   * counts its opener in, as it does after an Extend but with no picks to reveal. Snapshotted per
   * debate, and absent from a geo-chat that predates it, which reads as `0`: the required round
   * starts the moment the round before it ends.
   */
  required_round_lead_in_ms?: number;
  /** The round this block describes. In `result` it is the round that just resolved. */
  round_index: number;
  phase: OpenRoundsPhase;
  /** `round_index == max_rebuttal_rounds`: no pick, and its last turn goes straight to thanking. */
  is_final_round: boolean;
  can_pick: boolean;
  round_ends_at: string | null;
  decision_deadline_at: string | null;
  decision_resolved_at: string | null;
  /** `decision_resolved_at + result_window_ms`: the next turn, or thanking. */
  next_phase_starts_at: string | null;
  my_pick: OpenRoundPick | null;
  /** A boolean for debaters; `null` for spectators and listings. Never the pick itself. */
  opponent_has_picked: boolean | null;
  outcome: OpenRoundPick | null;
  resolution: OpenRoundResolution | null;
  revealed_picks: OpenRoundRevealedPick[] | null;
  /** One per entry of `turn_durations_ms`. */
  turn_roles: OpenRoundTurnRole[];
  rounds: OpenRoundHistoryEntry[];
};

export type DebateListingMediaState = {
  /** `queued` | `running` | `succeeded` | `failed`, or null when no job has been enqueued. */
  job_status: string | null;
  has_final_video: boolean;
  /** No video will be produced without an operator requeue: the job failed for good, or succeeded with no `final_video`. */
  terminal: boolean;
};

export type DebateActivity = {
  online: boolean;
  available_to_debate: boolean;
  cooldown_until: string | null;
  /**
   * Always `null` since GEO-2514 removed auto-pairing: nothing populates `active_match_id` any
   * more. geo-chat keeps the field until every client has stopped reading it — nothing here does.
   */
  match: DebateMatch | null;
  debate: Debate | null;
  rematch: DebateRematchSession | null;
  challenge: DebateChallenge | null;
  /**
   * The single debate request the viewer currently has awaiting a response. Optional until
   * geo-chat ships `debate_matchmaking_v1`.
   */
  outbound_request?: DebateRequest | null;
  /** Number of unexpired incoming debate requests. Drives the navbar badge. */
  incoming_request_count?: number;
  /**
   * Scheduled requests waiting on the viewer's answer. Separate from `incoming_request_count`,
   * which decides whether the instant list is fetched at all.
   */
  scheduled_awaiting_answer_count?: number;
};

export type DebateChallengeStatus = 'pending' | 'accepted' | 'rejected' | 'expired';

/**
 * A claimless "let's debate" request sent from someone's profile. Accepting it opens a
 * rematch session where both users pick the claim they'll argue.
 */
export type DebateChallenge = {
  id: string;
  status: DebateChallengeStatus;
  source_space_id: string;
  requester: DebateParticipantSummary;
  recipient: DebateParticipantSummary;
  rematch_session_id: string | null;
  created_at: string;
  expires_at: string;
  /** Dashless. The lobby a scoped challenge was sent in; absent when unscoped. */
  lobby_id?: string | null;
};

export type DebateChallengeActionResponse = {
  challenge: DebateChallenge;
  session: DebateRematchSession | null;
};

export type DebateProfile = {
  user: DebateParticipantSummary;
  online: boolean;
  available_to_debate: boolean;
  is_self: boolean;
  can_challenge: boolean;
  /** Online but away for live requests (GEO-3119); see `DebatePerson.away`. */
  away?: boolean;
};

export type DebateRematchParticipant = DebateParticipantSummary & {
  participant_slot: ParticipantSlot;
  consented_at: string | null;
};

export type DebateRematchRequest = {
  id: string;
  status: DebateRematchRequestStatus;
  claim: DebateClaimSummary;
  requester_user_id: string;
  recipient_user_id: string;
  requester_position: boolean;
  requester_position_label?: string | null;
  recipient_position: boolean;
  recipient_position_label?: string | null;
  response_kind?: WireResponseKind | null;
  cancellation_reason?: string | null;
  turn_format_id: string;
  /** The Open rounds cap decided when the request was made (GEO-3201). Present only for `open_rounds`. */
  max_rebuttal_rounds?: number | null;
  /** The rebuttal rounds that run before the first decision window, decided with the cap. Absent reads as `0`. */
  required_rebuttal_rounds?: number | null;
  /** Exact initial turns snapshotted when the request was created. Absent means legacy timing. */
  turn_durations_ms?: number[] | null;
  created_at: string;
  expires_at: string;
};

export type DebateRematchSession = {
  id: string;
  /** `null` when the session came from a profile challenge rather than a finished debate. */
  source_debate_id: string | null;
  source_space_id: string;
  status: DebateRematchStatus;
  participants: DebateRematchParticipant[];
  decision_expires_at: string;
  browsing_expires_at: string | null;
  request: DebateRematchRequest | null;
  converted_debate_id: string | null;
  recently_rejected_claim_ids: string[];
  /**
   * GEO-3995: the lobby this pair came from (a lobby challenge, or the lobby of the debate a
   * debate-again session follows), the same for both people. `null` for profile challenges,
   * scheduled debates and debates not from a lobby; absent from geo-chat before #408.
   */
  lobby_id?: string | null;
  created_at: string;
  updated_at: string;
};

export type DebateRematchClaimPosition = {
  user_id: string;
  position: boolean | null;
  position_label: string | null;
};

export type DebateRematchClaim = {
  claim: DebateClaimSummary;
  response_kind: WireResponseKind | null;
  participants: DebateRematchClaimPosition[];
  shared_preference: boolean;
  recently_rejected: boolean;
  previously_debated: boolean;
  /**
   * The viewer's readiness on this claim, the same two fields the per-space `debate-claims` list
   * carries. Optional while geo-chat rolls the fields out: absent means the backend predates them
   * and the picker has to ask the per-space endpoint instead.
   */
  viewer_debate_ready?: boolean;
  readiness_disabled_reason?: string | null;
  /**
   * The viewer's own position, as geo-chat holds it: the live knowledge-graph resolution when one
   * ran, falling back to the readiness row when it did not.
   *
   * Prefer this over the viewer's entry in `participants`, which is graph-only. That resolve sits
   * behind a timeout on geo-chat's side, and when it lapses every `participants` position comes
   * back null — which reads as "no position held" and disables every Request button on the page.
   * This field is the same precedence the per-space `debate-claims` list has always used.
   *
   * `undefined` means the backend predates the field, which is distinct from `null` meaning no
   * position — hence the explicit `undefined` check at the reader rather than `??`.
   */
  viewer_position?: boolean | null;
  viewer_position_label?: string | null;
};

export type DebateRematchClaimsResponse = {
  claims: DebateRematchClaim[];
  excluded_claim_ids: string[];
};

export type DebateRematchActionResponse = {
  session: DebateRematchSession;
  request: DebateRematchRequest | null;
  debate: Debate | null;
};

export type DebateSharePrompt = {
  id: string;
  debate_id: string;
  source_space_id: string;
  claim: string;
  created_at: string;
};

export type DebateSharePromptsResponse = {
  prompts: DebateSharePrompt[];
};

export type DebateOnlineChoice = {
  position: boolean;
  position_label: string;
  participant_count: number;
  participants: DebateParticipantSummary[];
};

export type DebateClaim = {
  id: string;
  space_id: string;
  claim_entity_id: string;
  claim: string;
  description: string | null;
  response_kind: WireResponseKind;
  viewer_response: { position: boolean; position_label: string } | null;
  viewer_debate_ready: boolean;
  readiness_disabled_reason: string | null;
  readiness_changed_at: string | null;
  online_choices: DebateOnlineChoice[];
  /** Always `null` after GEO-2514: this only ever reported a *pending* match, and nothing creates
   * one now. Left in the shape until geo-chat drops the field. */
  active_match: DebateMatch | null;
  active_debate: Debate | null;
  created_at: string;
  updated_at: string;
};

/* Moderation (GEO-3134). geo-chat enforces every rule; a refusal comes back as its error code. */

/** The path segment of each per-member action. */
export type DebateLobbyMemberAction =
  'mute' | 'move-to-listeners' | 'move-to-speakers' | 'remove' | 'ban' | 'unban' | 'promote' | 'remove-host';

/** Returns the caller's view. Hosting from inside the lobby only: `409 lobby_not_present` otherwise. */
export async function moderateDebateLobbyMember(
  lobbyId: string,
  userId: string,
  action: DebateLobbyMemberAction,
  getPrivyIdentityToken: GetPrivyIdentityToken,
  accountKey: string | null
) {
  return geoChatRequest<DebateLobbyView>(`/debate-lobbies/${lobbyId}/members/${userId}/${action}`, {
    method: 'POST',
    auth: true,
    getPrivyIdentityToken,
    accountKey,
  });
}

/** Raising is for a connected listener; lowering is always allowed. */
export async function setDebateLobbyHand(
  lobbyId: string,
  raised: boolean,
  getPrivyIdentityToken: GetPrivyIdentityToken,
  accountKey: string | null
) {
  return geoChatRequest<DebateLobbyView>(`/debate-lobbies/${lobbyId}/hand`, {
    method: raised ? 'PUT' : 'DELETE',
    auth: true,
    getPrivyIdentityToken,
    accountKey,
  });
}

export type DebateLobbyBan = {
  user: DebateLobbyPerson;
  /** The role an unban restores. */
  role: DebateLobbyRole;
  banned_at: string;
  /** `null` once their account is deleted. */
  banned_by: DebateLobbyPerson | null;
};

/** Latest first. Hosts only; a host by role can still read it once the lobby has ended. */
export async function getDebateLobbyBans(
  lobbyId: string,
  getPrivyIdentityToken: GetPrivyIdentityToken,
  accountKey: string | null,
  signal?: AbortSignal
) {
  return geoChatRequest<{ banned: DebateLobbyBan[] }>(`/debate-lobbies/${lobbyId}/bans`, {
    auth: true,
    getPrivyIdentityToken,
    accountKey,
    signal,
  });
}

export type DebateLobbyModerationEntry = {
  id: number;
  action: DebateLobbyModerationAction;
  /** `null` for an automatic acting host change, or once the account is deleted. */
  actor: DebateLobbyPerson | null;
  /** `null` for `end`. */
  target: DebateLobbyPerson | null;
  at: string;
};

/** The latest 200, newest first. Hosts only, like the bans list. */
export async function getDebateLobbyModerationLog(
  lobbyId: string,
  getPrivyIdentityToken: GetPrivyIdentityToken,
  accountKey: string | null,
  signal?: AbortSignal
) {
  return geoChatRequest<{ entries: DebateLobbyModerationEntry[] }>(`/debate-lobbies/${lobbyId}/moderation-log`, {
    auth: true,
    getPrivyIdentityToken,
    accountKey,
    signal,
  });
}

/* -------------------------------------------------------------------------------------------------
 * Matchmaking hub (GEO-2514)
 * -----------------------------------------------------------------------------------------------*/

export type DebateMatchmakingPresence = {
  online: boolean;
  available_to_debate: boolean;
  /** `true` while the user is in an active match or debate, so requests to them stay pending. */
  in_debate: boolean;
  /** Server-authoritative. Requests target the candidate who has been online longest. */
  online_since: string | null;
  /**
   * When this person last did something only a human does — pointer, keyboard or scroll.
   *
   * The strict half of presence. `online` above answers "is a tab open", which never goes stale
   * while the tab lives, so a pool ranked on it alone fills with abandoned tabs. `null` means the
   * client has never reported, which is not the same as idle: the server ranks it between the two.
   *
   * Optional, mirroring the server's `#[serde(default)]`: a payload minted before this shipped,
   * or held in a cache, simply omits it.
   */
  last_input_at?: string | null;
};

export type DebatePerson = DebateParticipantSummary &
  DebateMatchmakingPresence & {
    can_challenge: boolean;
    /**
     * Online but not requestable for a live debate (GEO-3119): the tab is hidden, or nobody has used
     * Geo in it for three minutes. The row offers Schedule instead of Request debate. Optional
     * because an older geo-chat never lists such people at all.
     */
    away?: boolean;
  };

export type DebatePeopleResponse = {
  people: DebatePerson[];
};

export type DebateClaimPositionSummary = {
  position: boolean;
  position_label: string;
  /**
   * Everyone geo-chat counts as holding this position — which is narrower than it sounds: the
   * query only counts rows surviving `readiness.is_ready`, so someone who took the position
   * without standing ready to debate it is excluded. Not shown on the claim card.
   */
  total_count: number;
  /**
   * Eligible for *this viewer* to send a request to right now: excludes the viewer themselves and
   * anyone they are already pair-blocked with on this claim. Drives the "Debate now" filter.
   *
   * Viewer-relative, so it is the wrong basis for anything presented as a fact about the claim.
   * Using it for the avatar stack made a claim you had already debated show you an empty stack,
   * because debating someone pair-blocks that pair on that claim (GEO-2691).
   */
  available_now_count: number;
  /**
   * Available to debate right now as a property of the *person* — online, reachable, not busy,
   * not paused — including the viewer and anyone they have already debated here.
   *
   * This is the population `participants` is drawn from, so a `+N` overflow beside those faces
   * must be computed against this and not against `available_now_count`.
   *
   * Optional because geo-chat only started sending it in geo-chat#74, and the two deploy
   * separately. Read it through {@link presentCount}, never directly: a client that ships first
   * would otherwise gate every avatar stack on `undefined > 0` and render no faces at all, which
   * is the exact bug this field exists to fix. The fallback also covers a geo-chat rollback.
   */
  present_count?: number;
  /** Capped list for the avatar stack, drawn from `present_count`'s population (GEO-2691). */
  participants: DebateParticipantSummary[];
};

export type MatchmakingTopic = {
  id: string;
  name: string | null;
};

/** The viewer's active on-chain claim response. `position_label` is server-supplied and semantic. */
export type DebateResponseSummary = {
  position: boolean;
  position_label: string;
};

/** Everything the hub needs to render a claim's readiness state alongside the viewer's response. */
export type MatchmakingReadiness = {
  /** Legacy; see {@link DebateResponseKind}. Every claim is Agree/Disagree. */
  response_kind: WireResponseKind;
  /** Present whenever the viewer has an active response — including while readiness is off. */
  viewer_response: DebateResponseSummary | null;
  viewer_debate_ready: boolean;
  /** Why readiness can't be turned on, when the server knows a reason. */
  readiness_disabled_reason: string | null;
};

export type MatchmakingClaim = MatchmakingReadiness & {
  claim: DebateClaimSummary;
  topics: MatchmakingTopic[];
  /**
   * Legacy shape of the viewer's side, gated on readiness. Prefer `viewer_response`, which also
   * carries the label and survives readiness being switched off.
   */
  viewer_position: boolean | null;
  positions: DebateClaimPositionSummary[];
  score: number;
  active_debate: boolean;
};

export type MatchmakingClaimsFilter = 'all' | 'mine' | 'debate_now';

/**
 * Topics are Knowledge Graph data, which geo-chat replicates as of GEO-2659 — so `topicId` filters
 * server-side and the response carries a topic facet. Before that the parameter was ignored, and
 * both pickers resolved and filtered topics themselves over whatever pages they had loaded.
 *
 * What did *not* change is `MatchmakingClaim.topics`, which `/matchmaking/claims` still returns
 * empty on every row: the rows are filtered, and the answer about which topics are involved is the
 * facet beside them, not a field on each one. Reading a filtered row as though it carried its own
 * topics — and re-testing it against them — is how a filter with claims behind it rendered an
 * empty list (GEO-2714).
 */
export type MatchmakingClaimsQuery = {
  search?: string | null;
  spaceId?: string | null;
  /**
   * The spaces this viewer may see claims from at all, sent when they haven't picked one.
   *
   * Send this or `spaceId`, never both: the serializer takes `spaceId` first and drops this list
   * entirely when it is set, so a caller passing both silently loses every space here. geo-chat
   * would union the two if it ever received them, which is the other reason not to — the union of
   * a scope and a pick is wider than the pick.
   */
  spaceIds?: string[] | null;
  topicId?: string | null;
  /**
   * Topics to narrow by, AND-ed together: a row has to carry *every* one of them (GEO-2696).
   * The opposite of `spaceIds`, and deliberately — a second space widens the list, a second topic
   * drills into it.
   *
   * Send this or `topicId`, never both, and for a sharper reason than the spaces above: the
   * serializer takes `topicId` first and drops this list, so a caller passing both doesn't get a
   * wider answer, it gets a narrower filter than it asked for silently replaced by a broader one.
   */
  topicIds?: string[] | null;
  /**
   * Narrows rows *and* facets to what a debate-again session can still offer: geo-chat drops the
   * claim the source debate was about, and any this pairing has blocked (GEO-2674).
   *
   * The session id rather than the ids themselves — that set is geo-chat's own, and the client
   * would be handing back a value it isn't the authority on.
   *
   * No sender since GEO-2771: the rematch picker's All source is the graph's Debate tag now, so it
   * makes no index query to attach this to, and `excludedClaimIds` removes the same claims
   * client-side across all four of its sources. Kept because it still describes a parameter
   * `/matchmaking/claims` accepts, and this module is the client's model of that endpoint rather
   * than a list of what happens to be called today. It should go when geo-chat drops it — the two
   * halves belong in one change.
   */
  rematchSessionId?: string | null;
  filter?: MatchmakingClaimsFilter;
  cursor?: string | null;
  limit?: number;
};

/** One dropdown option and how many claims the current filters leave behind it. */
export type MatchmakingFacetCount = {
  id: string;
  /** Topics carry a replicated name; spaces don't — the client resolves those from the sidebar. */
  name: string | null;
  count: number;
};

/**
 * The two menus, counted over the whole candidate set rather than the page being returned.
 *
 * The two dimensions are **not symmetric**, because the filters aren't: spaces are OR and topics
 * are AND (GEO-2696).
 *
 * *Spaces* follow the ordinary faceted rule — narrowed by the topic selection, never by their own.
 * Picking a space must not collapse the menu it came from, since picking a second one would only
 * widen the list.
 *
 * *Topics* are co-occurrence: counted over the claims that already carry **every** selected topic.
 * So the menu answers "what else do the claims I'm looking at carry", the selected topics come back
 * counted at the current result size — which is what lets them be un-picked — and no option can
 * lead to an empty list, because each one came off a surviving claim. This deliberately inverts
 * the "never narrow a dimension by itself" rule GEO-2659 set, and the rule's purpose survives: an
 * option that would empty the list simply isn't returned.
 *
 * The half that is easy to miss: a space can disappear from `space_facets` because the selected
 * *topics* have nothing in it. That is "this combination is empty", not "this space is no longer
 * yours to pick", and the two must not be confused — see the space effect in `claims-tab.tsx`.
 */
export type MatchmakingFacets = {
  /** Superseded by `space_facets`, and derived from it — so it inherits the topic narrowing too. */
  space_ids: string[];
  /** Superseded by `topic_facets`. Empty on every response until GEO-2659 made it real. */
  topics: MatchmakingTopic[];
  /** Count descending. Narrowed by the topic selection, never by the space selection. */
  space_facets: MatchmakingFacetCount[];
  /** Count descending. Co-occurrence: over the claims carrying every selected topic. */
  topic_facets: MatchmakingFacetCount[];
};

export type MatchmakingClaimsResponse = {
  claims: MatchmakingClaim[];
  next_cursor: string | null;
  /** Only returned on the first (cursor-less) page. */
  facets?: MatchmakingFacets;
};

export type MatchmakingMatch = MatchmakingReadiness & {
  claim: DebateClaimSummary;
  topics: MatchmakingTopic[];
  viewer_position: boolean;
  positions: DebateClaimPositionSummary[];
};

export type MatchmakingMatchesResponse = {
  matches: MatchmakingMatch[];
};

export type DebateRequestStatus = 'pending' | 'accepted' | 'dismissed' | 'withdrawn' | 'expired' | 'exhausted';

export type DebateRequestParty = DebateParticipantSummary &
  DebateMatchmakingPresence & {
    position: boolean;
    position_label: string;
  };

export type DebateRequest = {
  id: string;
  status: DebateRequestStatus;
  claim: DebateClaimSummary;
  requester: DebateRequestParty;
  /** The current target. The server re-targets the request when a recipient dismisses or blocks. */
  recipient: DebateRequestParty;
  turn_format_id: string | null;
  /** The Open rounds cap decided when the request was made (GEO-3201). Present only for `open_rounds`. */
  max_rebuttal_rounds?: number | null;
  /** The rebuttal rounds that run before the first decision window, decided with the cap. Absent reads as `0`. */
  required_rebuttal_rounds?: number | null;
  /** Exact initial turns snapshotted when the request was created. Absent means legacy timing. */
  turn_durations_ms?: number[] | null;
  created_at: string;
  /** Fixed for the lifetime of the request, even as it advances between recipients. */
  expires_at: string;
  /** The lobby a scoped request was made from; absent when unscoped. */
  lobby_id?: string | null;
};

export type DebateRequestsResponse = {
  /** At most one outbound request may be pending at a time. */
  outbound: DebateRequest | null;
  incoming: DebateRequest[];
};

export type DebateRequestActionResponse = {
  request: DebateRequest;
  match: DebateMatch | null;
  debate: Debate | null;
};

export type CreateDebateRequestBody = {
  space_id: string;
  claim_entity_id: string;
  format_id?: string;
  /** Dashless. Offers the request only to people requestable in that lobby (GEO-3130). */
  lobby_id?: string;
  /**
   * Dashless. With `lobby_id`, offers the request to this one person and never re-targets it
   * (GEO-3333). geo-chat without it ignores the field and offers it to the other side as before.
   */
  recipient_user_id?: string;
};

export type DismissDebateRequestBody = {
  /** Also clears the recipient's debate intent for the claim. */
  remove_intent?: boolean;
};

export type DebateBlocksResponse = {
  blocked: DebateParticipantSummary[];
};

/**
 * A claim the viewer marked "Not interested" (GEO-2862). Private to the viewer and stored in
 * geo-chat, not on-chain: it is a browsing preference, not a position, and it sits beside any
 * position the viewer holds rather than replacing it. geo-chat leaves these claims out of the
 * viewer's `/matchmaking/claims` rows and facets (except the `mine` filter).
 */
export type NotInterestedClaim = {
  claim_entity_id: string;
  /** geo-chat's synced copy of the claim text; `null` when it has not synced the claim. */
  claim_text: string | null;
  created_at: string;
};

/** Every write returns the whole list, newest first, so the undo list can render from it. */
export type NotInterestedClaimsResponse = {
  claims: NotInterestedClaim[];
};

export type ObjectStoreUpload = {
  method: string;
  url: string;
  headers: Record<string, string>;
  expires_at: string;
};

export type DebateClaimsResponse = {
  claims: DebateClaim[];
};

export type JoinDebateQueueResponse = {
  claim: DebateClaim;
  match: DebateMatch | null;
};

export type SpaceDebatesResponse = {
  debates: Debate[];
  matches: DebateMatch[];
};

export type LiveKitJoinResponse = {
  token: string;
  url: string;
  room_name: string;
  role: string;
  participant_slot: ParticipantSlot;
  position: boolean;
  position_label: string;
};

export type RematchLiveKitJoinResponse = {
  token: string;
  url: string;
  room_name: string;
  participant_slot: ParticipantSlot;
};

export type LocalRecordingUploadRequest = {
  mime_type: string;
  started_at_ms: number;
};

export type LocalRecordingUploadResponse = {
  filename: string;
  upload: ObjectStoreUpload;
};

export type LocalRecordingCompleteRequest = {
  filename: string;
  mime_type: string;
  started_at_ms: number;
  ended_at_ms: number;
  duration_seconds: number;
  byte_size: number;
  width?: number | null;
  height?: number | null;
  framerate?: number | null;
  video_bits_per_second?: number | null;
  /** Set when the recording was streamed as a multipart upload; the server assembles the parts. */
  multipart_upload_id?: string | null;
};

/** A multipart upload opened when recording starts, so the file can go out while it is made. */
export type LocalRecordingMultipartStartResponse = {
  filename: string;
  upload_id: string;
  /** Every part but the last must be exactly this many bytes. */
  part_size: number;
};

export type LocalRecordingPartUrl = {
  part_number: number;
  upload: ObjectStoreUpload;
};

export type RecordingCompleteResponse = {
  recording: DebateRecording;
  debate: Debate;
};

export type GeoChatSession = {
  access_token: string;
  refresh_token: string;
  expires_at: string;
  /** Absent on geo-chat builds before GEO-3553; read as attached. */
  profile?: GeoChatSessionProfile | null;
};

export type GetPrivyIdentityToken = () => Promise<string | null | undefined>;

type RequestOptions = {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  auth?: boolean | 'optional';
  getPrivyIdentityToken?: GetPrivyIdentityToken;
  accountKey?: string | null;
  signal?: AbortSignal;
  /** Let the request outlive the document. For anything sent from `pagehide`. */
  keepalive?: boolean;
  /** Send and accept cookies cross-origin, for a route that binds a cookie to the browser. */
  credentials?: RequestCredentials;
  /** The fetch's priority hint, e.g. `low` for a read that must not compete with images. */
  priority?: RequestPriority;
};

const geoChatSessionStorageKey = 'geo:chat-session';
const geoChatSessionRequestTimeoutMs = 10_000;

type StoredGeoChatSession = {
  account_key: string | null;
  session: GeoChatSession;
};

const geoChatSessionRequests = new Map<string, Promise<GeoChatSession>>();
let geoChatSessionEpoch = 0;
let geoChatSessionAccountKey: string | null = null;

export { getGeoChatApiBaseUrl };

export function getCurrentGeoChatUserId() {
  const session = loadSession(null);
  return decodeGeoChatAccessToken(session?.access_token)?.user_id ?? null;
}

/** The stored session's person entity id; null on a geo-chat build that sends none. */
export function getCurrentGeoChatPersonId() {
  return loadSession(null)?.profile?.person_id ?? null;
}

export async function getServerTime() {
  return geoChatRequest<{ server_time_ms: number }>('/time');
}

export async function resolveCurrentGeoChatUserId(
  getPrivyIdentityToken: GetPrivyIdentityToken,
  accountKey: string | null
) {
  const accessToken = await getGeoChatAccessToken(getPrivyIdentityToken, accountKey);
  return decodeGeoChatAccessToken(accessToken)?.user_id ?? null;
}

export async function getDebateActivity(
  getPrivyIdentityToken: GetPrivyIdentityToken,
  accountKey: string | null,
  signal?: AbortSignal
) {
  return geoChatRequest<DebateActivity>('/me/debate-activity', {
    auth: true,
    getPrivyIdentityToken,
    accountKey,
    signal,
  });
}

/** What `/me/debate-schedule` answers. `is_set` is false for somebody who never saved one. */
export type DebateScheduleResponse = {
  is_set: boolean;
  schedule: AvailabilityPayload;
};

/**
 * The viewer's saved debate schedule (GEO-2932).
 *
 * Distinct from `/me/debate-availability` below, which is the "available to debate right now"
 * toggle. This is the calendar: when someone is generally free. The paths differ by one word and
 * mean unrelated things, which is why they are documented together.
 */
export async function getDebateSchedule(getPrivyIdentityToken: GetPrivyIdentityToken, accountKey: string | null) {
  return geoChatRequest<DebateScheduleResponse>('/me/debate-schedule', {
    auth: true,
    getPrivyIdentityToken,
    accountKey,
  });
}

/** Replaces the whole schedule; the modal holds all of it and saves all of it. */
export async function replaceDebateSchedule(
  schedule: AvailabilityPayload,
  getPrivyIdentityToken: GetPrivyIdentityToken,
  accountKey: string | null
) {
  return geoChatRequest<DebateScheduleResponse>('/me/debate-schedule', {
    method: 'PUT',
    body: schedule,
    auth: true,
    getPrivyIdentityToken,
    accountKey,
  });
}

/** Why a connected calendar last failed to sync. */
export type CalendarConnectionError =
  | 'invalid_grant'
  | 'scope_missing'
  /** Microsoft only: the account has no mailbox Graph can read, so another account is needed. */
  | 'mailbox_unavailable'
  /** geo-chat's own provider client was refused; ours to fix, never the user's. */
  | 'provider_misconfigured'
  | 'provider_unavailable'
  | 'rate_limited'
  | 'unknown';

/** A connected calendar account, the same for every provider. */
export type CalendarConnection = {
  account_email: string | null;
  /** `needs_reconnect` stops syncing until the user connects again. */
  status: 'ok' | 'needs_reconnect' | 'error';
  /** No successful sync in 48h (or ever), so its busy time is not being applied. */
  stale: boolean;
  last_success_at: string | null;
  last_error: CalendarConnectionError | null;
};

export type CalendarProvider = 'google' | 'microsoft';

/** `providers` and `microsoft` are absent from a geo-chat that only knows Google. */
export type CalendarConnections = {
  /** The providers geo-chat has configured, in display order. */
  providers?: string[];
  google: CalendarConnection | null;
  microsoft?: CalendarConnection | null;
};

/** An absolute busy window from the viewer's own connected calendar. */
export type CalendarBusyInterval = {
  start: string;
  end: string;
};

/**
 * 404 `calendar_disabled` while geo-chat has no calendar provider configured. A provider's own
 * routes answer it while that provider is off.
 */
export async function getCalendarConnections(getPrivyIdentityToken: GetPrivyIdentityToken, accountKey: string | null) {
  return geoChatRequest<CalendarConnections>('/me/calendar', { auth: true, getPrivyIdentityToken, accountKey });
}

/**
 * Returns the provider's consent URL; geo-chat redirects back to `returnTo` with `?calendar=…`.
 * Credentials included for geo-chat's browser-binding cookie.
 */
export async function connectCalendar(
  provider: CalendarProvider,
  returnTo: string,
  getPrivyIdentityToken: GetPrivyIdentityToken,
  accountKey: string | null
) {
  return geoChatRequest<{ authorization_url: string }>(`/me/calendar/${provider}/connect`, {
    method: 'POST',
    body: { return_to: returnTo },
    auth: true,
    getPrivyIdentityToken,
    accountKey,
    credentials: 'include',
  });
}

/** Syncs now. 429 `rate_limited` within a minute of the last refresh. */
export async function refreshCalendar(
  provider: CalendarProvider,
  getPrivyIdentityToken: GetPrivyIdentityToken,
  accountKey: string | null
) {
  return geoChatRequest<CalendarConnections>(`/me/calendar/${provider}/refresh`, {
    method: 'POST',
    auth: true,
    getPrivyIdentityToken,
    accountKey,
  });
}

/** Idempotent: 204 whether or not anything was connected. */
export async function disconnectCalendar(
  provider: CalendarProvider,
  getPrivyIdentityToken: GetPrivyIdentityToken,
  accountKey: string | null
) {
  return geoChatRequest<void>(`/me/calendar/${provider}`, {
    method: 'DELETE',
    auth: true,
    getPrivyIdentityToken,
    accountKey,
  });
}

/** The viewer's own merged busy time, clipped to `[from, to)`. geo-chat caps the window at 92 days. */
export async function getCalendarBusy(
  { from, to }: { from: string; to: string },
  getPrivyIdentityToken: GetPrivyIdentityToken,
  accountKey: string | null,
  signal?: AbortSignal
) {
  const params = new URLSearchParams({ from, to });

  return geoChatRequest<{ intervals: CalendarBusyInterval[] }>(`/me/calendar-busy?${params.toString()}`, {
    auth: true,
    getPrivyIdentityToken,
    accountKey,
    signal,
  });
}

/** One window of availability, as absolute UTC instants — the only form two zones can compare. */
export type ScheduleOverlapSlot = {
  start: string;
  end: string;
};

/** One of *their* slots, flagged with whether the viewer is free for it too (geo-chat#134). */
export type AnnotatedSlot = ScheduleOverlapSlot & {
  viewer_free: boolean;
};

/** What `/matchmaking/schedule-overlaps` answers. */
export type ScheduleOverlapResponse = {
  /** The other person's user id, echoed back. */
  with: string;
  /**
   * Unused. Hard-coded true whenever *they* have a schedule, so it does not mean what its name or
   * its server-side doc say. Read `viewer_has_schedule` and `with_timezone` instead.
   */
  both_have_schedules: boolean;
  /** IANA zones. `with_timezone` is empty exactly when they have no saved schedule. */
  viewer_timezone: string;
  with_timezone: string;
  /** The intersection, for surfaces wanting a few suggested times rather than a grid. */
  slots: ScheduleOverlapSlot[];
  /**
   * Their whole week, populated whenever they have a schedule. Optional because deployments
   * before geo-chat#134 omit it, and an absent field is not an empty week.
   */
  their_slots?: AnnotatedSlot[];
  /** Absent on the same older deployments, where `both_have_schedules` still meant the conjunction. */
  viewer_has_schedule?: boolean;
  /** `limit` cut `slots` short. It never caps `their_slots`. */
  truncated: boolean;
};

/**
 * When the viewer and one other person are both free (GEO-2938).
 *
 * `days` counts forward from the server's clock, so the far edge of the range is its call rather
 * than ours — the adapter buckets by date and drops anything landing outside the drawn week.
 */
export async function getScheduleOverlaps(
  withUserId: string,
  { days, limit }: { days?: number; limit?: number },
  getPrivyIdentityToken: GetPrivyIdentityToken,
  accountKey: string | null,
  signal?: AbortSignal
) {
  const params = new URLSearchParams({ with: withUserId });
  if (days !== undefined) params.set('days', String(days));
  if (limit !== undefined) params.set('limit', String(limit));

  return geoChatRequest<ScheduleOverlapResponse>(`/matchmaking/schedule-overlaps?${params.toString()}`, {
    auth: true,
    getPrivyIdentityToken,
    accountKey,
    signal,
  });
}

/** One person the viewer could schedule with, whether or not they share a time (geo-chat#137, GEO-2937). */
export type SchedulablePerson = {
  user: DebateParticipantSummary;
  online: boolean;
  /**
   * Shared 30-minute slots, soonest first, capped by `limit`. Empty when they share none. Only
   * times still ahead when geo-chat answered (geo-chat#165), though they can pass before the next
   * fetch.
   */
  slots: ScheduleOverlapSlot[];
  /** More overlap exists than `limit` returned. */
  truncated: boolean;
  /**
   * All of their free time still ahead (geo-chat#204, GEO-3153), whether or not the viewer shares it, merged into
   * continuous windows, each flagged with whether the viewer is free for it. Committed time is
   * already taken out, and `limit` never caps it. Optional only because builds before #204 omitted
   * it; read a missing one as no free time.
   */
  their_windows?: AnnotatedSlot[];
};

/** What `/matchmaking/schedulable-people` answers. */
export type SchedulablePeopleResponse = {
  viewer_timezone: string;
  /**
   * False means the viewer has no availability saved. Since geo-chat#204 (GEO-3153) `people` is still
   * filled for them, so this flag, not an empty list, is what says so. Older builds sent nobody.
   */
  viewer_has_schedule: boolean;
  people: SchedulablePerson[];
  /** The server's candidate scan was capped. */
  truncated: boolean;
};

/**
 * Everyone, online or not, with free time in the window; those sharing a slot with the viewer come
 * first (GEO-2937).
 *
 * `spaces` narrows who is considered by membership, server-side; the calendar sends it once the
 * unfiltered list hits its cap.
 */
export async function listSchedulablePeople(
  { days, limit, spaces }: { days: number; limit: number; spaces?: string[] },
  getPrivyIdentityToken: GetPrivyIdentityToken,
  accountKey: string | null,
  signal?: AbortSignal
) {
  const params = new URLSearchParams({ days: String(days), limit: String(limit) });
  // Membership, decided server-side, so it reaches past the candidate cap. See `useSchedulablePeople`.
  if (spaces && spaces.length > 0) params.set('spaces', spaces.join(','));

  return geoChatRequest<SchedulablePeopleResponse>(`/matchmaking/schedulable-people?${params.toString()}`, {
    auth: true,
    getPrivyIdentityToken,
    accountKey,
    signal,
  });
}

/**
 * Reports that a human did something. The strict half of presence.
 *
 * Deliberately not folded into the presence heartbeat: that fires on a timer and proves only that
 * a tab exists, and conflating the two is what let the matchmaking pool fill with open tabs.
 * Fire-and-forget — a dropped report costs a slightly stale ranking and nothing else, so it must
 * never surface an error or block anything.
 */
export async function reportDebateInteraction(getPrivyIdentityToken: GetPrivyIdentityToken, accountKey: string | null) {
  return geoChatRequest<void>('/me/debate-interaction', {
    method: 'POST',
    auth: true,
    getPrivyIdentityToken,
    accountKey,
  });
}

/** geo-chat's refusal for a live request to someone online but away (GEO-3119). */
export const RECIPIENT_AWAY_CODE = 'recipient_away';

export type DebateRequestReceiptKind = 'challenge' | 'claim_request';
export type DebateRequestReceiptStage = 'delivered' | 'seen';

/**
 * Records that a live request reached this recipient's screen, or that they were there to see it
 * (GEO-3119), so an "I never got it" can be checked against the data. Idempotent on geo-chat's side,
 * and fire-and-forget here: a lost receipt must never get in the way of answering the request.
 */
export async function reportDebateRequestReceipt(
  receipt: { kind: DebateRequestReceiptKind; request_id: string; stage: DebateRequestReceiptStage },
  getPrivyIdentityToken: GetPrivyIdentityToken,
  accountKey: string | null
) {
  return geoChatRequest<void>('/me/debate-request-receipts', {
    method: 'POST',
    auth: true,
    getPrivyIdentityToken,
    accountKey,
    body: receipt,
  });
}

/**
 * Saves the zone this browser is in, so emails geo-chat sends while the person is away render in
 * it. geo-chat prefers the zone on saved availability and falls back to this one, then to UTC.
 */
export async function reportBrowserTimezone(
  getPrivyIdentityToken: GetPrivyIdentityToken,
  accountKey: string | null,
  timezone: string
) {
  return geoChatRequest<void>('/me/timezone', {
    method: 'PUT',
    body: { timezone },
    auth: true,
    getPrivyIdentityToken,
    accountKey,
  });
}

export async function updateDebateAvailability(
  availableToDebate: boolean,
  getPrivyIdentityToken: GetPrivyIdentityToken,
  accountKey: string | null
) {
  return geoChatRequest<DebateActivity>('/me/debate-availability', {
    method: 'PUT',
    body: { available_to_debate: availableToDebate },
    auth: true,
    getPrivyIdentityToken,
    accountKey,
  });
}

export async function listDebateSharePrompts(
  getPrivyIdentityToken: GetPrivyIdentityToken,
  accountKey: string | null,
  signal?: AbortSignal
) {
  return geoChatRequest<DebateSharePromptsResponse>('/me/debate-share-prompts', {
    auth: true,
    getPrivyIdentityToken,
    accountKey,
    signal,
  });
}

async function fetchDebateClaims(
  spaceId: string,
  claimIds: string[],
  getPrivyIdentityToken?: GetPrivyIdentityToken,
  accountKey?: string | null,
  signal?: AbortSignal
) {
  const query = claimIds.length > 0 ? `?claim_ids=${encodeURIComponent(claimIds.join(','))}` : '';
  return geoChatRequest<DebateClaimsResponse>(`/spaces/${spaceId}/debate-claims${query}`, {
    auth: accountKey ? true : 'optional',
    getPrivyIdentityToken,
    accountKey,
    signal,
  });
}

/**
 * How long to hold an id before asking, so a render's worth of rows travels as one request.
 *
 * A task, not a microtask: rows fire their queries from effects that react-query schedules, and
 * those do not reliably land in the same microtask. Ten milliseconds is under a frame, so nothing
 * waits perceptibly longer, and it is wide enough to catch a table committing its rows.
 */
const CLAIM_BATCH_WINDOW_MS = 10;

/**
 * The most claim ids geo-chat will accept in one request, on any endpoint that takes a list of them.
 *
 * It answers a longer list with `400 too_many_claim_ids` — "at most 50 claim IDs may be requested" —
 * and `debate-gateway` classifies that as deterministic, because no amount of reconnecting makes a
 * request that is simply too big succeed. With `retry: false` on these queries, one such rejection
 * is permanent for its key.
 *
 * This lived here as a URL-length cap of a hundred — "fifty ids is roughly 1.7KB of URL; this leaves
 * generous headroom" — which was sizing for the wrong constraint. The query string was never what
 * the server objected to.
 *
 * Exported so the callers that pre-chunk for their own reasons measure against the same number.
 * Chunking below the cap is always safe; the only unsafe thing is a second opinion about what the
 * cap is, which is what this had.
 */
export const GEO_CHAT_CLAIM_IDS_PER_REQUEST = 50;

type ClaimBatchCaller = {
  claimIds: string[];
  resolve: (value: DebateClaimsResponse) => void;
  reject: (reason: unknown) => void;
};

type ClaimBatch = {
  ids: Set<string>;
  callers: ClaimBatchCaller[];
  getPrivyIdentityToken?: GetPrivyIdentityToken;
  accountKey?: string | null;
};

const pendingClaimBatches = new Map<string, ClaimBatch>();

/**
 * Concurrent claim reads for one space, collapsed into one request.
 *
 * `ClaimDebateButton` renders once per entity row and asks only for its own claim, so a table of
 * fifty claim entities issued fifty requests to an endpoint that takes all fifty ids at once — and
 * every one of them made geo-chat resolve claim responses against the Knowledge Graph, which is
 * exactly the load that endpoint answers 503 to (GEO-2724).
 *
 * Coalescing here rather than in the hook is deliberate: every caller keeps its own react-query
 * cache entry and its own key, so no component changes and no key churn. They only share the fetch.
 *
 * Each caller is resolved with the claims **it asked for**, not the union. A caller handed a
 * superset would be a real behaviour change — `claims-page-client` derives its active debates from
 * every row in the response, and would pick up rows belonging to a sibling.
 */
function batchDebateClaims(
  spaceId: string,
  claimIds: string[],
  getPrivyIdentityToken?: GetPrivyIdentityToken,
  accountKey?: string | null
): Promise<DebateClaimsResponse> {
  // Keyed by account as well as space: two identities must never read one response, and the
  // endpoint answers differently for each (readiness is per viewer).
  const key = `${spaceId}\u0000${accountKey ?? ''}`;
  let batch = pendingClaimBatches.get(key);

  if (!batch) {
    batch = { ids: new Set(), callers: [], getPrivyIdentityToken, accountKey };
    pendingClaimBatches.set(key, batch);
    setTimeout(() => flushClaimBatch(key, spaceId), CLAIM_BATCH_WINDOW_MS);
  }

  for (const claimId of claimIds) batch.ids.add(claimId);

  return new Promise<DebateClaimsResponse>((resolve, reject) => {
    batch.callers.push({ claimIds, resolve, reject });
  });
}

function flushClaimBatch(key: string, spaceId: string) {
  const batch = pendingClaimBatches.get(key);
  if (!batch) return;
  pendingClaimBatches.delete(key);

  const ids = [...batch.ids];
  // Re-chunked here rather than trusted from the callers: this coalesces every caller for a space
  // inside the window above, so a batch can hold more ids than any one of them asked for — which is
  // how lists that were each correctly capped still added up to a rejected request.
  const chunks = chunk(ids, GEO_CHAT_CLAIM_IDS_PER_REQUEST);

  // Deliberately unsignalled. One row unmounting must not abort the request its siblings are
  // waiting on, and a caller that has gone away simply has its own promise settled into a cache
  // entry nobody reads.
  Promise.all(
    chunks.map(batchIds => fetchDebateClaims(spaceId, batchIds, batch.getPrivyIdentityToken, batch.accountKey))
  )
    .then(responses => {
      const claims = responses.flatMap(response => response.claims);
      for (const caller of batch.callers) {
        const wanted = new Set(caller.claimIds);
        caller.resolve({ claims: claims.filter(claim => wanted.has(claim.claim_entity_id)) });
      }
    })
    .catch(error => {
      for (const caller of batch.callers) caller.reject(error);
    });
}

export async function listDebateClaims(
  spaceId: string,
  claimIds: string[],
  getPrivyIdentityToken?: GetPrivyIdentityToken,
  accountKey?: string | null,
  signal?: AbortSignal
) {
  // An empty list means "every claim in this space", which is a different question and must not be
  // folded into a batch of ids — nor answered from one.
  if (claimIds.length === 0) {
    return fetchDebateClaims(spaceId, claimIds, getPrivyIdentityToken, accountKey, signal);
  }
  return batchDebateClaims(spaceId, claimIds, getPrivyIdentityToken, accountKey);
}

/**
 * Standing ready on a claim — pure intent, since GEO-2514's cutover left requests as the only route
 * into a debate. The endpoint takes no body: one used to carry a client-chosen position, and a
 * `source` discriminator briefly lived here to separate hub readiness from legacy queue joins, so
 * geo-chat rejects any body at all with 426.
 */
export async function joinDebateQueue(
  spaceId: string,
  claimId: string,
  getPrivyIdentityToken: GetPrivyIdentityToken,
  accountKey: string | null
) {
  return geoChatRequest<JoinDebateQueueResponse>(`/spaces/${spaceId}/claims/${claimId}/debate-queue`, {
    method: 'POST',
    auth: true,
    getPrivyIdentityToken,
    accountKey,
  });
}

export async function leaveDebateQueue(
  spaceId: string,
  claimId: string,
  getPrivyIdentityToken: GetPrivyIdentityToken,
  accountKey: string | null
) {
  return geoChatRequest<JoinDebateQueueResponse>(`/spaces/${spaceId}/claims/${claimId}/debate-queue`, {
    method: 'DELETE',
    auth: true,
    getPrivyIdentityToken,
    accountKey,
  });
}

export async function notifyClaimResponseIndexed(
  spaceId: string,
  claimId: string,
  responseKind: DebateResponseKind,
  position: boolean | null,
  getPrivyIdentityToken: GetPrivyIdentityToken,
  accountKey: string | null,
  signal?: AbortSignal
) {
  const request = () =>
    geoChatRequest<void>(`/spaces/${spaceId}/claims/${claimId}/response-indexed`, {
      method: 'POST',
      body: { response_kind: responseKind, position },
      auth: true,
      getPrivyIdentityToken,
      accountKey,
      signal,
    });

  for (let attempt = 0; ; attempt += 1) {
    try {
      return await request();
    } catch (error) {
      if (attempt >= 2 || !isTransientResponseNotificationError(error)) throw error;
      await waitForResponseNotificationRetry(250 * 2 ** attempt, signal);
    }
  }
}

export async function listSpaceDebates(
  spaceId: string,
  getPrivyIdentityToken?: GetPrivyIdentityToken,
  accountKey?: string | null,
  signal?: AbortSignal
) {
  return geoChatRequest<SpaceDebatesResponse>(`/spaces/${spaceId}/debates`, {
    auth: 'optional',
    getPrivyIdentityToken,
    accountKey,
    signal,
  });
}

export async function getDebate(
  debateId: string,
  getPrivyIdentityToken?: GetPrivyIdentityToken,
  accountKey?: string | null,
  signal?: AbortSignal
) {
  return geoChatRequest<Debate>(`/debates/${debateId}`, {
    auth: 'optional',
    getPrivyIdentityToken,
    accountKey,
    signal,
  });
}

/** What `POST /debates/{id}/hide` and `/unhide` answer with: the debate's visibility afterwards. */
export type DebateVisibilityResponse = {
  debate_id: string;
  hidden: boolean;
  hidden_at: string | null;
  /** Who hid it. Null when visible, or when an operator script hid it. */
  hidden_by_user_id: string | null;
  hidden_reason: string | null;
};

/** geo-chat's limit on a hide reason, in characters (`MAX_HIDE_REASON_CHARS`). */
export const DEBATE_HIDE_REASON_MAX_CHARS = 500;

/**
 * Removes a completed debate from the product (GEO-2785): it leaves every listing, and every by-id
 * read answers `debate_not_found`. geo-chat allows a participant or an editor of the debate's space,
 * and refuses anyone else with `debate_visibility_forbidden`. Idempotent. A blank reason is sent as
 * none, which is how geo-chat would read it anyway.
 */
export async function hideDebate(
  debateId: string,
  reason: string | null | undefined,
  getPrivyIdentityToken: GetPrivyIdentityToken,
  accountKey: string | null
) {
  const trimmed = reason?.trim();
  return geoChatRequest<DebateVisibilityResponse>(`/debates/${debateId}/hide`, {
    method: 'POST',
    body: trimmed ? { reason: trimmed } : {},
    auth: true,
    getPrivyIdentityToken,
    accountKey,
  });
}

/**
 * Restores a hidden debate. Narrower than {@link hideDebate}: a space editor may restore any, a
 * participant only one they hid themselves. Idempotent.
 */
export async function unhideDebate(
  debateId: string,
  getPrivyIdentityToken: GetPrivyIdentityToken,
  accountKey: string | null
) {
  return geoChatRequest<DebateVisibilityResponse>(`/debates/${debateId}/unhide`, {
    method: 'POST',
    auth: true,
    getPrivyIdentityToken,
    accountKey,
  });
}

export async function getLiveKitToken(
  debateId: string,
  getPrivyIdentityToken: GetPrivyIdentityToken,
  accountKey: string | null
) {
  return geoChatRequest<LiveKitJoinResponse>(`/debates/${debateId}/livekit-token`, {
    method: 'POST',
    auth: true,
    getPrivyIdentityToken,
    accountKey,
  });
}

export async function getRematchLiveKitToken(
  sessionId: string,
  getPrivyIdentityToken: GetPrivyIdentityToken,
  accountKey: string | null
) {
  return geoChatRequest<RematchLiveKitJoinResponse>(`/debate-rematches/${sessionId}/livekit-token`, {
    method: 'POST',
    auth: true,
    getPrivyIdentityToken,
    accountKey,
  });
}

export async function markDebateJoined(
  debateId: string,
  getPrivyIdentityToken: GetPrivyIdentityToken,
  accountKey: string | null
) {
  return geoChatRequest<Debate>(`/debates/${debateId}/joined`, {
    method: 'POST',
    auth: true,
    getPrivyIdentityToken,
    accountKey,
  });
}

export async function markDebateReady(
  debateId: string,
  getPrivyIdentityToken: GetPrivyIdentityToken,
  accountKey: string | null
) {
  return geoChatRequest<Debate>(`/debates/${debateId}/ready`, {
    method: 'POST',
    auth: true,
    getPrivyIdentityToken,
    accountKey,
  });
}

/**
 * Report that this participant's recorder is producing frames (GEO-2644).
 *
 * The debate clock waits on this rather than on `/ready` or `/joined`, both of which fire before a
 * camera is delivering anything — `/joined` deliberately so, to keep the connecting deadline about
 * room presence rather than device setup. Called from the `MediaRecorder` `start` event, which is
 * the first moment capture is genuinely underway.
 */
export async function markDebateCapturing(
  debateId: string,
  getPrivyIdentityToken: GetPrivyIdentityToken,
  accountKey: string | null
) {
  return geoChatRequest<Debate>(`/debates/${debateId}/capturing`, {
    method: 'POST',
    auth: true,
    getPrivyIdentityToken,
    accountKey,
  });
}

export async function endDebateTurn(
  debateId: string,
  turnIndex: number,
  endedAtMs: number,
  getPrivyIdentityToken: GetPrivyIdentityToken,
  accountKey: string | null
) {
  return geoChatRequest<Debate>(`/debates/${debateId}/turns/${turnIndex}/end`, {
    method: 'POST',
    body: { ended_at_ms: endedAtMs },
    auth: true,
    getPrivyIdentityToken,
    accountKey,
  });
}

/**
 * Saves the viewer's Extend / End pick for an open round (contract §5). Idempotent, changeable until
 * the round resolves, and answers with the full Debate built for the caller, so `my_pick` reflects
 * the save. `roundIndex` is in the path so a late retry can never land on the next round.
 *
 * Refusals throw `GeoChatRequestError` carrying the contract's codes: `round_not_open`,
 * `round_has_no_pick`, `round_already_resolved` (re-fetch for the outcome), `open_rounds_not_enabled`,
 * `invalid_round_pick`, `debate_forbidden`, `debate_not_found`.
 */
export async function saveOpenRoundPick(
  debateId: string,
  roundIndex: number,
  pick: OpenRoundPick,
  getPrivyIdentityToken: GetPrivyIdentityToken,
  accountKey: string | null
) {
  return geoChatRequest<Debate>(`/debates/${debateId}/rounds/${roundIndex}/pick`, {
    method: 'PUT',
    body: { pick },
    auth: true,
    getPrivyIdentityToken,
    accountKey,
  });
}

export async function abortDebate(
  debateId: string,
  getPrivyIdentityToken: GetPrivyIdentityToken,
  accountKey: string | null
) {
  return geoChatRequest<Debate>(`/debates/${debateId}/abort`, {
    method: 'POST',
    auth: true,
    getPrivyIdentityToken,
    accountKey,
  });
}

export async function cancelDebateRecording(
  debateId: string,
  getPrivyIdentityToken: GetPrivyIdentityToken,
  accountKey: string | null
) {
  return geoChatRequest<Debate>(`/debates/${debateId}/recordings/cancel`, {
    method: 'POST',
    auth: true,
    getPrivyIdentityToken,
    accountKey,
  });
}

export async function consentToDebateRematch(
  debateId: string,
  getPrivyIdentityToken: GetPrivyIdentityToken,
  accountKey: string | null
) {
  return geoChatRequest<DebateRematchSession>(`/debates/${debateId}/rematch/consent`, {
    method: 'POST',
    auth: true,
    getPrivyIdentityToken,
    accountKey,
  });
}

export async function getDebateRematch(
  sessionId: string,
  getPrivyIdentityToken: GetPrivyIdentityToken,
  accountKey: string | null,
  signal?: AbortSignal
) {
  return geoChatRequest<DebateRematchSession>(`/debate-rematches/${sessionId}`, {
    auth: true,
    getPrivyIdentityToken,
    accountKey,
    signal,
  });
}

export async function leaveDebateRematch(
  sessionId: string,
  getPrivyIdentityToken: GetPrivyIdentityToken,
  accountKey: string | null
) {
  return geoChatRequest<DebateRematchSession>(`/debate-rematches/${sessionId}/leave`, {
    method: 'POST',
    auth: true,
    getPrivyIdentityToken,
    accountKey,
  });
}

export async function listDebateRematchClaims(
  sessionId: string,
  claimIds: string[],
  getPrivyIdentityToken: GetPrivyIdentityToken,
  accountKey: string | null,
  signal?: AbortSignal
) {
  const query = claimIds.length > 0 ? `?claim_ids=${encodeURIComponent(claimIds.join(','))}` : '';
  return geoChatRequest<DebateRematchClaimsResponse>(`/debate-rematches/${sessionId}/claims${query}`, {
    auth: true,
    getPrivyIdentityToken,
    accountKey,
    signal,
  });
}

/** The most claims one `/debate-claims/debate-counts` request takes (geo-chat's own cap). */
export const CLAIM_DEBATE_COUNTS_MAX_CLAIMS = 200;

export type ClaimDebateCountsResponse = {
  /** One per claim asked about, in the order asked, zero included. */
  counts: { claim_entity_id: string; debates: number }[];
};

/**
 * GEO-3489. How many recorded debates each claim has had since its own `since` — for Today's claims,
 * which orders a section's claims by how often each was debated since it was listed.
 */
export async function getClaimDebateCounts(
  claims: { claim_entity_id: string; since: string }[],
  getPrivyIdentityToken: GetPrivyIdentityToken,
  accountKey: string | null,
  signal?: AbortSignal
) {
  return geoChatRequest<ClaimDebateCountsResponse>('/debate-claims/debate-counts', {
    method: 'POST',
    body: { claims },
    auth: true,
    getPrivyIdentityToken,
    accountKey,
    signal,
  });
}

export async function createDebateRematchRequest(
  sessionId: string,
  request: { source_space_id: string; claim_id: string; format_id: string },
  getPrivyIdentityToken: GetPrivyIdentityToken,
  accountKey: string | null
) {
  return geoChatRequest<DebateRematchActionResponse>(`/debate-rematches/${sessionId}/requests`, {
    method: 'POST',
    body: request,
    auth: true,
    getPrivyIdentityToken,
    accountKey,
  });
}

export async function acceptDebateRematchRequest(
  requestId: string,
  getPrivyIdentityToken: GetPrivyIdentityToken,
  accountKey: string | null
) {
  return geoChatRequest<DebateRematchActionResponse>(`/debate-rematch-requests/${requestId}/accept`, {
    method: 'POST',
    auth: true,
    getPrivyIdentityToken,
    accountKey,
  });
}

export async function rejectDebateRematchRequest(
  requestId: string,
  getPrivyIdentityToken: GetPrivyIdentityToken,
  accountKey: string | null
) {
  return geoChatRequest<DebateRematchActionResponse>(`/debate-rematch-requests/${requestId}/reject`, {
    method: 'POST',
    auth: true,
    getPrivyIdentityToken,
    accountKey,
  });
}

/**
 * Takes back a claim's "Recently rejected" in a rematch session (GEO-4007), so either person can
 * request it again. Either participant may, while the session is browsing. `claimId` is sent as the
 * session's `recently_rejected_claim_ids` spells it; geo-chat matches it normalized besides, and
 * answers 200 with the session even when nothing was rejected.
 */
export async function restoreRematchClaim(
  sessionId: string,
  claimId: string,
  getPrivyIdentityToken: GetPrivyIdentityToken,
  accountKey: string | null
) {
  return geoChatRequest<DebateRematchSession>(
    `/debate-rematches/${sessionId}/claim-rejections/${encodeURIComponent(claimId)}`,
    {
      method: 'DELETE',
      auth: true,
      getPrivyIdentityToken,
      accountKey,
    }
  );
}

/**
 * geo-chat accounts by profile space, in request order; spaces with no account are left out. At
 * most {@link DEBATE_PROFILE_LOOKUP_MAX} ids.
 */
export async function lookupDebateProfiles(
  profileSpaceIds: string[],
  getPrivyIdentityToken: GetPrivyIdentityToken,
  accountKey: string | null,
  signal?: AbortSignal
) {
  const response = await geoChatRequest<{ people: DebateParticipantSummary[] }>('/debate-profiles/lookup', {
    method: 'POST',
    body: { profile_space_ids: profileSpaceIds },
    auth: true,
    getPrivyIdentityToken,
    accountKey,
    signal,
  });
  return response.people;
}

export const DEBATE_PROFILE_LOOKUP_MAX = 100;

/** A geo-chat older than `profile_space_id` has no lookup route: a 404 with no error code. */
export function isDebateProfileLookupMissing(error: unknown) {
  return error instanceof GeoChatRequestError && error.status === 404 && error.code === null;
}

export async function getDebateProfile(
  profileSpaceId: string,
  getPrivyIdentityToken: GetPrivyIdentityToken,
  accountKey: string | null,
  signal?: AbortSignal
) {
  return geoChatRequest<DebateProfile>(`/debate-profiles/${profileSpaceId}`, {
    auth: 'optional',
    getPrivyIdentityToken,
    accountKey,
    signal,
  });
}

export type CreateDebateChallengeBody = {
  recipient_profile_space_id: string;
  /** Dashless. Sent from a lobby: both people must be in it (GEO-3126). */
  lobby_id?: string;
};

export async function createDebateChallenge(
  request: CreateDebateChallengeBody,
  getPrivyIdentityToken: GetPrivyIdentityToken,
  accountKey: string | null
) {
  return geoChatRequest<DebateChallenge>('/debate-challenges', {
    method: 'POST',
    body: request,
    auth: true,
    getPrivyIdentityToken,
    accountKey,
  });
}

export async function acceptDebateChallenge(
  challengeId: string,
  getPrivyIdentityToken: GetPrivyIdentityToken,
  accountKey: string | null
) {
  return geoChatRequest<DebateChallengeActionResponse>(`/debate-challenges/${challengeId}/accept`, {
    method: 'POST',
    auth: true,
    getPrivyIdentityToken,
    accountKey,
  });
}

export async function rejectDebateChallenge(
  challengeId: string,
  getPrivyIdentityToken: GetPrivyIdentityToken,
  accountKey: string | null
) {
  return geoChatRequest<DebateChallengeActionResponse>(`/debate-challenges/${challengeId}/reject`, {
    method: 'POST',
    auth: true,
    getPrivyIdentityToken,
    accountKey,
  });
}

/* -------------------------------------------------------------------------------------------------
 * Debate rooms (GEO-2941, backend GEO-2946 — geo-chat #125/#126)
 *
 * A place two named people meet during a window. The window governs entering, never leaving:
 * nothing here may evict an occupant, and `scheduled_end_at` is display only.
 * -----------------------------------------------------------------------------------------------*/

/** Why a room stopped accepting joins. A closed room is a tombstone, not a 404. */
/** `rescheduled`: the debate moved to a new time, and accepting it books a different room. */
/** `ended`: a host ended the lobby (GEO-3128). */
export type DebateRoomClosedReason = 'completed' | 'empty_idle' | 'no_show' | 'cancelled' | 'rescheduled' | 'ended';

/**
 * May the viewer open this room right now. Carried in a 200 body rather than an HTTP status, so a
 * refusal still describes itself — a stranger is `not_a_participant`, a stale link is `closed`.
 */
export type DebateRoomAccess =
  | { status: 'admitted' }
  | { status: 'not_yet_open'; opens_at: string }
  | { status: 'closed'; reason: DebateRoomClosedReason }
  | { status: 'not_a_participant' };

/**
 * Why the viewer is on their own. Server-computed, including the no-show deadline — the client
 * never derives one, so the grace periods stay a backend product decision.
 */
export type DebateRoomWaiting =
  | { reason: 'not_yet_due' }
  | { reason: 'opponent_late' }
  | { reason: 'opponent_in_another_debate' }
  | { reason: 'no_show' };

/**
 * Something a participant told the other one (GEO-3427), kept on the room so whoever is waiting in it
 * can read it. `running_late` carries when they expect to arrive; `cant_make_it` is the reason a
 * `cancelled` or `rescheduled` room closed, and is returned on the closed room for that reason.
 */
export type DebateRoomNotice = {
  user_id: string;
  kind: 'running_late' | 'cant_make_it';
  at: string;
  /** `running_late` only. geo-chat holds the room's no-show grace open until a little after this. */
  expected_at: string | null;
  note: string | null;
};

/** A reminder email Geo sent one participant about a room (GEO-3428). */
export type DebateRoomReminder = {
  /** Who it went to. */
  user_id: string;
  /** The room-open email ten minutes before, or "{other} is waiting for you" after the start. */
  kind: 'room_open' | 'opponent_waiting';
  at: string;
};

/** One nudge in a room (GEO-3428): a popup if the person nudged was on Geo, an email if not. */
export type DebateRoomNudge = {
  from_user_id: string;
  to_user_id: string;
  channel: 'popup' | 'email';
  at: string;
};

/**
 * Whether another participant is on Geo (GEO-3428), by the People tab's test: a visible tab with
 * someone at it. Nothing else about what they are doing is ever sent.
 */
export type DebateRoomParticipantPresence = {
  user_id: string;
  online: boolean;
  /** When they were last on Geo; `null` while online, and for someone never seen. */
  last_online_at: string | null;
};

export type DebateRoomView = {
  room_id: string;
  /** Never withheld. A lobby answers `not_a_participant` here; read it from `/debate-lobbies/{id}`. */
  kind?: 'debate' | 'lobby';
  access: DebateRoomAccess;
  starts_at: string;
  opens_at: string;
  /** Display only. Never read to close a room or refuse a join. */
  scheduled_end_at: string | null;
  /** The access list, as user ids. Empty for a viewer who is not admitted. */
  participants: string[];
  /**
   * Everyone the view mentions by user id, once each. Join by `sameId`: these ids are dashless, and
   * other fields may be dashed. Absent from geo-chat before GEO-3553.
   */
  people?: DebateParticipantSummary[];
  /** Everyone currently inside, per connection rather than per user. Empty unless admitted. */
  occupants: string[];
  /** `null` once both sides are present, and for a viewer not in the room themselves. */
  waiting: DebateRoomWaiting | null;
  /**
   * The debate-again session the room opens with: claim browsing, the request that starts the
   * debate, and voice all hang off it.
   *
   * `null` until someone arrives, since it is created on first join, and withheld from a viewer who
   * is not admitted — the id is a capability, and `rematch_livekit_token` trades one for a token.
   */
  rematch_session_id: string | null;
  /** Absent from a geo-chat that predates GEO-3427. Returned on a closed room too, to a participant. */
  notices?: DebateRoomNotice[];
  /**
   * Whether the viewer has arrived: joined at or after the start (GEO-3427). A look in before the
   * start does not count. Absent from an older geo-chat.
   */
  viewer_arrived?: boolean;
  /**
   * The reminders Geo sent the other participants, oldest first (GEO-3428). Only emails that had an
   * address to go to. Absent from an older geo-chat, and empty unless admitted.
   */
  reminders?: DebateRoomReminder[];
  /** Every nudge in the room, oldest first (GEO-3428). */
  nudges?: DebateRoomNudge[];
  /** Whether each other participant is on Geo now, or when they last were (GEO-3428). */
  presence?: DebateRoomParticipantPresence[];
  /**
   * When the viewer may nudge next (GEO-3428): the start before any nudge, 15 minutes after their
   * last, and `null` once they have sent both. Absent from an older geo-chat.
   */
  viewer_next_nudge_at?: string | null;
};

/** A row in "your upcoming debates". Feeds the join prompt and the Requests tab (GEO-2940). */
export type UpcomingDebateRoom = {
  room_id: string;
  starts_at: string;
  opens_at: string;
  /** The door is open now. */
  joinable: boolean;
  /** The scheduled start has passed — "starting now" rather than "at 9:00". */
  due: boolean;
  /**
   * Whether anyone else is already inside, so the prompt can say they are waiting. By the bare
   * join rule: a tab that crashed without leaving keeps it true until the room closes.
   */
  others_present: boolean;
  /**
   * Whether anyone else is inside now and alive: a current join from someone seen in the last 90
   * seconds (GEO-3450). Absent on a lobby row and from a geo-chat that predates it.
   */
  others_live?: boolean;
  /**
   * The session the room handed out, so the coordinator can tell it from a challenge's. `null`
   * before anyone joins, `undefined` on a geo-chat that predates the field.
   */
  rematch_session_id?: string | null;
  /** `lobby` for a lobby the viewer asked to be reminded of. Missing on a geo-chat that predates it. */
  kind?: 'debate' | 'lobby';
  /** The lobby's name. Absent for a two-person room. */
  name?: string;
  /**
   * The latest nudge the other debater sent the viewer as a popup, while it stands: the viewer has
   * not joined the room or said they are running late since (GEO-3428). Absent otherwise.
   */
  nudged_at?: string;
};

export type UpcomingDebateRoomsResponse = {
  rooms: UpcomingDebateRoom[];
};

export async function getDebateRoom(
  roomId: string,
  getPrivyIdentityToken: GetPrivyIdentityToken,
  accountKey: string | null,
  signal?: AbortSignal
) {
  return geoChatRequest<DebateRoomView>(`/debate-rooms/${roomId}`, {
    auth: true,
    getPrivyIdentityToken,
    accountKey,
    signal,
  });
}

/**
 * One endpoint for both halves of presence, keyed by connection rather than by user: a person with
 * the room open in two tabs who closes one has not left, and a leave keyed only by user would tell
 * their opponent they had.
 */
export async function setDebateRoomPresence(
  roomId: string,
  body: { connection_id: string; joined: boolean },
  getPrivyIdentityToken: GetPrivyIdentityToken,
  accountKey: string | null,
  /**
   * For a leave sent while the tab is going away. Occupancy is an event log with no staleness
   * window, so a cancelled leave leaves the opponent looking at "is here" indefinitely.
   */
  keepalive = false
) {
  return geoChatRequest<DebateRoomView>(`/debate-rooms/${roomId}/presence`, {
    method: 'POST',
    body,
    auth: true,
    getPrivyIdentityToken,
    accountKey,
    keepalive,
  });
}

/* -------------------------------------------------------------------------------------------------
 * Scheduled debates (GEO-2934). One person proposes, the other answers, and the second answer
 * books the room. The proposer counts as having accepted.
 * -----------------------------------------------------------------------------------------------*/

export type ScheduledDebateStatus =
  | 'pending'
  | 'accepted'
  | 'declined'
  | 'expired'
  | 'cancelled'
  /** Auto-declined because this person accepted something overlapping. Nobody turned them down. */
  | 'superseded';

/** `accepted: null` means they have not answered. */
export type ScheduledDebateParticipant = {
  user_id: string;
  accepted: boolean | null;
  /** Absent from geo-chat before GEO-3553. Dashless. */
  profile_space_id?: string;
  display_name?: string | null;
  avatar_cid?: string | null;
};

export type ScheduledDebateRequest = {
  request_id: string;
  status: ScheduledDebateStatus;
  scheduled_start_at: string;
  scheduled_end_at: string;
  /** `null` for an admin-arranged match, where neither debater invited the other. */
  invited_by_user_id: string | null;
  created_by_admin: boolean;
  proposed_by_user_id: string | null;
  reschedule_count: number;
  /** Set once everyone accepted. The room outlives the request. */
  room_id: string | null;
  participants: ScheduledDebateParticipant[];
  /** Whether the viewer is the one holding this up. */
  viewer_must_answer: boolean;
  /**
   * The time fell outside at least one debater's availability when the match was made. Only an
   * admin can book such a time (GEO-2942), so only the admin calendar reads it.
   */
  outside_availability?: boolean;
};

/** An admin asking the viewer to add availability (GEO-3228); it lapses once they add some. */
export type AvailabilityRequest = {
  /** `no_availability`: nothing set yet. `more_times`: set, but it overlaps with nobody. */
  kind: 'no_availability' | 'more_times';
  requested_by_name: string | null;
  requested_at: string;
  expires_at: string;
};

export type ScheduledDebateRequestsResponse = {
  requests: ScheduledDebateRequest[];
  /** Absent from a geo-chat that predates it. */
  availability_requests?: AvailabilityRequest[];
};

/** Accepting can fail without being an error: the slot went while you were deciding. */
export type ScheduledDebateResponseResult =
  | ({ outcome: 'recorded' } & ScheduledDebateRequest)
  | {
      outcome: 'conflict';
      conflicting_request_id: string;
      conflicting_start_at: string;
      conflicting_end_at: string;
    };

export async function listScheduledDebates(
  getPrivyIdentityToken: GetPrivyIdentityToken,
  accountKey: string | null,
  signal?: AbortSignal
) {
  return geoChatRequest<ScheduledDebateRequestsResponse>('/me/scheduled-debates', {
    auth: true,
    getPrivyIdentityToken,
    accountKey,
    signal,
  });
}

/** What `/admin/scheduled-debates` answers: every request in the window, in any status. */
export type AdminScheduledDebatesResponse = {
  matches: ScheduledDebateRequest[];
};

/** geo-chat's own ceiling on one page of the admin list. */
export const ADMIN_SCHEDULED_DEBATES_LIMIT = 200;

/**
 * Every scheduled debate starting at or after `from`, for the admin calendar (GEO-2943).
 *
 * Gated server-side on an allowlist of personal space ids (GEO-2967): a viewer not on it gets 403,
 * and a deployment with no admins configured answers 503 to everyone. Either refusal is how the
 * client learns the viewer is not an admin; there is no separate "am I an admin" read.
 */
export async function listAdminScheduledDebates(
  { from, limit }: { from: string; limit: number },
  getPrivyIdentityToken: GetPrivyIdentityToken,
  accountKey: string | null,
  signal?: AbortSignal
) {
  const params = new URLSearchParams({ from, limit: String(limit) });
  return geoChatRequest<AdminScheduledDebatesResponse>(`/admin/scheduled-debates?${params.toString()}`, {
    auth: true,
    getPrivyIdentityToken,
    accountKey,
    signal,
  });
}

/** One debater with a saved schedule, as `/admin/debate-schedules` lists them. */
export type AdminScheduledDebater = {
  user_id: string;
  /** Their IANA zone. */
  timezone: string;
  block_count: number;
  /** Absent from geo-chat before GEO-3553. Dashless. */
  profile_space_id?: string;
  display_name?: string | null;
  avatar_cid?: string | null;
};

export type AdminDebateSchedulesResponse = {
  debaters: AdminScheduledDebater[];
  total: number;
};

/** geo-chat's page ceiling for the admin schedules list. */
export const ADMIN_DEBATE_SCHEDULES_PAGE = 200;

/** Everyone who has saved availability, a page at a time (GEO-2942). Admins only. */
export async function listAdminDebateSchedules(
  { limit, offset }: { limit: number; offset: number },
  getPrivyIdentityToken: GetPrivyIdentityToken,
  accountKey: string | null,
  signal?: AbortSignal
) {
  const params = new URLSearchParams({ limit: String(limit), offset: String(offset) });
  return geoChatRequest<AdminDebateSchedulesResponse>(`/admin/debate-schedules?${params.toString()}`, {
    auth: true,
    getPrivyIdentityToken,
    accountKey,
    signal,
  });
}

/** One candidate's shared time with the person the overlap is measured from. */
export type ScheduleOverlapCandidate = {
  with: string;
  both_have_schedules: boolean;
  /** Empty when they have no saved schedule. */
  with_timezone: string;
  slots: ScheduleOverlapSlot[];
  truncated: boolean;
};

export type ScheduleOverlapBatchResponse = {
  viewer_timezone: string;
  viewer_has_schedule: boolean;
  candidates: ScheduleOverlapCandidate[];
};

/**
 * The half-hours two other people are both free (GEO-2942). The same matching a debater sees,
 * measured from `of` rather than from the caller. Admins only.
 */
export async function adminScheduleOverlaps(
  { of, users, days }: { of: string; users: string[]; days: number },
  getPrivyIdentityToken: GetPrivyIdentityToken,
  accountKey: string | null,
  signal?: AbortSignal
) {
  const params = new URLSearchParams({ of, users: users.join(','), days: String(days) });
  return geoChatRequest<ScheduleOverlapBatchResponse>(`/admin/debate-schedules/overlaps?${params.toString()}`, {
    auth: true,
    getPrivyIdentityToken,
    accountKey,
    signal,
  });
}

/**
 * Matches two debaters and invites both (GEO-2942). Whether the time is outside their availability
 * is decided by geo-chat from their stored schedules and comes back as `outside_availability`.
 */
export async function createAdminScheduledDebate(
  body: { first_user_id: string; second_user_id: string; scheduled_start_at: string; scheduled_end_at: string },
  getPrivyIdentityToken: GetPrivyIdentityToken,
  accountKey: string | null
) {
  return geoChatRequest<ScheduledDebateRequest>('/admin/scheduled-debates', {
    method: 'POST',
    body,
    auth: true,
    getPrivyIdentityToken,
    accountKey,
  });
}

/** What became of the email, as geo-notifications decided it. `no_email` is only for no address on file. */
export type AvailabilityPromptOutcome =
  'sent' | 'disabled_by_preference' | 'rate_limited' | 'channel_off' | 'failed' | 'no_email';

/**
 * `outcome` is absent from a geo-chat that predates GEO-3228, which answered `sent` alone. The person
 * can also see the request on their Requests tab whatever happened to the email.
 */
export type AdminAvailabilityPromptResponse = {
  sent: boolean;
  outcome?: AvailabilityPromptOutcome;
  variant?: 'no_availability' | 'more_times';
};

/** Emails someone asking them to set their availability (GEO-2942). Admins only. */
export async function sendAdminAvailabilityPrompt(
  userId: string,
  getPrivyIdentityToken: GetPrivyIdentityToken,
  accountKey: string | null
) {
  return geoChatRequest<AdminAvailabilityPromptResponse>('/admin/availability-prompts', {
    method: 'POST',
    body: { user_id: userId },
    auth: true,
    getPrivyIdentityToken,
    accountKey,
  });
}

export async function createScheduledDebate(
  body: { opponent_user_id: string; scheduled_start_at: string; scheduled_end_at: string },
  getPrivyIdentityToken: GetPrivyIdentityToken,
  accountKey: string | null
) {
  return geoChatRequest<ScheduledDebateRequest>('/me/scheduled-debates', {
    method: 'POST',
    body,
    auth: true,
    getPrivyIdentityToken,
    accountKey,
  });
}

/**
 * Moves a pending or accepted request to a new time. geo-chat flips who has to answer, so the other
 * debater is asked to accept the new time and emailed that it moved. An accepted debate goes back
 * to pending: its room closes and its time is freed, and accepting the new time books a new room.
 *
 * Refusals, all `409` except the last: `reschedule_refused` (five moves already, or declined,
 * expired, cancelled or superseded), `debate_already_started` (both debaters are in the room, or their debate has begun),
 * `schedule_conflict` (the viewer already has a debate then), and `403 not_a_participant`.
 */
export async function rescheduleScheduledDebate(
  requestId: string,
  /** `note` is kept on the room for the other debater; the email does not carry it (GEO-3427). */
  body: { scheduled_start_at: string; scheduled_end_at: string; note?: string },
  getPrivyIdentityToken: GetPrivyIdentityToken,
  accountKey: string | null
) {
  return geoChatRequest<ScheduledDebateRequest>(`/scheduled-debates/${requestId}/reschedule`, {
    method: 'POST',
    body,
    auth: true,
    getPrivyIdentityToken,
    accountKey,
  });
}

/** The second answer books the room, and the `recorded` outcome carries its id. */
export async function respondToScheduledDebate(
  requestId: string,
  accepted: boolean,
  getPrivyIdentityToken: GetPrivyIdentityToken,
  accountKey: string | null
) {
  return geoChatRequest<ScheduledDebateResponseResult>(`/scheduled-debates/${requestId}/response`, {
    method: 'POST',
    body: { accepted },
    auth: true,
    getPrivyIdentityToken,
    accountKey,
  });
}

/**
 * Calls a scheduled debate off (GEO-3093). While pending only whoever proposed the current time may
 * withdraw it; once accepted either debater may. geo-chat closes the room as `cancelled`, frees the
 * slot for both people and withdraws the calendar invite. A debater who cancels an agreed debate is
 * telling the other one they can't make it (GEO-3427): that is the email they get. `note` is kept on
 * the room, not put in the email.
 *
 * It refuses with `409 debate_already_started` once both debaters are in the room or their debate
 * has begun (the other one waiting inside does not stop it: they are who it releases), `409
 * request_not_cancellable` once the request is already resolved, and `409 request_not_active` once
 * its room has already closed, as a no-show say. Someone cancelling from inside the room, the one
 * waiting, sends a plain cancel: their note is not kept.
 */
export async function cancelScheduledDebate(
  requestId: string,
  getPrivyIdentityToken: GetPrivyIdentityToken,
  accountKey: string | null,
  body?: { note?: string }
) {
  return geoChatRequest<ScheduledDebateRequest>(`/scheduled-debates/${requestId}/cancel`, {
    method: 'POST',
    // No body at all without a note, as before: an older geo-chat reads none.
    body: body?.note ? body : undefined,
    auth: true,
    getPrivyIdentityToken,
    accountKey,
  });
}

/**
 * "None of these work" on the reschedule screen (GEO-3429): the viewer can't make the booked time or
 * any of the other debater's free times. geo-chat calls the debate off (cancelling it, or declining
 * an invite the viewer had not answered, with the same refusals as those) and emails the other
 * debater a few of the viewer's free times to pick from.
 */
export async function noTimeWorks(
  requestId: string,
  getPrivyIdentityToken: GetPrivyIdentityToken,
  accountKey: string | null
) {
  return geoChatRequest<ScheduledDebateRequest>(`/scheduled-debates/${requestId}/no-time-works`, {
    method: 'POST',
    auth: true,
    getPrivyIdentityToken,
    accountKey,
  });
}

/** The lateness someone can report, in minutes. geo-chat refuses anything else. */
export const RUNNING_LATE_MINUTES = [5, 10, 15] as const;
export type RunningLateMinutes = (typeof RUNNING_LATE_MINUTES)[number];

export type RunningLateResponse = { expected_at: string; note: string | null };

/**
 * Tells the other debater the viewer is running late (GEO-3427). geo-chat records it on the room,
 * emails them, and holds the room's no-show grace open until a little after `expected_at`, which is
 * `minutes` after the start (or after now, once the start has passed). Saying it again replaces it.
 *
 * Refusals: `400 invalid_late_minutes` / `note_too_long`, `403 not_a_participant`, `404
 * request_not_found`, `409 request_not_active` (not an agreed debate, or its room has closed) and
 * `409 already_joined` (the viewer already arrived: joined at or after the start), `409 too_early`
 * (the room has not opened yet), `409 debate_already_started` (their debate has begun) and `409
 * running_late_limit` (they have said it three times already for this debate).
 */
export async function reportRunningLate(
  requestId: string,
  body: { minutes: RunningLateMinutes; note?: string },
  getPrivyIdentityToken: GetPrivyIdentityToken,
  accountKey: string | null
) {
  return geoChatRequest<RunningLateResponse>(`/scheduled-debates/${requestId}/running-late`, {
    method: 'POST',
    body,
    auth: true,
    getPrivyIdentityToken,
    accountKey,
  });
}

export type NudgeDebateRoomResponse = {
  channel: DebateRoomNudge['channel'];
  at: string;
  /** When the viewer may nudge again; `null` once they have used both. */
  next_nudge_at: string | null;
};

/**
 * Nudges the other debater from a scheduled room (GEO-3428): a popup on whatever Geo page they have
 * open if they are there, an email with Join, Running late and Can't make it if not.
 *
 * Refusals, all `409` unless noted: `403 not_a_participant`, `404 room_not_found`,
 * `request_not_active` (not an agreed debate, or its room has closed), `debate_already_started`,
 * `cant_reach` (not on Geo and no email address, so nothing could reach them), `403 nudge_forbidden`
 * (a block between the two),
 * `too_early` (before the start), `not_in_room` (the viewer is not in the room now), `already_here`
 * (the other debater is), `running_late` (they said they are on their way), `nudge_too_soon` (15
 * minutes since the last) and `nudge_limit` (both used).
 */
export async function nudgeDebateRoom(
  roomId: string,
  getPrivyIdentityToken: GetPrivyIdentityToken,
  accountKey: string | null
) {
  return geoChatRequest<NudgeDebateRoomResponse>(`/debate-rooms/${roomId}/nudge`, {
    method: 'POST',
    auth: true,
    getPrivyIdentityToken,
    accountKey,
  });
}

export async function listUpcomingDebateRooms(
  getPrivyIdentityToken: GetPrivyIdentityToken,
  accountKey: string | null,
  signal?: AbortSignal
) {
  // Lobby rows are opt-in, so bundles that predate lobbies never see them.
  return geoChatRequest<UpcomingDebateRoomsResponse>('/me/debate-rooms?include=lobbies', {
    auth: true,
    getPrivyIdentityToken,
    accountKey,
    signal,
  });
}

/* Debate lobbies (GEO-3128): many-person rooms. Body ids are dashless; path ids take either. */

/** geo-chat spells uuids with and without dashes; query keys use this one form. */
export function dashlessId(id: string) {
  return id.replace(/-/g, '').toLowerCase();
}

/** A ban is not a role; it shows as `access: { status: 'banned' }`. */
export type DebateLobbyRole = 'host' | 'speaker' | 'listener';

export type DebateLobbyAccess =
  | { status: 'admitted' }
  | { status: 'not_yet_open'; opens_at: string }
  | { status: 'closed'; reason: DebateRoomClosedReason }
  | { status: 'banned' };

export type DebateLobbyMember = {
  user_id: string;
  profile_space_id: string;
  display_name: string | null;
  avatar_cid: string | null;
  role: DebateLobbyRole;
  creator: boolean;
  /** Hosting for now because no host is present. `role` stays their own. */
  acting_host: boolean;
  on_roster_since: string;
  /** Left to debate; still listed, without host powers, until back or it expires. */
  stepped_out: boolean;
  in_debate: boolean;
  /**
   * What `in_debate` is about (GEO-3130). `null` when not debating, when the viewer is not on this
   * roster, or when a moderator hid the debate. Absent from a geo-chat that predates it.
   */
  in_debate_subject?: DebateLobbyDebateSubject | null;
  /** A listener's raised hand (GEO-3134). Absent from a geo-chat that predates moderation. */
  hand_raised_at?: string | null;
  /** No completed debate yet (GEO-3126); absent from a geo-chat that predates it. */
  newcomer?: boolean;
  /** Their "available to debate" toggle, as the People tab reads it (GEO-3131). Absent from older geo-chat. */
  available_to_debate?: boolean;
  /** Who moved this listener there. Only for a hosting viewer; absent from older geo-chat. */
  moved_to_listeners?: { by: DebateLobbyPerson | null; at: string } | null;
  /** An editor of a call's space (GEO-3419); stays true after they step down. */
  space_editor?: boolean;
  /** An editor hosting because of the space: not stepped down in this call. Nobody else can act on them. */
  hosting_from_space?: boolean;
};

/** Someone in a debate pair; the partner may be off this lobby's roster. */
export type DebateLobbyPairPerson = DebateLobbyPerson & { in_lobby: boolean };

/**
 * One debate a member is in (GEO-3131): two people, or one when the partner is hidden. No debate id
 * and no claim; the claim is the members' `in_debate_subject`.
 */
export type DebateLobbyPair = {
  people: DebateLobbyPairPerson[];
  /** `null` before it starts and for a hidden debate; absent from older geo-chat. `rounds` is `null` for open rounds. */
  progress?: { round: number | null; rounds: number | null; recording: boolean } | null;
};

export type DebateLobbyDebateSubject =
  { phase: 'choosing_claim' } | { phase: 'on_claim'; claim_entity_id: string; claim_name: string; space_id: string };

/** What a host did to someone, as `viewer.last_moderation` and the log spell it (GEO-3134). */
export type DebateLobbyModerationAction =
  | 'mute'
  | 'move_to_listeners'
  | 'move_to_speakers'
  | 'kick'
  | 'ban'
  | 'unban'
  | 'promote'
  | 'remove_host'
  | 'end'
  /** Every guest without an account at once; no target (GEO-3129). */
  | 'remove_guests';

export type DebateLobbyView = {
  lobby_id: string;
  name: string;
  /** A space's call runs on a lobby row (GEO-3419). Absent from older geo-chat, which has lobbies only. */
  purpose?: 'lobby' | 'call';
  /** The owning space, for a call; `null` for a lobby. */
  call?: DebateLobbyCallDetails | null;
  access: DebateLobbyAccess;
  starts_at: string;
  opens_at: string;
  scheduled: boolean;
  /** `null` once the creator's account is deleted. */
  created_by: string | null;
  /** Hosts while no host is present; `null` whenever a host is in. */
  acting_host_id: string | null;
  /** Moves when the acting host changes. */
  hosts_changed_at: string | null;
  reminder_count: number;
  /**
   * Who RSVP'd, oldest first, capped (GEO-3463); `reminder_count` stays the true total. People blocked
   * either way are left out. Absent from a geo-chat that predates it.
   */
  going?: DebateLobbyPerson[];
  /**
   * Who runs the lobby, present or not: the creator first, the acting host last. Empty for a banned
   * viewer. Absent from older geo-chat.
   */
  hosts?: DebateLobbyPerson[];
  /** The roster, stepped-out members included, longest there first. Empty for a banned viewer. */
  members: DebateLobbyMember[];
  /** One per debate a member is in, in roster order (GEO-3131). Absent from older geo-chat. */
  debate_pairs?: DebateLobbyPair[];
  /** Live visitors without an account (GEO-3129); absent from a geo-chat that predates guests. */
  guest_count?: number;
  /** Host-picked claim list pages, in tab order (GEO-3273). Absent from older geo-chat. */
  claim_lists?: DebateLobbyClaimList[];
  /** Orders `claim_lists` against `debate.lobby_claim_lists_changed`; `null` before the first list. */
  claim_lists_as_of?: string | null;
  viewer: {
    /** `null` before the viewer's first join. */
    role: DebateLobbyRole | null;
    creator: boolean;
    /** Host powers now: a host, or the acting host. Gate host tools on this, not `role`. */
    hosting: boolean;
    reminded: boolean;
    /** Said not interested (GEO-3519); cleared by an RSVP. Absent from a geo-chat that predates it. */
    dismissed?: boolean;
    /** While in this lobby's voice: when voice stops holding off Away without input. */
    voice_away_at: string | null;
    /** This viewer has a live connection here; `false` while stepped out. */
    connected: boolean;
    stepped_out: boolean;
    /** Removed by a host and not rejoined since; the page does not join by itself. GEO-3134. */
    removed?: boolean;
    /** GEO-3134; absent from a geo-chat that predates moderation. */
    hand_raised_at?: string | null;
    /** The latest action another person took on the viewer here; never `end`. */
    last_moderation?: { action: DebateLobbyModerationAction; at: string } | null;
    /** No completed debate yet (GEO-3126); absent from a geo-chat that predates it. */
    newcomer?: boolean;
    /** Edits the call's space, so may start, stop and publish its recording (GEO-3421). */
    can_manage_recording?: boolean;
    /**
     * A host of a lobby not yet open, who may go in before it opens (GEO-4010). `access` still says
     * `not_yet_open` while they're inside. Absent from a geo-chat that predates it.
     */
    can_enter_early?: boolean;
  };
};

export type DebateLobbyPerson = {
  user_id: string;
  profile_space_id: string;
  display_name: string | null;
  avatar_cid: string | null;
};

export type DebateLobbyCallDetails = {
  space_id: string;
  space_name: string | null;
  /** The call's Call Event entity once written (GEO-3593); absent from older geo-chat. */
  entity_id?: string | null;
  /** The space's member chat room (GEO-3422); absent from geo-chat without space chat. */
  chat_room_id?: string | null;
  started_by: DebateLobbyPerson | null;
  /** GEO-3421; the same for every viewer. Absent from geo-chat without recording. */
  recording?: CallRecordingState | null;
  /** GEO-3420; absent from a geo-chat that predates scheduled calls. */
  status?: SpaceCallStatus;
  /** Scheduled calls are switched off: this one stays `not_yet_open` past its `opens_at`. */
  held?: boolean;
  /** `null` for a call started on the spot. */
  ends_at?: string | null;
  /** `null` for a call started on the spot. */
  series?: DebateCallSeries | null;
  /** `null` until a host writes one; the series description stands in meanwhile. */
  agenda?: DebateCallAgenda | null;
  /** `null` in the guest view. Reminded about the call if either reminder is set. */
  viewer?: { can_edit_agenda: boolean; reminded: boolean; series_reminded: boolean } | null;
  /** Set once the call was held and is over (GEO-3885); absent from older geo-chat. */
  past?: DebateCallPast | null;
};

/** An ended call's times and people. */
export type DebateCallPast = {
  started_at: string;
  ended_at: string;
  duration_seconds: number;
  /** Signed-in people who joined. */
  attendee_count: number;
  guest_count: number;
  /** First to join first, capped; signed out, empty until the recording is published. */
  attendees: (DebateLobbyPerson & { role: DebateLobbyRole })[];
};

/** A space call's state (GEO-3420): `scheduled` until its room opens. */
export type SpaceCallStatus = 'scheduled' | 'live' | 'cancelled' | 'ended';

export type CallRecordingStatus = 'off' | 'recording' | 'processing' | 'ready' | 'failed';

/** A call's one recording window (GEO-3421). `off` for a call never recorded. */
export type CallRecordingState = {
  status: CallRecordingStatus;
  started_at: string | null;
  /** A user id. */
  started_by: string | null;
  stopped_at: string | null;
  end_reason: 'stopped' | 'call_ended' | 'interrupted' | 'start_failed' | null;
  /** Why an `interrupted` recording stopped; `null` otherwise. Absent from older geo-chat. */
  end_detail?: 'room_closed' | 'limit_reached' | 'failed' | null;
  /** A recording can start now; not whether the viewer may. */
  can_start: boolean;
  published: boolean;
  /** Set once `ready`. */
  duration_seconds: number | null;
};

/** A space's call series: a Community Call entity on the graph (GEO-3420). */
export type DebateCallSeries = {
  /** The graph entity id, 32 hex. */
  series_id: string;
  name: string;
  /** The series' graph description: the read-only default agenda. */
  description: string | null;
  schedule: string;
  one_off: boolean;
};

export type DebateCallAgenda = {
  body: string;
  /** Sent back as `base_updated_at`, so two hosts cannot overwrite each other. */
  updated_at: string;
  updated_by: DebateLobbyPerson | null;
};

export type DebateLobbySummary = {
  lobby_id: string;
  name: string;
  scheduled: boolean;
  starts_at: string;
  opens_at: string;
  open: boolean;
  /** Every host, present or not, creator first, then the acting host. */
  hosts: DebateLobbyPerson[];
  headcount: number;
  /** Up to five present people, longest-present first. */
  avatars: DebateLobbyPerson[];
  debating_count: number;
  reminder_count: number;
  viewer_reminded: boolean;
  /**
   * The viewer said they are not interested (GEO-3519), so the Requests timeline leaves it out. An
   * RSVP clears it. Absent from a geo-chat that predates dismissals, which reads as not dismissed.
   */
  viewer_dismissed?: boolean;
  /** On the roster, stepped out included. */
  viewer_on_roster: boolean;
  /** When this row was read; orders card patches. `null` before the lobby's first broadcast; absent from older geo-chat. */
  as_of?: string | null;
};

export type DebateLobbiesResponse = { lobbies: DebateLobbySummary[] };

export async function listDebateLobbies(
  getPrivyIdentityToken: GetPrivyIdentityToken,
  accountKey: string | null,
  signal?: AbortSignal
) {
  return geoChatRequest<DebateLobbiesResponse>('/debate-lobbies', {
    // Signed out, the list a new account sees (GEO-3291); `true` signed in, so a failed token
    // exchange is an error rather than a quietly anonymous list.
    auth: accountKey ? true : 'optional',
    getPrivyIdentityToken,
    accountKey,
    signal,
  });
}

/** Where a lobby stands for the calendar (GEO-3271). An ended lobby's `open` is false, so this tells it from upcoming. */
export type DebateLobbyCalendarState = 'upcoming' | 'open' | 'ended';

/** One lobby in `GET /debate-lobbies/calendar`: the list's row, plus its state and when it ended. */
export type DebateLobbyCalendarRow = DebateLobbySummary & {
  state: DebateLobbyCalendarState;
  closed_at: string | null;
};

export type DebateLobbyCalendarResponse = { lobbies: DebateLobbyCalendarRow[] };

/**
 * Every lobby starting in `[from, to)`, soonest first (GEO-3271), with none of the list's caps and
 * ended lobbies included. Up to 35 days; a lobby ended before it opened is left out by geo-chat, as a
 * cancellation. Signed out, the range a new account sees (GEO-3517), as the list does.
 */
export async function listDebateLobbyCalendar(
  { from, to }: { from: Date; to: Date },
  getPrivyIdentityToken: GetPrivyIdentityToken,
  accountKey: string | null,
  signal?: AbortSignal
) {
  const params = new URLSearchParams({ from: from.toISOString(), to: to.toISOString() });
  return geoChatRequest<DebateLobbyCalendarResponse>(`/debate-lobbies/calendar?${params.toString()}`, {
    // As the list: `true` signed in, so a failed token exchange is an error, not an anonymous range.
    auth: accountKey ? true : 'optional',
    getPrivyIdentityToken,
    accountKey,
    signal,
  });
}

export function isLobbyNotFound(error: unknown): boolean {
  return error instanceof GeoChatRequestError && error.status === 404 && error.code === 'lobby_not_found';
}

/** 404 `lobby_not_found` for an id that is not a lobby, which includes a two-person room. */
export async function getDebateLobby(
  lobbyId: string,
  getPrivyIdentityToken: GetPrivyIdentityToken,
  accountKey: string | null,
  signal?: AbortSignal
) {
  return geoChatRequest<DebateLobbyView>(`/debate-lobbies/${lobbyId}`, {
    auth: true,
    getPrivyIdentityToken,
    accountKey,
    signal,
  });
}

/** A lobby member on one side of an "In this room" claim. */
export type DebateLobbyClaimParticipant = DebateParticipantSummary & {
  requestable: boolean;
  /** This person and the viewer already debated this claim together. Absent on older geo-chat. */
  previously_debated?: boolean;
};

/** One side of an "In this room" claim. The viewer is never counted in it. */
export type DebateLobbyClaimSide = {
  position: boolean;
  position_label: string;
  /** Other people in the room on this side. */
  total_in_room: number;
  /** Of those, how many the viewer can send a lobby-scoped request to now. */
  requestable_count: number;
  /** At most 8, requestable first. */
  participants: DebateLobbyClaimParticipant[];
};

export type DebateLobbyClaim = MatchmakingReadiness & {
  claim: DebateClaimSummary;
  /** Someone is debating this claim now, anywhere. */
  active_debate: boolean;
  /** Always two, `true` first. */
  positions: DebateLobbyClaimSide[];
};

/** `recent` when nobody in the room holds a position: recently voted claims, with empty sides. */
export type DebateLobbyClaims = {
  lobby_id: string;
  source: 'room' | 'recent';
  /** Most disagreeing pairs first. */
  claims: DebateLobbyClaim[];
  /**
   * On how many claims the viewer and each other member disagree; the viewer has no entry. `null`
   * for a guest; absent from older geo-chat.
   */
  disagreements?: { user_id: string; claims: number }[] | null;
};

/** At most this many `claimEntityIds` per read (`400 too_many_claim_ids`). */
export const LOBBY_CLAIMS_MAX_IDS = 50;

/** A claim id as the Explore filter takes it, dashless and lowercase, or null if it isn't uuid-shaped. */
export function geoChatClaimId(id: string) {
  const compact = dashlessId(id);
  return /^[0-9a-f]{32}$/.test(compact) ? compact : null;
}

/**
 * Roster members only. `404 lobby_not_found`, `403 lobby_banned`, `409 lobby_closed`,
 * `403 lobby_not_member`.
 *
 * With `claimEntityIds` (uuid-shaped only, else `400 invalid_claim_entity_id`), only those claims, one
 * entry per space row someone in the room holds a side on; `source` is then always `room` and
 * `disagreements` null.
 */
export async function getDebateLobbyClaims(
  lobbyId: string,
  getPrivyIdentityToken: GetPrivyIdentityToken,
  accountKey: string | null,
  signal?: AbortSignal,
  claimEntityIds?: readonly string[]
) {
  const query = claimEntityIds?.length ? `?claim_entity_ids=${claimEntityIds.map(dashlessId).join(',')}` : '';
  return geoChatRequest<DebateLobbyClaims>(`/debate-lobbies/${lobbyId}/claims${query}`, {
    auth: true,
    getPrivyIdentityToken,
    accountKey,
    signal,
  });
}

/* Highlights and room votes (GEO-3135). Claims are named by `DebateClaimSummary.id`. */

export type DebateLobbyHighlight = {
  claim: DebateClaimSummary;
  /** `null` once that account is deleted. */
  highlighted_by: DebateLobbyPerson | null;
  highlighted_at: string;
  /**
   * GEO-3995: the hosts' order, 0 at the top, always the array index. Missing from geo-chat before
   * #408; informational either way, as the array is already in order.
   */
  position?: number;
};

export type DebateLobbyRoomVote = {
  vote_id: string;
  claim: DebateClaimSummary;
  started_by: DebateLobbyPerson | null;
  started_at: string;
  /** Over the people in the room now; `eligible` is how many that is. */
  tally: { agree: number; disagree: number; eligible: number };
};

/** Full state, as the GET and `debate.lobby_highlights_changed` both carry it. */
export type DebateLobbyHighlights = {
  lobby_id: string;
  /** Orders the GET and events. `null` until the lobby's first highlight. */
  as_of: string | null;
  /**
   * In the hosts' order, top first (GEO-3995; geo-chat before #408 sends newest first). Any claim, on
   * an agenda or not, up to a hidden safety cap. The voted claim is always among them.
   */
  highlights: DebateLobbyHighlight[];
  room_vote: DebateLobbyRoomVote | null;
};

export type DebateLobbyHighlightsResponse = DebateLobbyHighlights & {
  /** The viewer's side on the running vote's claim: their hint, else their position. */
  viewer: { room_vote_position: boolean | null };
};

/** Roster members only, with the same refusals as `getDebateLobbyClaims`. */
export async function getDebateLobbyHighlights(
  lobbyId: string,
  getPrivyIdentityToken: GetPrivyIdentityToken,
  accountKey: string | null,
  signal?: AbortSignal
) {
  return geoChatRequest<DebateLobbyHighlightsResponse>(`/debate-lobbies/${lobbyId}/highlights`, {
    auth: true,
    getPrivyIdentityToken,
    accountKey,
    signal,
  });
}

/**
 * Where a highlight goes (GEO-3995): `after: null` at the top, `after: <debate_claim_id>` right after
 * that highlight. Moves an existing highlight; a new one goes there too. Without it a new highlight
 * goes in at the top and an existing one stays put.
 */
export type DebateLobbyHighlightPlacement = { after: string | null };

/**
 * Host only, inside the room. Highlighting is idempotent, and `409 lobby_highlight_limit` past the
 * safety cap (`details.limit`). With `placement` it also moves the highlight (`409
 * lobby_highlight_anchor_not_found` when the anchor was removed meanwhile). Without it the PUT goes
 * bodyless, which every geo-chat accepts. Removing a highlight also ends a vote on that claim.
 */
export async function setDebateLobbyHighlight(
  lobbyId: string,
  debateClaimId: string,
  highlighted: boolean,
  getPrivyIdentityToken: GetPrivyIdentityToken,
  accountKey: string | null,
  placement?: DebateLobbyHighlightPlacement
) {
  return geoChatRequest<DebateLobbyHighlights>(`/debate-lobbies/${lobbyId}/highlights/${debateClaimId}`, {
    method: highlighted ? 'PUT' : 'DELETE',
    auth: true,
    getPrivyIdentityToken,
    accountKey,
    ...(highlighted && placement ? { body: placement } : {}),
  });
}

/** `addDebateLobbyHighlight`'s answer: the state, plus the claim row it highlighted. */
export type DebateLobbyHighlightAdded = DebateLobbyHighlights & { debate_claim_id: string };

/**
 * GEO-3995. Highlight a claim by its graph ids, for a card geo-chat has no claim row for yet: geo-chat
 * finds or makes the row, then highlights it like the PUT. Host only. `debate_claim_id` names the row
 * for every later move, removal or vote. Graph refusals pass through (`claim_not_found`,
 * `claim_not_in_space`, `claim_not_supported`); `503 claim_lookup_failed` is the retryable one.
 */
export async function addDebateLobbyHighlight(
  lobbyId: string,
  body: { space_id: string; claim_entity_id: string; after?: string | null },
  getPrivyIdentityToken: GetPrivyIdentityToken,
  accountKey: string | null
) {
  return geoChatRequest<DebateLobbyHighlightAdded>(`/debate-lobbies/${lobbyId}/highlights`, {
    method: 'POST',
    auth: true,
    getPrivyIdentityToken,
    accountKey,
    body,
  });
}

/**
 * Host only. Also highlights the claim. Another running vote is `409 lobby_room_vote_running` with
 * `details: { vote_id, debate_claim_id }` unless `replace` ends it.
 */
export async function startDebateLobbyRoomVote(
  lobbyId: string,
  body: { debate_claim_id: string; replace?: boolean },
  getPrivyIdentityToken: GetPrivyIdentityToken,
  accountKey: string | null
) {
  return geoChatRequest<DebateLobbyHighlights>(`/debate-lobbies/${lobbyId}/room-vote`, {
    method: 'POST',
    auth: true,
    getPrivyIdentityToken,
    accountKey,
    body,
  });
}

/** Host only. The claim stays highlighted; an already ended vote answers with the current state. */
export async function endDebateLobbyRoomVote(
  lobbyId: string,
  voteId: string,
  getPrivyIdentityToken: GetPrivyIdentityToken,
  accountKey: string | null
) {
  return geoChatRequest<DebateLobbyHighlights>(`/debate-lobbies/${lobbyId}/room-vote/${voteId}`, {
    method: 'DELETE',
    auth: true,
    getPrivyIdentityToken,
    accountKey,
  });
}

/**
 * A claim list page on a lobby (GEO-3273): a Geo page whose collection blocks hold claims, shown as
 * its own tab. geo-chat stores only which page, from which space, and where; the graph has the rest.
 */
export type DebateLobbyClaimList = {
  /** 32 hex. */
  entity_id: string;
  /** 32 hex. The same page can hold different blocks in different spaces, so this picks the copy. */
  space_id: string;
  position: number;
  /** `null` once that account is deleted. */
  added_by: DebateLobbyPerson | null;
  added_at: string;
};

/** Full state, as the GET, every host action and `debate.lobby_claim_lists_changed` carry it. */
export type DebateLobbyClaimLists = {
  lobby_id: string;
  /** `null` before any list was saved. */
  as_of: string | null;
  /** In position order. */
  claim_lists: DebateLobbyClaimList[];
};

/** geo-chat's `MAX_CLAIM_LISTS`; a sixth is `409 lobby_claim_list_limit`. */
export const LOBBY_CLAIM_LISTS_MAX = 5;

/**
 * Host only, inside the room. Adds the page at `position` (appends when omitted), or moves it there
 * when already saved. A different `space_id` for a saved page switches it to that space's copy.
 */
export async function saveDebateLobbyClaimList(
  lobbyId: string,
  entityId: string,
  body: { space_id: string; position?: number },
  getPrivyIdentityToken: GetPrivyIdentityToken,
  accountKey: string | null
) {
  return geoChatRequest<DebateLobbyClaimLists>(`/debate-lobbies/${lobbyId}/claim-lists/${entityId}`, {
    method: 'PUT',
    body,
    auth: true,
    getPrivyIdentityToken,
    accountKey,
  });
}

/** Host only, inside the room. Idempotent; the lists after it move up. */
export async function removeDebateLobbyClaimList(
  lobbyId: string,
  entityId: string,
  getPrivyIdentityToken: GetPrivyIdentityToken,
  accountKey: string | null
) {
  return geoChatRequest<DebateLobbyClaimLists>(`/debate-lobbies/${lobbyId}/claim-lists/${entityId}`, {
    method: 'DELETE',
    auth: true,
    getPrivyIdentityToken,
    accountKey,
  });
}

/**
 * Counts the viewer's side in the tally while their on-chain write indexes; `null` is a removed
 * side. Withdrawn (`position: undefined`) when the write fails. The response-indexed report
 * replaces it either way.
 */
export async function setDebateLobbyRoomVoteHint(
  lobbyId: string,
  voteId: string,
  position: boolean | null | undefined,
  getPrivyIdentityToken: GetPrivyIdentityToken,
  accountKey: string | null
) {
  return geoChatRequest<void>(`/debate-lobbies/${lobbyId}/room-vote/${voteId}/hint`, {
    method: position === undefined ? 'DELETE' : 'PUT',
    auth: true,
    getPrivyIdentityToken,
    accountKey,
    body: position === undefined ? undefined : { position },
  });
}

/**
 * The lobby the viewer is on the roster of. `current_lobby_id` survives a step-out and is null once
 * they leave, are removed, or the lobby ends; `stepped_out` is false whenever it is null.
 */
export type DebateMyLobby = {
  current_lobby_id: string | null;
  /** The space call they are in instead (GEO-3419); at most one of the two is set. */
  current_call_id?: string | null;
  stepped_out: boolean;
};

export async function getMyDebateLobby(
  getPrivyIdentityToken: GetPrivyIdentityToken,
  accountKey: string | null,
  signal?: AbortSignal
) {
  return geoChatRequest<DebateMyLobby>('/me/debate-lobby', { auth: true, getPrivyIdentityToken, accountKey, signal });
}

/**
 * Without `starts_at` the lobby opens now. `claim_lists` are tabs it starts with, in pick order
 * (GEO-3275); more than five is `409 lobby_claim_list_limit`, and a page given twice keeps its
 * first place. Without the field the request is exactly the one before claim lists existed.
 */
export type CreateDebateLobbyRequest = {
  name: string;
  starts_at?: string;
  claim_lists?: Array<{ entity_id: string; space_id: string }>;
};

/**
 * A host's edit (GEO-3540). Fields left out stay as they are. `starts_at` only before the lobby
 * opens; `claim_lists` replaces every list, in order.
 */
export type UpdateDebateLobbyRequest = Partial<CreateDebateLobbyRequest>;

/** A new start resends everyone going their calendar invite at the new time. */
export async function updateDebateLobby(
  lobbyId: string,
  body: UpdateDebateLobbyRequest,
  getPrivyIdentityToken: GetPrivyIdentityToken,
  accountKey: string | null
) {
  return geoChatRequest<DebateLobbyView>(`/debate-lobbies/${lobbyId}`, {
    method: 'PATCH',
    body,
    auth: true,
    getPrivyIdentityToken,
    accountKey,
  });
}

/** Everyone going, oldest RSVP first, for a host (GEO-3540). `count` is every RSVP. */
export type DebateLobbyGoingList = {
  lobby_id: string;
  people: DebateLobbyPerson[];
  count: number;
};

export async function getDebateLobbyGoing(
  lobbyId: string,
  getPrivyIdentityToken: GetPrivyIdentityToken,
  accountKey: string | null,
  signal?: AbortSignal
) {
  return geoChatRequest<DebateLobbyGoingList>(`/debate-lobbies/${lobbyId}/going`, {
    auth: true,
    getPrivyIdentityToken,
    accountKey,
    signal,
  });
}

/** Without `starts_at` the lobby opens now. A start opens it 10 minutes early. */
export async function createDebateLobby(
  body: CreateDebateLobbyRequest,
  getPrivyIdentityToken: GetPrivyIdentityToken,
  accountKey: string | null
) {
  return geoChatRequest<DebateLobbyView>('/debate-lobbies', {
    method: 'POST',
    body,
    auth: true,
    getPrivyIdentityToken,
    accountKey,
  });
}

/**
 * Join or leave on one connection. A join while in another open lobby is `409
 * already_in_another_lobby` unless `leave_other_lobby` confirms leaving it. A join after a host
 * removed the viewer is `409 lobby_removed` unless `rejoin` says they chose to come back.
 */
export async function setDebateLobbyPresence(
  lobbyId: string,
  body: {
    connection_id: string;
    joined: boolean;
    leave_other_lobby?: boolean;
    rejoin?: boolean;
    /** Ends this tab's guest session in the same join, so nobody is counted twice. */
    guest_secret?: string;
  },
  getPrivyIdentityToken: GetPrivyIdentityToken,
  accountKey: string | null,
  keepalive = false
) {
  return geoChatRequest<DebateLobbyView>(`/debate-lobbies/${lobbyId}/presence`, {
    method: 'POST',
    body,
    auth: true,
    getPrivyIdentityToken,
    accountKey,
    keepalive,
  });
}

/** Why a heartbeat's connection is out of the lobby. Only `lapsed` should join again. */
export type DebateLobbyGoneReason = 'lapsed' | 'moved' | 'stepped_out' | 'ended' | 'banned' | 'removed';

export type DebateLobbyHeartbeat = {
  /** This connection's lease is live; when `false`, `reason` says why. */
  connection_alive: boolean;
  voice_away_at: string | null;
  reason: DebateLobbyGoneReason | null;
  /** Dashless; the lobby they are in now, with `moved`. */
  current_lobby_id: string | null;
  /** The space call they moved to instead (GEO-3419). */
  current_call_id?: string | null;
};

/** Renews this connection's 120s lease. Rate limited to 30 a minute per person. */
export async function sendDebateLobbyHeartbeat(
  lobbyId: string,
  body: { connection_id: string; voice_connected: boolean },
  getPrivyIdentityToken: GetPrivyIdentityToken,
  accountKey: string | null
) {
  return geoChatRequest<DebateLobbyHeartbeat>(`/debate-lobbies/${lobbyId}/heartbeat`, {
    method: 'POST',
    body,
    auth: true,
    getPrivyIdentityToken,
    accountKey,
  });
}

/**
 * Drops this connection's lease but keeps the viewer on the roster, before routing into a debate.
 * `409 lobby_not_present` when it held none. Joining again ends it.
 */
export async function stepOutOfDebateLobby(
  lobbyId: string,
  body: { connection_id: string },
  getPrivyIdentityToken: GetPrivyIdentityToken,
  accountKey: string | null
) {
  return geoChatRequest<DebateLobbyView>(`/debate-lobbies/${lobbyId}/step-out`, {
    method: 'POST',
    body,
    auth: true,
    getPrivyIdentityToken,
    accountKey,
  });
}

/** Stepped out, leave for good. Does nothing when not stepped out. */
export async function endDebateLobbyStepOut(
  lobbyId: string,
  getPrivyIdentityToken: GetPrivyIdentityToken,
  accountKey: string | null
) {
  return geoChatRequest<DebateLobbyView>(`/debate-lobbies/${lobbyId}/step-out`, {
    method: 'DELETE',
    auth: true,
    getPrivyIdentityToken,
    accountKey,
  });
}

export type DebateLobbyVoiceToken = {
  token: string;
  url: string;
  room_name: string;
  /** Hosts, the acting host and speakers; listeners subscribe only. */
  can_publish: boolean;
  /** Join with the mic off; set once the room is crowded. Always false for a listener. */
  start_muted: boolean;
  expires_at: string;
  /** A publisher in a space call (GEO-3419), or a lobby host (GEO-3507). */
  can_share_screen?: boolean;
};

/**
 * A LiveKit token for this lobby, for a connection holding a live lease. LiveKit refreshes it for
 * a connected client, so a new one is needed only to connect or fully reconnect.
 */
export async function getDebateLobbyVoiceToken(
  lobbyId: string,
  body: { connection_id: string },
  getPrivyIdentityToken: GetPrivyIdentityToken,
  accountKey: string | null
) {
  return geoChatRequest<DebateLobbyVoiceToken>(`/debate-lobbies/${lobbyId}/voice-token`, {
    method: 'POST',
    body,
    auth: true,
    getPrivyIdentityToken,
    accountKey,
  });
}

/* Guests without an account (GEO-3129, GEO-3131). No `Authorization`: a signed-in page uses the member routes. */

/** The lobby as every guest sees it: `LobbyView` without `viewer`. */
export type DebateLobbyGuestLobby = Omit<DebateLobbyView, 'viewer'>;

export type DebateLobbyGuestView = {
  lobby: DebateLobbyGuestLobby;
  /** `null` unless the lobby is open. No viewer: nothing is requestable. */
  claims: DebateLobbyClaims | null;
  /** `null` unless the lobby is open. Ordered by its own `as_of`; the view has none, so its ETag holds. */
  highlights: DebateLobbyHighlights | null;
};

/** `404 lobby_not_found`, `429 rate_limited`. Revalidates by `ETag`, so a poll is mostly a 304. */
export async function getDebateLobbyGuestView(lobbyId: string, signal?: AbortSignal) {
  return geoChatRequest<DebateLobbyGuestView>(`/debate-lobbies/${lobbyId}/guest-view`, { signal });
}

export type DebateLobbyGuestSession = {
  guest_id: string;
  /** Sent back on every guest call, and on the member join that replaces this session. */
  guest_secret: string;
  /** This page's admission of the session; heartbeat and leave name it, so an older page's calls are no-ops. */
  admission: number;
  lease_expires_at: string;
  heartbeat_interval_seconds: number;
  /** Listen-only: `can_publish` is false. */
  voice: DebateLobbyVoiceToken;
};

/**
 * Only `lapsed` should start again. `left` follows this tab's own leave or member join; `superseded`
 * means a later admission (a reload, another tab) holds the session now.
 */
export type DebateLobbyGuestGoneReason = 'lapsed' | 'removed' | 'ended' | 'left' | 'superseded';

export type DebateLobbyGuestHeartbeat = {
  alive: boolean;
  reason: DebateLobbyGuestGoneReason | null;
  lease_expires_at: string | null;
};

/**
 * Start listening, or resume with `guest_secret` after a reload or to reconnect. Refusal codes are
 * mapped in `lobbyErrorMessage`; `403 lobby_guest_removed` means a host removed this secret.
 */
export async function startDebateLobbyGuest(lobbyId: string, body: { guest_secret?: string }) {
  return geoChatRequest<DebateLobbyGuestSession>(`/debate-lobbies/${lobbyId}/guest`, { method: 'POST', body });
}

/** Renews the guest's 90s lease. Rate limited to 30 a minute per guest. */
export async function sendDebateLobbyGuestHeartbeat(
  lobbyId: string,
  body: { guest_secret: string; admission: number }
) {
  return geoChatRequest<DebateLobbyGuestHeartbeat>(`/debate-lobbies/${lobbyId}/guest/heartbeat`, {
    method: 'POST',
    body,
  });
}

/** Always `204`. Drops the guest from the count at once; a no-op for an older admission. */
export async function leaveDebateLobbyGuest(
  lobbyId: string,
  body: { guest_secret: string; admission: number },
  keepalive = false
) {
  return geoChatRequest<void>(`/debate-lobbies/${lobbyId}/guest/leave`, { method: 'POST', body, keepalive });
}

/** Host only. Removes every live guest; there is no identity to pick one by. */
export async function removeDebateLobbyGuests(
  lobbyId: string,
  getPrivyIdentityToken: GetPrivyIdentityToken,
  accountKey: string | null
) {
  return geoChatRequest<DebateLobbyView>(`/debate-lobbies/${lobbyId}/guests/remove`, {
    method: 'POST',
    auth: true,
    getPrivyIdentityToken,
    accountKey,
  });
}

/** Host only. Closes the lobby with reason `ended`. */
/**
 * `publish_recording` is a call editor's choice (GEO-3421); geo-chat refuses it from anyone else
 * without ending the call, so send it only with `viewer.can_manage_recording`.
 */
export async function endDebateLobby(
  lobbyId: string,
  getPrivyIdentityToken: GetPrivyIdentityToken,
  accountKey: string | null,
  options: { publishRecording?: boolean } = {}
) {
  return geoChatRequest<DebateLobbyView>(`/debate-lobbies/${lobbyId}/end`, {
    method: 'POST',
    body: options.publishRecording ? { publish_recording: true } : undefined,
    auth: true,
    getPrivyIdentityToken,
    accountKey,
  });
}

/**
 * One of the viewer's own marks on a lobby: `PUT` sets it, `DELETE` clears it, and either answers
 * with the lobby's view.
 */
function setDebateLobbyViewerMark(
  lobbyId: string,
  mark: 'reminder' | 'dismissal',
  on: boolean,
  getPrivyIdentityToken: GetPrivyIdentityToken,
  accountKey: string | null
) {
  return geoChatRequest<DebateLobbyView>(`/debate-lobbies/${lobbyId}/${mark}`, {
    method: on ? 'PUT' : 'DELETE',
    auth: true,
    getPrivyIdentityToken,
    accountKey,
  });
}

/** Remind me. Setting it is `409 lobby_already_open` or `409 lobby_closed` when too late. */
export async function setDebateLobbyReminder(
  lobbyId: string,
  reminded: boolean,
  getPrivyIdentityToken: GetPrivyIdentityToken,
  accountKey: string | null
) {
  return setDebateLobbyViewerMark(lobbyId, 'reminder', reminded, getPrivyIdentityToken, accountKey);
}

/**
 * Not interested (GEO-3519): the lobby leaves the viewer's Requests timeline, on every device. The
 * same answers as {@link setDebateLobbyReminder}; an RSVP clears it on geo-chat's side.
 */
export async function setDebateLobbyDismissal(
  lobbyId: string,
  dismissed: boolean,
  getPrivyIdentityToken: GetPrivyIdentityToken,
  accountKey: string | null
) {
  return setDebateLobbyViewerMark(lobbyId, 'dismissal', dismissed, getPrivyIdentityToken, accountKey);
}

/* -------------------------------------------------------------------------------------------------
 * Matchmaking hub (GEO-2514)
 * -----------------------------------------------------------------------------------------------*/

export async function listDebatePeople(
  getPrivyIdentityToken: GetPrivyIdentityToken,
  accountKey: string | null,
  signal?: AbortSignal
) {
  return geoChatRequest<DebatePeopleResponse>('/matchmaking/people', {
    // Anonymous only when there is genuinely nobody signed in, matching `listDebateClaims`. A flat
    // 'optional' would also swallow a token-exchange failure for a signed-in viewer and send the
    // request anonymously — and the anonymous answer would then be cached under their account key,
    // leaving viewer-relative fields like `can_challenge` quietly wrong with nothing to retry.
    auth: accountKey ? true : 'optional',
    getPrivyIdentityToken,
    accountKey,
    signal,
  });
}

export async function listMatchmakingClaims(
  query: MatchmakingClaimsQuery,
  getPrivyIdentityToken: GetPrivyIdentityToken,
  accountKey: string | null,
  signal?: AbortSignal
) {
  const params = new URLSearchParams();
  // GEO-2658. Capped for consistency, not to stay inside a limit: `/matchmaking/claims` has no
  // ceiling on `search` — it trims, escapes the LIKE wildcards and binds, so an over-long query is
  // answered rather than rejected. This is the only search box in debates, and the same typed
  // string shouldn't behave differently depending on which box it went into.
  //
  // `capSearchQuery` also does the work that matters more than the length: it slices by code point,
  // so a cut never lands inside a surrogate pair and hands `URLSearchParams` a lone surrogate.
  if (query.search) params.set('search', capSearchQuery(query.search));
  if (query.spaceId) params.set('space_id', query.spaceId);
  // Only when no single space is picked — see the note on the type. An empty list is left off
  // entirely: the server reads "no ids" as "no filter", which is the opposite of what an empty
  // eligible set means.
  else if (query.spaceIds?.length) params.set('space_ids', query.spaceIds.join(','));
  if (query.topicId) params.set('topic_id', query.topicId);
  else if (query.topicIds?.length) params.set('topic_ids', query.topicIds.join(','));
  if (query.rematchSessionId) params.set('rematch_session_id', query.rematchSessionId);
  if (query.filter && query.filter !== 'all') params.set('filter', query.filter);
  if (query.cursor) params.set('cursor', query.cursor);
  if (query.limit) params.set('limit', String(query.limit));

  const search = params.toString();
  return geoChatRequest<MatchmakingClaimsResponse>(`/matchmaking/claims${search ? `?${search}` : ''}`, {
    // Same as People above: anonymous only with nobody signed in, never as a fallback for a
    // signed-in viewer whose token exchange failed.
    auth: accountKey ? true : 'optional',
    getPrivyIdentityToken,
    accountKey,
    signal,
  });
}

export async function listMatchmakingMatches(
  getPrivyIdentityToken: GetPrivyIdentityToken,
  accountKey: string | null,
  signal?: AbortSignal
) {
  return geoChatRequest<MatchmakingMatchesResponse>('/matchmaking/matches', {
    auth: true,
    getPrivyIdentityToken,
    accountKey,
    signal,
  });
}

/*
 * There is no debate-intent endpoint. A position is an on-chain claim response, never something
 * the client sends, and since GEO-2740 readiness follows from holding one: geo-chat writes it from
 * `notify_claim_response_indexed`. GEO-2813 removed the last readiness switch in the app, so
 * nothing here calls `joinDebateQueue` / `leaveDebateQueue` any more. They stay as the binding for
 * endpoints geo-chat still serves, not as something the UI is expected to drive.
 */

export async function listDebateRequests(
  getPrivyIdentityToken: GetPrivyIdentityToken,
  accountKey: string | null,
  signal?: AbortSignal
) {
  return geoChatRequest<DebateRequestsResponse>('/me/debate-requests', {
    auth: true,
    getPrivyIdentityToken,
    accountKey,
    signal,
  });
}

export async function createDebateRequest(
  request: CreateDebateRequestBody,
  getPrivyIdentityToken: GetPrivyIdentityToken,
  accountKey: string | null
) {
  return geoChatRequest<DebateRequest>('/debate-requests', {
    method: 'POST',
    body: request,
    auth: true,
    getPrivyIdentityToken,
    accountKey,
  });
}

export async function withdrawDebateRequest(
  requestId: string,
  getPrivyIdentityToken: GetPrivyIdentityToken,
  accountKey: string | null
) {
  return geoChatRequest<DebateRequestActionResponse>(`/debate-requests/${requestId}/withdraw`, {
    method: 'POST',
    auth: true,
    getPrivyIdentityToken,
    accountKey,
  });
}

export async function acceptDebateRequest(
  requestId: string,
  getPrivyIdentityToken: GetPrivyIdentityToken,
  accountKey: string | null,
  formatId?: string
) {
  return geoChatRequest<DebateRequestActionResponse>(`/debate-requests/${requestId}/accept`, {
    method: 'POST',
    body: { format_id: formatId },
    auth: true,
    getPrivyIdentityToken,
    accountKey,
  });
}

export async function dismissDebateRequest(
  requestId: string,
  request: DismissDebateRequestBody,
  getPrivyIdentityToken: GetPrivyIdentityToken,
  accountKey: string | null
) {
  return geoChatRequest<DebateRequestActionResponse>(`/debate-requests/${requestId}/dismiss`, {
    method: 'POST',
    body: request,
    auth: true,
    getPrivyIdentityToken,
    accountKey,
  });
}

export async function listDebateBlocks(
  getPrivyIdentityToken: GetPrivyIdentityToken,
  accountKey: string | null,
  signal?: AbortSignal
) {
  return geoChatRequest<DebateBlocksResponse>('/me/debate-blocks', {
    auth: true,
    getPrivyIdentityToken,
    accountKey,
    signal,
  });
}

export async function blockDebateUser(
  userId: string,
  getPrivyIdentityToken: GetPrivyIdentityToken,
  accountKey: string | null
) {
  return geoChatRequest<DebateBlocksResponse>(`/me/debate-blocks/${userId}`, {
    method: 'PUT',
    auth: true,
    getPrivyIdentityToken,
    accountKey,
  });
}

export async function unblockDebateUser(
  userId: string,
  getPrivyIdentityToken: GetPrivyIdentityToken,
  accountKey: string | null
) {
  return geoChatRequest<DebateBlocksResponse>(`/me/debate-blocks/${userId}`, {
    method: 'DELETE',
    auth: true,
    getPrivyIdentityToken,
    accountKey,
  });
}

export async function listNotInterestedClaims(
  getPrivyIdentityToken: GetPrivyIdentityToken,
  accountKey: string | null,
  signal?: AbortSignal
) {
  return geoChatRequest<NotInterestedClaimsResponse>('/me/not-interested-claims', {
    auth: true,
    getPrivyIdentityToken,
    accountKey,
    signal,
  });
}

/** Idempotent: marking a claim twice keeps the first mark. */
export async function markClaimNotInterested(
  claimEntityId: string,
  getPrivyIdentityToken: GetPrivyIdentityToken,
  accountKey: string | null
) {
  return geoChatRequest<NotInterestedClaimsResponse>(`/me/not-interested-claims/${encodeURIComponent(claimEntityId)}`, {
    method: 'PUT',
    auth: true,
    getPrivyIdentityToken,
    accountKey,
  });
}

/** Idempotent: clearing a claim that was never marked is not an error. */
export async function clearClaimNotInterested(
  claimEntityId: string,
  getPrivyIdentityToken: GetPrivyIdentityToken,
  accountKey: string | null
) {
  return geoChatRequest<NotInterestedClaimsResponse>(`/me/not-interested-claims/${encodeURIComponent(claimEntityId)}`, {
    method: 'DELETE',
    auth: true,
    getPrivyIdentityToken,
    accountKey,
  });
}

export async function handleDebateSharePrompt(
  promptId: string,
  action: 'shared' | 'dismissed',
  getPrivyIdentityToken: GetPrivyIdentityToken,
  accountKey: string | null
) {
  return geoChatRequest<DebateSharePrompt>(`/debate-share-prompts/${promptId}/handled`, {
    method: 'POST',
    body: { action },
    auth: true,
    getPrivyIdentityToken,
    accountKey,
  });
}

export async function createLocalRecordingUpload(
  debateId: string,
  request: LocalRecordingUploadRequest,
  getPrivyIdentityToken: GetPrivyIdentityToken,
  accountKey: string | null
) {
  return geoChatRequest<LocalRecordingUploadResponse>(`/debates/${debateId}/recordings/local-upload-url`, {
    method: 'POST',
    body: request,
    auth: true,
    getPrivyIdentityToken,
    accountKey,
  });
}

export async function completeLocalRecordingUpload(
  debateId: string,
  request: LocalRecordingCompleteRequest,
  getPrivyIdentityToken: GetPrivyIdentityToken,
  accountKey: string | null
) {
  return geoChatRequest<RecordingCompleteResponse>(`/debates/${debateId}/recordings/local-upload-complete`, {
    method: 'POST',
    body: request,
    auth: true,
    getPrivyIdentityToken,
    accountKey,
  });
}

export async function startLocalRecordingMultipart(
  debateId: string,
  request: LocalRecordingUploadRequest,
  getPrivyIdentityToken: GetPrivyIdentityToken,
  accountKey: string | null
) {
  return geoChatRequest<LocalRecordingMultipartStartResponse>(`/debates/${debateId}/recordings/local-multipart`, {
    method: 'POST',
    body: request,
    auth: true,
    getPrivyIdentityToken,
    accountKey,
  });
}

export async function getLocalRecordingPartUrls(
  debateId: string,
  request: { filename: string; upload_id: string; part_numbers: number[] },
  getPrivyIdentityToken: GetPrivyIdentityToken,
  accountKey: string | null
) {
  const response = await geoChatRequest<{ parts: LocalRecordingPartUrl[] }>(
    `/debates/${debateId}/recordings/local-multipart/part-urls`,
    {
      method: 'POST',
      body: request,
      auth: true,
      getPrivyIdentityToken,
      accountKey,
    }
  );
  return response.parts;
}

export async function abortLocalRecordingMultipart(
  debateId: string,
  request: { filename: string; upload_id: string },
  getPrivyIdentityToken: GetPrivyIdentityToken,
  accountKey: string | null
) {
  await geoChatRequest<void>(`/debates/${debateId}/recordings/local-multipart/abort`, {
    method: 'POST',
    body: request,
    auth: true,
    getPrivyIdentityToken,
    accountKey,
  });
}

/**
 * A signed recording URL. `url` is always the one to play: the file itself, the feed rendition,
 * the preview clip's MP4, or (for `stream`) the HLS manifest. `expires_at` (RFC 3339) comes with
 * Stream URLs, which outlive the 15-minute presigns by hours; the others leave it out.
 */
export type RecordingUrlResponse = {
  url: string;
  hls_url?: string;
  dash_url?: string;
  expires_at?: string;
};

export async function getRecordingUrl(
  debateId: string,
  filename: string,
  getPrivyIdentityToken?: GetPrivyIdentityToken,
  accountKey?: string | null,
  variant?: RecordingUrlVariant
) {
  return geoChatRequest<RecordingUrlResponse>(`/debates/${debateId}/recordings/url`, {
    method: 'POST',
    // `variant` only when asked for, so every other request is byte-for-byte what it was.
    body: variant ? { filename, variant } : { filename },
    auth: 'optional',
    getPrivyIdentityToken,
    accountKey,
  });
}

/**
 * The claims geo-chat extracted from a debate (GEO-2870), as its media job committed them: the
 * turns, and the claims keyed to them by `turn_index`. Empty arrays until extraction has run.
 *
 * The fast path. These land minutes after a debate ends, where the published graph claims wait on
 * the composed video and the publish sweep (~27 min). GEO-2868 decided the debate-again flow reads
 * them from here rather than publishing anything early.
 */
export async function getDebateExtractedClaims(
  debateId: string,
  getPrivyIdentityToken?: GetPrivyIdentityToken,
  accountKey?: string | null,
  signal?: AbortSignal,
  priority?: RequestPriority
) {
  return geoChatRequest<DebateExtractedClaimsResponse>(`/debates/${debateId}/claims`, {
    auth: 'optional',
    getPrivyIdentityToken,
    accountKey,
    signal,
    priority,
  });
}

export async function getDebateMedia(
  debateId: string,
  getPrivyIdentityToken?: GetPrivyIdentityToken,
  accountKey?: string | null,
  signal?: AbortSignal
) {
  return geoChatRequest<DebateMediaResponse>(`/debates/${debateId}/media`, {
    auth: 'optional',
    getPrivyIdentityToken,
    accountKey,
    signal,
  });
}

export async function requestDebateMediaProcessing(
  debateId: string,
  getPrivyIdentityToken: GetPrivyIdentityToken,
  accountKey: string | null,
  request: DebateMediaProcessRequest = {}
) {
  return geoChatRequest<DebateMediaResponse>(`/debates/${debateId}/media/process`, {
    method: 'POST',
    body: request,
    auth: true,
    getPrivyIdentityToken,
    accountKey,
  });
}

/**
 * GEO-3925. Asks geo-chat to make the moments files for a debate that has none yet (an older debate,
 * or a cut the reel has moved past), and answers with the same media response as the GET. Readable by
 * anyone who can read the debate, so the token is sent only when signed in, as `getDebateMedia` does.
 * The server dedupes per reel: a call that changes nothing answers with the status as it stands.
 */
export async function requestDebateMomentExport(
  debateId: string,
  getPrivyIdentityToken?: GetPrivyIdentityToken,
  accountKey?: string | null
) {
  return geoChatRequest<DebateMediaResponse>(`/debates/${debateId}/media/moment-export`, {
    method: 'POST',
    auth: 'optional',
    getPrivyIdentityToken,
    accountKey,
  });
}

export async function getDebateMediaArtifactUrl(
  debateId: string,
  request: DebateMediaArtifactUrlRequest,
  getPrivyIdentityToken?: GetPrivyIdentityToken,
  accountKey?: string | null
) {
  return geoChatRequest<DebateMediaArtifactUrlResponse>(`/debates/${debateId}/media/artifacts/url`, {
    method: 'POST',
    body: request,
    auth: 'optional',
    getPrivyIdentityToken,
    accountKey,
  });
}

export async function getDebateTranscript(
  debateId: string,
  format: TranscriptFormat = 'json',
  getPrivyIdentityToken?: GetPrivyIdentityToken,
  accountKey?: string | null,
  signal?: AbortSignal,
  include: readonly TranscriptInclude[] = []
) {
  const extras = include.length > 0 ? `&include=${include.join(',')}` : '';
  return geoChatRequest<DebateTranscriptResponse>(
    `/debates/${debateId}/transcript?format=${encodeURIComponent(format)}${extras}`,
    {
      auth: 'optional',
      getPrivyIdentityToken,
      accountKey,
      signal,
    }
  );
}

export async function geoChatRequest<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const headers: Record<string, string> = {};
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  const accessToken = await accessTokenForRequest(options);
  if (accessToken) {
    headers.Authorization = `Bearer ${accessToken}`;
  }

  const response = await fetch(`${getGeoChatApiBaseUrl()}${path}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
    signal: options.signal,
    keepalive: options.keepalive,
    credentials: options.credentials,
    priority: options.priority,
  });

  if (!response.ok) {
    throw await requestError(response);
  }

  if (response.status === 204) return undefined as T;

  return response.json() as Promise<T>;
}

export class GeoChatRequestError extends Error {
  code: string | null;
  status: number;
  /** From `Retry-After`, where geo-chat sent one. */
  retryAfterMs: number | null;
  /** geo-chat's optional `error.details`, e.g. `current_lobby_id` on `already_in_another_lobby`. */
  details: Record<string, unknown> | null;

  constructor(
    message: string,
    code: string | null,
    status: number,
    retryAfterMs: number | null = null,
    details: Record<string, unknown> | null = null
  ) {
    super(message);
    this.name = 'GeoChatRequestError';
    this.code = code;
    this.status = status;
    this.retryAfterMs = retryAfterMs;
    this.details = details;
  }
}

/**
 * A geo-chat failure in analytics terms: its code and status where it has them. Never the message,
 * which is prose meant for a person and can name one.
 */
export function geoChatErrorProperties(error: unknown) {
  if (error instanceof GeoChatRequestError) {
    return { error_code: error.code, http_status: error.status, error_name: 'GeoChatRequestError' };
  }
  return {
    error_code: null,
    http_status: null,
    error_name: error instanceof Error ? error.name : typeof error,
  };
}

/**
 * A refusal from the session exchange itself, rather than from a resource.
 *
 * The two are the same status and opposite problems, and the rest of this codebase already knows
 * it: `debate-gateway` reads a 401 off a *resource* as `reauthenticate` and calls
 * {@link resetGeoChatSession}, because the stored session is handed back until it is close to
 * expiry and a server that rejected those credentials will go on rejecting them. A 401 from
 * `/auth/session` is the opposite — the credentials are fine and geo-chat does not have the account
 * yet.
 *
 * Only the second is worth waiting out, so only the second is {@link isAccountWarmingUp}. Told apart
 * by type rather than by status, because the status cannot tell them apart and the call site that
 * has to decide is a query's `retry`, a long way from either endpoint.
 *
 * Extends rather than replaces, so every `instanceof GeoChatRequestError` that already exists keeps
 * matching.
 */
export class GeoChatSessionError extends GeoChatRequestError {
  constructor(error: GeoChatRequestError) {
    super(error.message, error.code, error.status, error.retryAfterMs);
    this.name = 'GeoChatSessionError';
  }
}

/**
 * geo-chat declining to serve a read at all.
 *
 * The mechanical fact, with no claim about why. It has exactly two readings and they are the same
 * status: the viewer is not signed in, or geo-chat has not finished registering an account that is.
 * Both are named below and in `hub-states`, and both defer to this so the statuses are stated once.
 */
export function isGeoChatRefusal(error: unknown) {
  return error instanceof GeoChatRequestError && (error.status === 401 || error.status === 403);
}

/**
 * `/debate-profiles/:spaceId` for a person geo-chat has never seen — they have not signed in to
 * debate. By its code rather than its status: a 404 alone is also what a deployment without the
 * route answers (see `isMatchmakingUnavailable`), and that is a failure, not a fact about them.
 */
export function isDebateProfileMissing(error: unknown) {
  return error instanceof GeoChatRequestError && error.status === 404 && error.code === 'user_not_found';
}

/**
 * That refusal read as "not yet" rather than "not you".
 *
 * geo-chat does not know an account for a minute or two after it is created and refuses every
 * viewer-relative read until it does. Signed *out* produces the same status, so the two are told
 * apart by who is asking rather than by the status — see `isSignInRequired`, the other reading.
 *
 * 401 only, and not the 403 its sibling also accepts. The registration window answers 401; a 403 is
 * geo-chat saying this viewer may not read *this*, which is a standing fact about a space they are
 * not in rather than a wait. Reading both as "not yet" was worse than imprecise: callers act on it.
 * The claim-rows lookup would have polled a forbidden space every ten seconds for the life of the
 * tab, the matchmaking reads would have sat through a minute of retries before showing a refusal
 * that was never going to change, and the hub would have told the viewer their account was being
 * set up when it had been set up for months.
 *
 * And from the session exchange only — see {@link GeoChatSessionError}. A 401 off a resource is a
 * session the server has stopped accepting, which waiting cannot fix and which this would otherwise
 * have spent nine retries on before telling the viewer their account was being set up.
 *
 * Lives beside the error it reads because both layers need it: the hub to say what is happening,
 * and the query layer to know a failure is worth asking about again.
 */
export function isAccountWarmingUp(error: unknown) {
  return accountRefusalReason(error) !== null;
}

/** Why the session exchange refused, for a refusal that clears by itself. See `sessionRefusalReason`. */
export function accountRefusalReason(error: unknown): GeoChatRefusalReason | null {
  if (!(error instanceof GeoChatSessionError)) return null;
  return sessionRefusalReason(error.status, error.code);
}

/**
 * The same refusal behind an attempt react-query is still retrying, as well as a settled one.
 *
 * Both callers want the same thing and had each spelled it out, differently: one `||`-ing the two
 * fields and one `??`-ing them, which are not the same answer when a settled error is present and
 * is *not* a refusal. Asked once, here.
 */
export function isAccountWarmingUpQuery(query: { error?: unknown; failureReason?: unknown }) {
  return isAccountWarmingUp(query.error) || isAccountWarmingUp(query.failureReason);
}

const debatePhaseBoundaryRetryCodes = new Set([
  'rematch_not_ready',
  'recording_not_cancellable',
  'recording_not_ready',
]);

// A 429 is not retried here: its window is a minute, and the notifier waits out `Retry-After`.
function isTransientResponseNotificationError(error: unknown) {
  if (error instanceof GeoChatRequestError) {
    return error.status >= 500;
  }
  return !(error instanceof DOMException && error.name === 'AbortError');
}

function waitForResponseNotificationRetry(delayMs: number, signal?: AbortSignal) {
  if (signal?.aborted)
    return Promise.reject(signal.reason ?? new DOMException('The operation was aborted', 'AbortError'));

  return new Promise<void>((resolve, reject) => {
    const finish = () => {
      signal?.removeEventListener('abort', abort);
      resolve();
    };
    const abort = () => {
      clearTimeout(timer);
      reject(signal?.reason ?? new DOMException('The operation was aborted', 'AbortError'));
    };
    const timer = setTimeout(finish, delayMs);
    signal?.addEventListener('abort', abort, { once: true });
  });
}

export async function retryDebatePhaseBoundaryRequest<T>(request: () => Promise<T>): Promise<T> {
  try {
    return await request();
  } catch (error) {
    if (!(error instanceof GeoChatRequestError) || !error.code || !debatePhaseBoundaryRetryCodes.has(error.code)) {
      throw error;
    }
    await new Promise(resolve => setTimeout(resolve, 200));
    return request();
  }
}

async function requestError(response: Response) {
  let code: string | null = null;
  let details: Record<string, unknown> | null = null;
  let retryAfterSeconds: number | null = null;
  let message = `${response.status} ${response.statusText}`;
  try {
    const responseBody = (await response.text()).trim();
    if (responseBody) {
      try {
        const body = JSON.parse(responseBody) as {
          error?: {
            code?: string;
            message?: string;
            details?: Record<string, unknown>;
            retry_after_seconds?: unknown;
          };
        };
        code = body.error?.code ?? null;
        details = body.error?.details ?? null;
        if (typeof body.error?.retry_after_seconds === 'number') retryAfterSeconds = body.error.retry_after_seconds;
        message = body.error?.message || message;
      } catch {
        message = responseBody;
      }
    }
  } catch {
    // fall back to the status line built above
  }
  return new GeoChatRequestError(
    message,
    code,
    response.status,
    // Cross-origin, `Retry-After` is unreadable unless geo-chat exposes it; the body says it too.
    retryAfterMs(response.headers?.get('retry-after')) ??
      (retryAfterSeconds === null ? null : Math.max(0, retryAfterSeconds * 1000)),
    details
  );
}

/** `Retry-After` in milliseconds, given as delay-seconds or an HTTP date. */
function retryAfterMs(header: string | null | undefined): number | null {
  if (!header) return null;
  const seconds = Number(header);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const date = Date.parse(header);
  return Number.isNaN(date) ? null : Math.max(0, date - Date.now());
}

async function accessTokenForRequest(options: RequestOptions) {
  if (!options.auth) return null;
  if (!options.accountKey) {
    if (options.auth === 'optional') return null;
    throw new Error('Sign in to use debates.');
  }

  try {
    return await getGeoChatAccessToken(options.getPrivyIdentityToken, options.accountKey ?? null);
  } catch (error) {
    if (options.auth === 'optional') return null;
    throw error;
  }
}

export async function getGeoChatSession(
  getPrivyIdentityToken?: GetPrivyIdentityToken,
  accountKey: string | null = null
) {
  const storedRecord = loadStoredSession();
  if (
    accountKey !== null &&
    ((geoChatSessionAccountKey !== null && geoChatSessionAccountKey !== accountKey) ||
      (storedRecord && storedRecord.account_key !== accountKey))
  ) {
    resetGeoChatSession();
  }
  if (accountKey !== null) geoChatSessionAccountKey = accountKey;

  const effectiveAccountKey = accountKey ?? geoChatSessionAccountKey ?? loadStoredSession()?.account_key ?? null;
  const stored = loadSession(effectiveAccountKey);
  if (stored && new Date(stored.expires_at).getTime() > Date.now() + 30_000) {
    setGeoChatAccountStatus(effectiveAccountKey, acceptedStatus(stored.profile));
    return stored;
  }

  const requestKey = effectiveAccountKey ?? '';
  const existingRequest = geoChatSessionRequests.get(requestKey);
  if (existingRequest) return existingRequest;

  const issuedForEpoch = geoChatSessionEpoch;
  const request = (async () => {
    if (stored?.refresh_token) {
      try {
        const refreshed = await refreshGeoChatSession(stored.refresh_token);
        assertCurrentGeoChatSessionEpoch(issuedForEpoch);
        saveSession(refreshed, effectiveAccountKey);
        setGeoChatAccountStatus(effectiveAccountKey, acceptedStatus(refreshed.profile));
        return refreshed;
      } catch {
        assertCurrentGeoChatSessionEpoch(issuedForEpoch);
        removeStoredSession();
      }
    }

    const privyIdentityToken = await getPrivyIdentityToken?.();
    if (!privyIdentityToken) {
      throw new Error('Sign in to use debates.');
    }

    let session: GeoChatSession;
    try {
      session = await createGeoChatSession(privyIdentityToken);
    } catch (error) {
      const reason = accountRefusalReason(error);
      if (reason && issuedForEpoch === geoChatSessionEpoch) {
        setGeoChatAccountStatus(effectiveAccountKey, {
          kind: 'refused',
          reason,
          code: (error as GeoChatSessionError).code,
        });
      }
      throw error;
    }
    assertCurrentGeoChatSessionEpoch(issuedForEpoch);
    saveSession(session, effectiveAccountKey);
    setGeoChatAccountStatus(effectiveAccountKey, acceptedStatus(session.profile));
    return session;
  })().finally(() => {
    if (geoChatSessionRequests.get(requestKey) === request) {
      geoChatSessionRequests.delete(requestKey);
    }
  });

  geoChatSessionRequests.set(requestKey, request);
  return request;
}

export type GeoChatProfileRead =
  | { state: GeoChatProfileState }
  /** No usable session, or the read failed. `retryAfterMs` is geo-chat's, when it rate limited. */
  | { state: null; retryAfterMs: number | null };

/**
 * The profile state from `GET /auth/profile`, which never rotates the session, so the gateway
 * socket stays up. On a 401 the session is refreshed once and the read retried.
 */
export async function readGeoChatSessionProfile(
  accountKey: string,
  getPrivyIdentityToken: GetPrivyIdentityToken
): Promise<GeoChatProfileRead> {
  const inFlight = geoChatSessionRequests.get(accountKey);
  if (inFlight) {
    return inFlight.then(
      session => ({ state: session.profile?.state ?? 'attached' }),
      () => ({ state: null, retryAfterMs: null })
    );
  }

  const issuedForEpoch = geoChatSessionEpoch;
  const failed = (error: unknown): GeoChatProfileRead => ({
    state: null,
    retryAfterMs: error instanceof GeoChatRequestError ? error.retryAfterMs : null,
  });
  const read = async (session: GeoChatSession): Promise<GeoChatProfileRead> => {
    const response = await fetchGeoChatSession(`${getGeoChatApiBaseUrl()}/auth/profile`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${session.access_token}` },
    });
    if (!response.ok) throw await requestError(response);
    const { profile } = (await response.json()) as { profile: GeoChatSessionProfile | null };
    // A refresh can land while this is in flight; its session, and the status it set, are newer.
    const latest = loadSession(accountKey);
    if (issuedForEpoch === geoChatSessionEpoch && latest?.access_token === session.access_token) {
      saveSession({ ...latest, profile }, accountKey);
      setGeoChatAccountStatus(accountKey, acceptedStatus(profile));
    }
    return { state: profile?.state ?? 'attached' };
  };

  const session = loadSession(accountKey);
  if (!session) return { state: null, retryAfterMs: null };
  try {
    return await read(session);
  } catch (error) {
    const rejected =
      error instanceof GeoChatRequestError &&
      error.status === 401 &&
      (error.code === 'invalid_access_token' || error.code === 'missing_authorization');
    if (!rejected) return failed(error);
  }
  try {
    // Renewed the usual way, so it joins any exchange already in flight.
    expireStoredSession(session.access_token);
    return await read(await getGeoChatSession(getPrivyIdentityToken, accountKey));
  } catch (error) {
    return failed(error);
  }
}

/** Marks the stored session expired if it still holds `accessToken`, so the next exchange renews it. */
function expireStoredSession(accessToken: string) {
  const stored = loadStoredSession();
  if (stored?.session.access_token !== accessToken) return;
  saveSession({ ...stored.session, expires_at: new Date(0).toISOString() }, stored.account_key);
}

/** The access token every tab and request currently shares, if one is stored. */
export function getStoredGeoChatAccessToken() {
  return loadStoredSession()?.session.access_token ?? null;
}

export function resetGeoChatSession() {
  geoChatSessionEpoch += 1;
  geoChatSessionAccountKey = null;
  geoChatSessionRequests.clear();
  removeStoredSession();
}

async function getGeoChatAccessToken(getPrivyIdentityToken?: GetPrivyIdentityToken, accountKey: string | null = null) {
  if (!accountKey) throw new Error('Sign in to use debates.');
  return (await getGeoChatSession(getPrivyIdentityToken, accountKey)).access_token;
}

async function createGeoChatSession(privyToken: string): Promise<GeoChatSession> {
  const response = await fetchGeoChatSession(`${getGeoChatApiBaseUrl()}/auth/session`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${privyToken}` },
  });

  // `requestError`, not a bare `Error`: the status is the only thing that tells a caller what kind
  // of failure this is, and throwing it away made every one of them "Something went wrong". A 401
  // here is geo-chat saying it does not know this account *yet* — which it says to a viewer who has
  // only just signed up, for as long as it takes to register them.
  if (!response.ok) throw new GeoChatSessionError(await requestError(response));
  return response.json() as Promise<GeoChatSession>;
}

async function refreshGeoChatSession(refreshToken: string): Promise<GeoChatSession> {
  const response = await fetchGeoChatSession(`${getGeoChatApiBaseUrl()}/auth/session/refresh`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ refresh_token: refreshToken }),
  });

  if (!response.ok) throw new GeoChatSessionError(await requestError(response));
  return response.json() as Promise<GeoChatSession>;
}

async function fetchGeoChatSession(input: string, init: RequestInit) {
  const controller = new AbortController();
  let timeout: ReturnType<typeof setTimeout> | null = null;

  try {
    return await Promise.race([
      fetch(input, { ...init, signal: controller.signal }),
      new Promise<never>((_, reject) => {
        timeout = setTimeout(() => {
          controller.abort();
          reject(new Error('Geo Chat session request timed out.'));
        }, geoChatSessionRequestTimeoutMs);
      }),
    ]);
  } finally {
    if (timeout) clearTimeout(timeout);
  }
}

function loadSession(accountKey: string | null): GeoChatSession | null {
  const stored = loadStoredSession();
  if (!stored || (accountKey !== null && stored.account_key !== accountKey)) return null;
  return stored.session;
}

function loadStoredSession(): StoredGeoChatSession | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(geoChatSessionStorageKey);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredGeoChatSession | GeoChatSession;
    if ('session' in parsed) return parsed;
    return { account_key: null, session: parsed };
  } catch {
    return null;
  }
}

function saveSession(session: GeoChatSession, accountKey: string | null) {
  if (typeof window !== 'undefined') {
    window.localStorage.setItem(
      geoChatSessionStorageKey,
      JSON.stringify({ account_key: accountKey, session } satisfies StoredGeoChatSession)
    );
    notifySessionListeners();
  }
}

function removeStoredSession() {
  if (typeof window !== 'undefined') {
    window.localStorage.removeItem(geoChatSessionStorageKey);
    notifySessionListeners();
  }
}

const sessionListeners = new Set<() => void>();

function notifySessionListeners() {
  for (const listener of sessionListeners) listener();
}

/** Calls `listener` whenever the stored session changes, here or in another tab. */
export function subscribeGeoChatSession(listener: () => void) {
  const onStorage = (event: StorageEvent) => {
    if (event.key === geoChatSessionStorageKey) listener();
  };
  sessionListeners.add(listener);
  window.addEventListener('storage', onStorage);
  return () => {
    sessionListeners.delete(listener);
    window.removeEventListener('storage', onStorage);
  };
}

function assertCurrentGeoChatSessionEpoch(issuedForEpoch: number) {
  if (issuedForEpoch !== geoChatSessionEpoch) {
    throw new Error('Geo Chat session changed while authentication was in progress.');
  }
}

function decodeGeoChatAccessToken(token: string | undefined): { user_id?: string } | null {
  if (!token || typeof window === 'undefined' || typeof window.atob !== 'function') return null;
  const payload = token.split('.')[1];
  if (!payload) return null;

  try {
    const base64 = payload.replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), '=');
    return JSON.parse(window.atob(padded)) as { user_id?: string };
  } catch {
    return null;
  }
}

/** One past request, invite, debate or lobby in the viewer's history (GEO-3464). */
export type DebateHistoryKind = 'claim_request' | 'challenge' | 'scheduled_invite' | 'debate' | 'lobby';

export type DebateHistoryItem = {
  /** Unique across kinds, e.g. `claim_request:<uuid>`. */
  id: string;
  kind: DebateHistoryKind;
  occurred_at: string;
  /** `null` for debates, lobbies and invites the Geo team arranged, which have no sender. */
  direction: 'outgoing' | 'incoming' | null;
  /**
   * How it ended, from the viewer's side. Read through `historyOutcomeLabel`, which knows the values:
   * requests and challenges `accepted | declined | taken_by_other | cancelled | expired |
   * passed_by_everyone | unknown` (a claim request's `cancelled` can be geo-chat withdrawing it); invites
   * their status, with `declined` the viewer's own answer, `declined_by_other` the other debater's, and
   * `missed` or `unknown` for a past booking with no debate behind it; debates (finished only) `held | never_started |
   * abandoned`; lobbies `joined`.
   */
  outcome: string;
  /** geo-chat user ids of everyone else involved, the viewer left out. */
  other_user_ids: string[];
  /** The same people, named, in the same order (geo-chat#299). Optional so an older response still reads. */
  others?: DebateParticipantSummary[];
  /** The request lists' own claim shape: `claim` is the text, `id` the debate claim row. */
  claim: DebateClaimSummary | null;
  debate_id: string | null;
  /** The lobby: the one joined, or the one a request, challenge or debate was made in. */
  lobby: { room_id: string; name: string } | null;
  scheduled_start_at: string | null;
};

export type DebateHistoryResponse = {
  items: DebateHistoryItem[];
  next_cursor: string | null;
};

/** The viewer's history, newest first, a page at a time (GEO-3464). */
export async function listDebateHistory(
  cursor: string | null,
  limit: number,
  getPrivyIdentityToken: GetPrivyIdentityToken,
  accountKey: string | null,
  signal?: AbortSignal
) {
  const params = new URLSearchParams({ limit: String(limit) });
  if (cursor) params.set('cursor', cursor);
  return geoChatRequest<DebateHistoryResponse>(`/me/debate-history?${params.toString()}`, {
    auth: true,
    getPrivyIdentityToken,
    accountKey,
    signal,
  });
}

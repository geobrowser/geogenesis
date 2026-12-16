'use client';

import { Analytics } from '@vercel/analytics/react';

import * as React from 'react';

import cx from 'classnames';
import { useAtomValue } from 'jotai';
import dynamic from 'next/dynamic';
import { usePathname, useSearchParams } from 'next/navigation';

import { codeRecoveryExpected } from '~/core/auth/code-step';
import { DebateCoordinator } from '~/core/debates/debate-coordinator';
import { LastPageOutsideDebatesTracker } from '~/core/debates/lobbies/lobby-exit';
import { useDebatesHub } from '~/core/debates/matchmaking/use-debates-hub';
import { DebateMediaSessionProvider } from '~/core/debates/media-session';
import { PlaybackDiagnostics } from '~/core/debates/playback-diagnostics';
import { DebateRecordingUploadCoordinator } from '~/core/debates/recording-upload-coordinator';
import { requestsAnyModal } from '~/core/deep-links/modal-deep-link';
import { noteEmailArrival } from '~/core/deep-links/ref-email';
import { IS_DEBATES_APP } from '~/core/environment/app-variant';
import { useGraphExplorerActive } from '~/core/graph-explorer/use-graph-explorer-active';
import { useEntityCommentsPanel } from '~/core/hooks/use-entity-comments-panel';
import { useEntitySidePanel } from '~/core/hooks/use-entity-side-panel';
import { useGeoLogoutCleanup } from '~/core/hooks/use-geo-logout';
import { useHydrated } from '~/core/hooks/use-hydrated';
import { useKeyboardShortcuts } from '~/core/hooks/use-keyboard-shortcuts';
import { useOnboarding } from '~/core/hooks/use-onboarding';
import { useSticky } from '~/core/hooks/use-sticky';
import { Toast } from '~/core/hooks/use-toast';
import { NotOnLensWindow, useLensWindowActive } from '~/core/lens/lens-window';
import { ResponseConfirmingAnnouncement } from '~/core/responses/response-confirming-announcement';
import { browseSidebarShownAtom } from '~/core/state/browse-sidebar-state';
import { useDiff } from '~/core/state/diff-store';
import { useEditable } from '~/core/state/editable-store';
import { useFeatureFlag } from '~/core/state/feature-flags';
import { useLocalVotes } from '~/core/state/local-votes';
import { pendingCreatedSpaceAtom } from '~/core/state/pending-created-space';
import { pendingPersonalSpaceAtom } from '~/core/state/pending-personal-space';
import { Persistence } from '~/core/state/persistence';
import { useSaveVotesPrompt } from '~/core/state/save-votes-prompt';
import { useStatusBar } from '~/core/state/status-bar-store';
import { usePrivy } from '~/core/wallet/auth-hooks';

import { ClientOnly } from '~/design-system/client-only';
import { SlideUpBodyState } from '~/design-system/slide-up-body-state';

import { BrowseSidebar } from '~/partials/browse-sidebar/browse-sidebar';
import { MobileBrowseDrawer } from '~/partials/browse-sidebar/mobile-browse-drawer';
import { ChatLauncher } from '~/partials/chat/chat-launcher';
import { createSpaceDialogOpenAtom } from '~/partials/create-space/create-space-state';
import { DebatesShell } from '~/partials/debates-panel/debates-shell';
import { EntityStickyHeaderHost } from '~/partials/entity-page/entity-sticky-header-host';
import { PersonalProfileCreatePostSidePanelSync } from '~/partials/entity-page/personal-profile-create-post-side-panel-sync';
import { GovernanceReopenEditLoadingBar } from '~/partials/governance/governance-reopen-edit-loading-bar';
import { AccountCluster } from '~/partials/left-nav/account-cluster';
import {
  APP_FRAME_COLUMN_CLASS,
  APP_FRAME_COLUMN_PENDING_CLASS,
  APP_SHELL_GUTTER_PENDING_CLASS,
  AppFrameMat,
  CLAIM_PAGE_FRAME_COLUMN_CLASS,
  CLAIM_PAGE_PENDING_COLUMN_CLASS,
  EXPLORE_REDESIGN_SWAP_PENDING_CLASS,
  LEFT_NAV_SLOT_PENDING_CLASS,
  PAGE_OWNS_HEAD_NAVBAR_PENDING_CLASS,
  appShellGutterClass,
  isFramedPath,
} from '~/partials/left-nav/app-frame';
import { LeftNav } from '~/partials/left-nav/left-nav';
import { LeftNavDrawer } from '~/partials/left-nav/left-nav-drawer';
import { LeftNavDrawerContext, type LeftNavDrawerControl } from '~/partials/left-nav/left-nav-drawer-context';
import { LEFT_NAV_RAIL_WIDTH_PX, LEFT_NAV_WIDTH_PX } from '~/partials/left-nav/left-nav-widths';
import { Main } from '~/partials/main';
import { Navbar } from '~/partials/navbar/navbar';
import { stepAtom as onboardingStepAtom } from '~/partials/onboarding/onboarding-atoms';
import { shouldMountOnboardingDialog } from '~/partials/onboarding/onboarding-dialog-visibility';
import { PendingActionsRunner } from '~/partials/pending-actions-runner';
import { LocalVotesSaver } from '~/partials/save-votes/local-votes-saver';
import { SignInBoxGate } from '~/partials/sign-in/sign-in-box-gate';
import { AskEditorDialog } from '~/partials/space-page/ask-editor-dialog';

import { PageViewTracker } from '~/app/page-view-tracker';
import {
  claimPageOwnsHeadAtom,
  entitySidePanelWantsEditAtom,
  exploreDebateClaimsPanelAtom,
  rankingFullscreenActiveAtom,
  rankingFullscreenFocusTargetAtom,
} from '~/atoms';
import { feedTopicsAtom } from '~/atoms/onboarding-feed-topics';
import { postOnboardingRedirectAtom } from '~/atoms/post-onboarding-redirect';

// Opened on demand, so none of these is needed to paint or hydrate a page. Each renders nothing
// until something opens it, which is also what the server rendered, so there is nothing to mismatch.
const CreateSpaceDialog = dynamic(
  () => import('~/partials/create-space/create-space-dialog').then(m => ({ default: m.CreateSpaceDialog })),
  { ssr: false }
);
const EntitySidePanel = dynamic(
  () => import('~/partials/entity-page/entity-side-panel').then(m => ({ default: m.EntitySidePanel })),
  { ssr: false }
);
const EntityCommentsPanelHost = dynamic(
  () => import('~/partials/comments/entity-comments-panel-host').then(m => ({ default: m.EntityCommentsPanelHost })),
  { ssr: false }
);
const ExploreDebateClaimsPanelHost = dynamic(
  () =>
    import('~/partials/explore/explore-debate-claims-panel-host').then(m => ({
      default: m.ExploreDebateClaimsPanelHost,
    })),
  { ssr: false }
);
const FeatureFlagsDialog = dynamic(
  () => import('~/partials/feature-flags/feature-flags-dialog').then(m => ({ default: m.FeatureFlagsDialog })),
  { ssr: false }
);
const FlowBar = dynamic(() => import('~/partials/review/flow-bar').then(m => ({ default: m.FlowBar })), { ssr: false });
const StatusBar = dynamic(() => import('~/partials/review/status-bar').then(m => ({ default: m.StatusBar })), {
  ssr: false,
});
const SaveVotesSheet = dynamic(
  () => import('~/partials/save-votes/save-votes-sheet').then(m => ({ default: m.SaveVotesSheet })),
  { ssr: false }
);
const SearchDialog = dynamic(() => import('~/partials/search').then(m => ({ default: m.SearchDialog })), {
  ssr: false,
});

const OnboardingDialog = dynamic(
  () => import('~/partials/onboarding/dialog').then(m => ({ default: m.OnboardingDialog })),
  { ssr: false }
);

const PendingPersonalSpaceRunner = dynamic(
  () =>
    import('~/partials/onboarding/pending-personal-space-runner').then(m => ({
      default: m.PendingPersonalSpaceRunner,
    })),
  { ssr: false }
);

const PendingTopicFollowsRunner = dynamic(
  () =>
    import('~/partials/onboarding/pending-topic-follows-runner').then(m => ({
      default: m.PendingTopicFollowsRunner,
    })),
  { ssr: false }
);

const PendingCreatedSpaceRunner = dynamic(
  () =>
    import('~/partials/create-space/pending-created-space-runner').then(m => ({
      default: m.PendingCreatedSpaceRunner,
    })),
  { ssr: false }
);

const PendingCreatedSpaceStatus = dynamic(
  () =>
    import('~/partials/create-space/pending-created-space-status').then(m => ({
      default: m.PendingCreatedSpaceStatus,
    })),
  { ssr: false }
);

const PostAuthRedirect = dynamic(
  () => import('~/partials/post-auth-redirect').then(m => ({ default: m.PostAuthRedirect })),
  { ssr: false }
);

const DeepLinkHandler = dynamic(
  () => import('~/partials/deep-links/deep-link-handler').then(m => ({ default: m.DeepLinkHandler })),
  { ssr: false }
);

const CodeStepRecovery = dynamic(
  () => import('~/core/auth/code-step-recovery').then(m => ({ default: m.CodeStepRecovery })),
  { ssr: false }
);

const ReviewChanges = dynamic(
  () => import('~/partials/review/review-changes').then(m => ({ default: m.ReviewChanges })),
  { ssr: false }
);

const DebatesHubPanel = dynamic(
  () => import('~/core/debates/matchmaking/debates-hub-panel').then(m => ({ default: m.DebatesHubPanel })),
  { ssr: false }
);

// Each lazy piece below mounts only once what it serves exists, and stays mounted afterwards so its
// state and exit animations survive. Mounting is what fetches the chunk, so before this every page
// paid for all of them straight after hydration.

function CreateSpaceDialogGate() {
  const open = useAtomValue(createSpaceDialogOpenAtom);
  return useSticky(open) ? <CreateSpaceDialog /> : null;
}

function EntitySidePanelGate() {
  const { sidePanelTarget } = useEntitySidePanel();
  return useSticky(sidePanelTarget !== null) ? <EntitySidePanel /> : null;
}

function EntityCommentsPanelGate() {
  const { commentsTarget } = useEntityCommentsPanel();
  return useSticky(commentsTarget !== null) ? <EntityCommentsPanelHost /> : null;
}

function ExploreDebateClaimsPanelGate() {
  const target = useAtomValue(exploreDebateClaimsPanelAtom);
  return useSticky(target !== null) ? <ExploreDebateClaimsPanelHost /> : null;
}

// Opens from /feature-flags or Cmd/Ctrl+Shift+F. The listener lives in the dialog once it is loaded;
// until then this one catches the first press and hands the dialog an open state to start from.
function FeatureFlagsGate() {
  const pathname = usePathname();
  const [pressed, setPressed] = React.useState(false);
  const mounted = useSticky(pathname === '/feature-flags' || pressed);

  React.useEffect(() => {
    if (mounted) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || !event.shiftKey || event.key.toLowerCase() !== 'f') return;
      event.preventDefault();
      setPressed(true);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mounted]);

  return mounted ? <FeatureFlagsDialog defaultShortcutOpen={pressed} /> : null;
}

function FlowBarGate() {
  const { editable } = useEditable();
  const sidePanelWantsEdit = useAtomValue(entitySidePanelWantsEditAtom);
  return useSticky(editable || sidePanelWantsEdit) ? <FlowBar /> : null;
}

function StatusBarGate() {
  const {
    state: { reviewState },
  } = useStatusBar();
  return useSticky(reviewState !== 'idle' && reviewState !== 'reviewing') ? <StatusBar /> : null;
}

function ReviewChangesGate() {
  const { isReviewOpen } = useDiff();
  const {
    state: { reviewState },
  } = useStatusBar();
  return useSticky(isReviewOpen || reviewState !== 'idle') ? <ReviewChanges /> : null;
}

// Also shows itself to a signed-out visitor who already has local votes (the return-visit prompt).
function SaveVotesGate() {
  // The sheet mounts only once there is something to ask, often pages after the landing, so whether
  // the visit came from one of our emails is noted here, on arrival (GEO-3374).
  React.useEffect(() => noteEmailArrival(), []);
  const prompt = useSaveVotesPrompt();
  const { votes } = useLocalVotes();
  const { ready, authenticated } = usePrivy();
  return useSticky(prompt !== null || (ready && votes.length > 0 && !authenticated)) ? <SaveVotesSheet /> : null;
}

function OnboardingGate() {
  const { isOnboardingVisible } = useOnboarding();
  const step = useAtomValue(onboardingStepAtom);
  return useSticky(shouldMountOnboardingDialog(isOnboardingVisible, step)) ? <OnboardingDialog /> : null;
}

function PendingPersonalSpaceGate() {
  const pending = useAtomValue(pendingPersonalSpaceAtom);
  return useSticky(pending !== null) ? <PendingPersonalSpaceRunner /> : null;
}

function PendingTopicFollowsGate() {
  const held = useAtomValue(feedTopicsAtom);
  return useSticky((held?.topics?.length ?? 0) > 0) ? <PendingTopicFollowsRunner /> : null;
}

function PendingCreatedSpaceGate() {
  const pending = useAtomValue(pendingCreatedSpaceAtom);
  const mounted = useSticky(pending !== null);
  return mounted ? (
    <>
      <PendingCreatedSpaceRunner />
      <PendingCreatedSpaceStatus />
    </>
  ) : null;
}

function PostAuthRedirectGate() {
  const redirect = useAtomValue(postOnboardingRedirectAtom);
  return useSticky(redirect !== null) ? <PostAuthRedirect /> : null;
}

// Every deep link is a `?modal=` URL.
function DeepLinkGate() {
  const searchParams = useSearchParams();
  return useSticky(requestsAnyModal(searchParams)) ? <DeepLinkHandler /> : null;
}

// A page that may pick up a code step another page left (GEO-3573). Read once, at mount.
function CodeStepRecoveryGate() {
  const [reloaded] = React.useState(codeRecoveryExpected);
  return reloaded ? <CodeStepRecovery /> : null;
}

function DebatesHubGate() {
  const { isOpen } = useDebatesHub();
  return useSticky(isOpen) ? <DebatesHubPanel /> : null;
}

/**
 * The navbar, sidebar and page column. Kept out of `App` so only this re-renders when the path
 * changes: the graph explorer route has no chrome.
 */
function AppChrome({
  openSearch,
  search,
  mobileBrowseOpen,
  setMobileBrowseOpen,
  children,
}: {
  openSearch: () => void;
  /** The search dialog, when open. */
  search: React.ReactNode;
  mobileBrowseOpen: boolean;
  setMobileBrowseOpen: (open: boolean) => void;
  children: React.ReactNode;
}) {
  const mobileBrowseButtonRef = React.useRef<HTMLButtonElement>(null);
  const navbarRef = React.useRef<HTMLElement>(null);
  const sidebarOpen = useAtomValue(browseSidebarShownAtom);
  const graphExplorerActive = useGraphExplorerActive();
  const fullscreenActive = useAtomValue(rankingFullscreenActiveAtom) || graphExplorerActive;
  const rankingFullscreenFocusTarget = useAtomValue(rankingFullscreenFocusTargetAtom);

  const lensWindow = useLensWindowActive();
  // The redesigned claim page draws its own head (GEO-3974).
  const claimPageOwnsHead = useAtomValue(claimPageOwnsHeadAtom);
  // GEO-3965: the left nav, its phone drawer and the account cluster replace the browse sidebar and
  // the navbar's controls. Off, everything below renders exactly as before.
  const redesign = useFeatureFlag('exploreRedesign');
  // GEO-3966: Explore's feed head (tabs, sort, filter, and ☰ on phones) takes the navbar's place there.
  const pathname = usePathname();
  // The redesigned claim page draws its own head too (GEO-3974); neither gets the navbar or the gutter.
  const pageOwnsHead = (redesign && pathname === '/explore') || claimPageOwnsHead;
  const drawerControl = React.useMemo<LeftNavDrawerControl | null>(
    () =>
      redesign ? { open: mobileBrowseOpen, setOpen: setMobileBrowseOpen, triggerRef: mobileBrowseButtonRef } : null,
    [redesign, mobileBrowseOpen, setMobileBrowseOpen]
  );
  // The prototype's white panel on the nav's gray, on Explore only (see `AppFrameMat`).
  const framedPath = !fullscreenActive && isFramedPath(pathname);
  // The claim page (GEO-3974) sits in the same panel: `claimPageOwnsHead` is set only while it is on screen.
  const framed = redesign && !fullscreenActive && (isFramedPath(pathname) || claimPageOwnsHead);
  // The flag is only read after hydration; until then the head script's mark on <html> draws the
  // frame, so the column doesn't move down when it arrives (see app-frame-prepaint.ts).
  const hydrated = useHydrated();
  // Explore's own head under the redesign, until the flag is read: the mark hides the navbar and the
  // gutter from the first paint, so the column doesn't jump up 44px at hydration.
  const pageOwnsHeadPending = !hydrated && pathname === '/explore';

  React.useEffect(() => {
    if (fullscreenActive) setMobileBrowseOpen(false);
  }, [fullscreenActive, setMobileBrowseOpen]);

  // The Geo Lens publish window is a small popup with nothing to navigate to.
  if (lensWindow) return <div className="min-w-0 flex-1">{children}</div>;

  return (
    <>
      <div
        className={cx(
          'mobile:hidden',
          !redesign && !hydrated && LEFT_NAV_SLOT_PENDING_CLASS,
          !hydrated && EXPLORE_REDESIGN_SWAP_PENDING_CLASS
        )}
      >
        {!fullscreenActive && (redesign ? <LeftNav onSearch={openSearch} framed={framed} /> : <BrowseSidebar />)}
      </div>
      {/* The claim page's head takes the navbar's place (see `claimPageOwnsHeadAtom`). The atom is set
          in an effect, after hydration; the :has rule hides the navbar from the page's first render.
          The server HTML is today's claim page (the flag is read after hydration), so until then
          `CLAIM_PAGE_PENDING_COLUMN_CLASS` lays the column out as the redesigned page will. */}
      <div
        className={cx(
          'flex min-w-0 flex-1 flex-col [&:has([data-claim-page])_[data-app-navbar]]:hidden',
          framed ? APP_FRAME_COLUMN_CLASS : framedPath && !hydrated && APP_FRAME_COLUMN_PENDING_CLASS,
          pageOwnsHeadPending && PAGE_OWNS_HEAD_NAVBAR_PENDING_CLASS,
          !hydrated && CLAIM_PAGE_PENDING_COLUMN_CLASS,
          !hydrated && EXPLORE_REDESIGN_SWAP_PENDING_CLASS,
          redesign && CLAIM_PAGE_FRAME_COLUMN_CLASS
        )}
      >
        {!graphExplorerActive && !pageOwnsHead && (
          <Navbar
            browseOpen={mobileBrowseOpen && !fullscreenActive}
            browseButtonRef={mobileBrowseButtonRef}
            navbarRef={navbarRef}
            onBrowseClick={() => setMobileBrowseOpen(true)}
            onSearchClick={openSearch}
            hideLogo={sidebarOpen && !fullscreenActive}
            showBrowseButton={!fullscreenActive}
            redesign={redesign}
          />
        )}
        {/* After the head and before the page, so focus order matches where it sits on a phone. */}
        {redesign ? (
          <AccountCluster hidden={fullscreenActive} hiddenOnPhones={claimPageOwnsHead} framed={framed} />
        ) : null}
        {redesign ? (
          <LeftNavDrawer
            open={mobileBrowseOpen && !fullscreenActive}
            fallbackFocusRef={navbarRef}
            fullscreenFocusTarget={rankingFullscreenFocusTarget}
            onOpenChange={setMobileBrowseOpen}
            triggerRef={mobileBrowseButtonRef}
            onSearch={openSearch}
          />
        ) : (
          <MobileBrowseDrawer
            open={mobileBrowseOpen && !fullscreenActive}
            fallbackFocusRef={navbarRef}
            fullscreenFocusTarget={rankingFullscreenFocusTarget}
            onOpenChange={setMobileBrowseOpen}
            triggerRef={mobileBrowseButtonRef}
          />
        )}
        {search}
        {/* Directly under the navbar and above the page: a zero-height dock the entity route
          portals its sticky header into. See `EntityStickyHeaderHost`. The collapsed sidebar
          leaves a vertical rail across this column with nothing holding the space — the same
          condition that draws it below. */}
        {/* The redesign's rail takes its own 64px, so there is no line across this column to clear. */}
        <EntityStickyHeaderHost railInset={!redesign && !sidebarOpen && !fullscreenActive} />
        {/* The claim page's white panel runs to the nav and to its own right gutter, as Explore's does:
            `has-[[data-claim-page]]:px-0` also covers the frame before the atom is set after hydration. */}
        <div
          className={cx(
            'min-w-0 flex-1',
            appShellGutterClass({ graphExplorerActive, pageOwnsHead }),
            !graphExplorerActive && 'has-[[data-claim-page]]:px-0',
            pageOwnsHeadPending && !graphExplorerActive && APP_SHELL_GUTTER_PENDING_CLASS
          )}
        >
          <Main>
            {/* Always the same element, so the flag turning on after hydration never remounts the page. */}
            <LeftNavDrawerContext.Provider value={drawerControl}>{children}</LeftNavDrawerContext.Provider>
          </Main>
        </div>
      </div>
      {framed ? (
        <AppFrameMat navWidth={sidebarOpen ? LEFT_NAV_WIDTH_PX : LEFT_NAV_RAIL_WIDTH_PX} />
      ) : framedPath && !hydrated ? (
        <AppFrameMat navWidth={LEFT_NAV_WIDTH_PX} pending />
      ) : !hydrated ? (
        <AppFrameMat navWidth={LEFT_NAV_WIDTH_PX} pending="claim-page" />
      ) : null}
    </>
  );
}

/** The debates build's chrome under the redesign is its own (`DebatesShell`); everything else is `AppChrome`. */
function Chrome(props: React.ComponentProps<typeof AppChrome>) {
  const redesign = useFeatureFlag('exploreRedesign');
  const lensWindow = useLensWindowActive();
  return IS_DEBATES_APP && redesign && !lensWindow ? <DebatesShell {...props} /> : <AppChrome {...props} />;
}

export function App({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = React.useState(false);
  const [mobileBrowseOpen, setMobileBrowseOpen] = React.useState(false);

  const { isReviewOpen, setIsReviewOpen } = useDiff();
  const redesign = useFeatureFlag('exploreRedesign');

  // Owns the on-logout cleanup for the whole app (see useGeoLogoutCleanup).
  useGeoLogoutCleanup();

  const memoizedShortcuts = React.useMemo(
    () => [
      {
        key: '/',
        callback: () => setOpen(open => !open),
      },
      {
        key: '.',
        callback: () => setIsReviewOpen(!isReviewOpen),
      },
    ],
    [setOpen, setIsReviewOpen, isReviewOpen]
  );

  useKeyboardShortcuts(memoizedShortcuts);

  return (
    <DebateMediaSessionProvider>
      {/* Keep mobile content bleed inside the viewport. `clip` preserves document scrolling
          and sticky positioning while nested carousels and tables retain their own scrollers. */}
      <div className="flex min-h-[100dvh] items-stretch md:overflow-x-clip">
        <React.Suspense fallback={null}>
          <PageViewTracker />
          <LastPageOutsideDebatesTracker />
        </React.Suspense>
        <Chrome
          openSearch={() => setOpen(true)}
          search={open && <SearchDialog open onDone={() => setOpen(false)} typingPrompt={redesign} />}
          mobileBrowseOpen={mobileBrowseOpen}
          setMobileBrowseOpen={setMobileBrowseOpen}
        >
          {children}
        </Chrome>
        <SlideUpBodyState />
        <EntitySidePanelGate />
        <PlaybackDiagnostics />
        <EntityCommentsPanelGate />
        <ExploreDebateClaimsPanelGate />
        {/* Client-side rendered due to `window.localStorage` usage */}
        <ClientOnly>
          {/* Suspense: onboarding preparation reads `useSearchParams`. */}
          <React.Suspense fallback={null}>
            <OnboardingGate />
            <SaveVotesGate />
          </React.Suspense>
          <PendingPersonalSpaceGate />
          <PendingTopicFollowsGate />
          <PendingActionsRunner />
          <AskEditorDialog />
          <LocalVotesSaver />
          <CreateSpaceDialogGate />
          <PendingCreatedSpaceGate />
          <PostAuthRedirectGate />
          <React.Suspense fallback={null}>
            <DeepLinkGate />
            <CodeStepRecoveryGate />
            <SignInBoxGate />
          </React.Suspense>
          <Toast />
          <ResponseConfirmingAnnouncement />
          <GovernanceReopenEditLoadingBar />
          <NotOnLensWindow>
            <FlowBarGate />
          </NotOnLensWindow>
          <StatusBarGate />
          <ReviewChangesGate />
          <NotOnLensWindow>
            <ChatLauncher />
          </NotOnLensWindow>
          <FeatureFlagsGate />
          <NotOnLensWindow>
            <DebateCoordinator />
          </NotOnLensWindow>
          {/* Suspense: the panel reads `useSearchParams` to tell a debates deep link apart from
              an ordinary navigation. */}
          <React.Suspense fallback={null}>
            <NotOnLensWindow>
              <DebatesHubGate />
            </NotOnLensWindow>
          </React.Suspense>
          <DebateRecordingUploadCoordinator />
          <Persistence />
        </ClientOnly>
        {process.env.NODE_ENV === 'production' && <Analytics />}
      </div>
      <React.Suspense fallback={null}>
        <PersonalProfileCreatePostSidePanelSync />
      </React.Suspense>
    </DebateMediaSessionProvider>
  );
}

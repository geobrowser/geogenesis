import * as Sentry from '@sentry/nextjs';

import { initAnalytics } from '~/core/analytics';
import { Environment } from '~/core/environment';
import { scrubBreadcrumb, scrubHandoffFragment, stashHandoffFragment } from '~/core/lens/handoff-fragment';
import { isTelemetryEnabled, telemetryDsn } from '~/core/telemetry/config';
import { scrubGeoDbBreadcrumb, scrubGeoDbEvent } from '~/core/telemetry/geodb-scrub';

// First, so neither analytics nor Sentry ever sees a Geo Lens handoff nonce in the address.
if (typeof window !== 'undefined') stashHandoffFragment(window);

initAnalytics();

const tracePropagationTargets: (string | RegExp)[] = [
  /^\/api\//,
  /^\/monitoring$/,
  // The active network's API endpoint (mainnet apiEndpoint is optional now, so
  // listing both raw vars would inject undefined on testnet-only configs).
  Environment.getConfig().api,
];

/**
 * Analytics beacons that an ad-blocker or privacy extension refused.
 *
 * These are unactionable by construction — the request never leaves the browser, no user-facing
 * behaviour changes, and the "fix" would be asking users to disable their blocker. They are
 * also overwhelming: measured over 7 days, 5,742 of 6,251 error events (92%) were these, which
 * buried the ~500 real ones and made the issue stream unreadable. Dropping them client-side
 * also stops them consuming event quota.
 *
 * Matched on the host rather than on "Failed to fetch", because that message is the generic
 * one every genuine network failure produces — filtering by it would silently discard real
 * API failures, which is exactly the mistake worth avoiding here.
 */
const BLOCKED_ANALYTICS_HOSTS = ['api2.amplitude.com', 'api.amplitude.com', 'cdn.amplitude.com'];

/** Frames from the analytics bundle, which is served from the root as `ga-<contenthash>.js`. */
const ANALYTICS_BUNDLE_FRAME = /(^|\/)ga-[a-z0-9]+\.js$/i;

/** Amplitude's own transport functions, as they appear in the analytics bundle's frames. */
const ANALYTICS_TRANSPORT_FUNCTIONS = ['sendAmplitudeHttp', 'flushAmplitudeEvents', 'queueAmplitude'];

type SentryExceptionValue = {
  value?: string;
  stacktrace?: { frames?: { filename?: string; function?: string }[] };
};

function isBlockedAnalyticsTransport(value: SentryExceptionValue): boolean {
  // Two independent signals, because either alone is brittle. The message currently carries the
  // host ("Failed to fetch (api2.amplitude.com)"), but that formatting is the SDK's and could
  // change; the stack frames are the analytics bundle's own and are stable.
  if (value.value && BLOCKED_ANALYTICS_HOSTS.some(host => value.value!.includes(host))) {
    return true;
  }

  const frames = value.stacktrace?.frames ?? [];
  return frames.some(
    frame =>
      (frame.filename !== undefined && ANALYTICS_BUNDLE_FRAME.test(frame.filename)) ||
      (frame.function !== undefined && ANALYTICS_TRANSPORT_FUNCTIONS.includes(frame.function))
  );
}

/**
 * Third-party scripts that something other than us injected into the page.
 *
 * Proxies and scraping browsers re-serve other sites' scripts under our own origin (seen
 * 2026-11-28 to 12-01: `/files/sites/kbb-com/live/sdk.js`, `/base/pw.js`, `/zi-tag.js`, all
 * 404 on www.geobrowser.io). Because the URL is same-origin, `allowUrls` lets their errors
 * through. Every such event so far came from the same Asia/Shanghai-timezone bot traffic the
 * analytics filters exclude.
 *
 * Everything we ship as script is under `/_next/` or `/_vercel/`, or a single root-level file
 * from `public/` (the analytics and GTM bundles). A same-origin script in any other directory
 * is therefore not ours. Root-level files are deliberately not matched, so a new `public/`
 * script never has its errors silently dropped; `zi-tag.js` (ZoomInfo) is named explicitly.
 */
const INJECTED_ROOT_SCRIPTS = ['/zi-tag.js'];

function isInjectedSameOriginScript(filename: string | undefined): boolean {
  if (!filename || typeof window === 'undefined') return false;

  let url: URL;
  try {
    url = new URL(filename);
  } catch {
    return false;
  }
  if (url.origin !== window.location.origin) return false;

  const path = url.pathname;
  if (!/\.m?js$/i.test(path)) return false;
  if (INJECTED_ROOT_SCRIPTS.includes(path)) return true;
  if (path.startsWith('/_next/') || path.startsWith('/_vercel/')) return false;
  return path.indexOf('/', 1) !== -1;
}

if (isTelemetryEnabled) {
  Sentry.init({
    dsn: telemetryDsn,

    environment: process.env.NEXT_PUBLIC_APP_ENV || 'development',
    // NEXT_PUBLIC_ prefix is load-bearing: this runs in the browser, and Next only inlines
    // NEXT_PUBLIC_* variables into the client bundle. This read `VERCEL_GIT_COMMIT_SHA`
    // directly, which is server-only, so it resolved to `undefined` and every client event was
    // reported with no release — leaving the uploaded source maps unmatchable and every browser
    // stack minified. Set in next.config.ts from the same value the source-map upload pins.
    release: process.env.NEXT_PUBLIC_SENTRY_RELEASE,

    // 100% of traces in development, 1% in production.
    //
    // 20% is what exhausted the org's quota on 2026-09-10 and left every project blind for the
    // eleven days after it: 12.3M and 12.7M spans on 8-9 September against 6,542 and 8,781 error
    // events, so tracing outran errors by roughly 1,500x. Errors at that volume fit in any plan.
    // Tracing at 20% does not, and a larger budget alone would be spent the same way.
    //
    // 1% is a starting point rather than a measured optimum. If a route genuinely needs denser
    // sampling, prefer a `tracesSampler` that raises it for that route over lifting this floor
    // for everything.
    tracesSampleRate: process.env.NODE_ENV === 'development' ? 1.0 : 0.01,

    // Filter wallet rejections globally — these are user-initiated, not errors
    beforeSend(event) {
      const values = event.exception?.values ?? [];

      for (const value of values) {
        if (value.value?.includes('User rejected the request') || value.type === 'UserRejectedRequestError') {
          return null;
        }
        if (isBlockedAnalyticsTransport(value)) {
          return null;
        }
        if ((value.stacktrace?.frames ?? []).some(frame => isInjectedSameOriginScript(frame.filename))) {
          return null;
        }
      }

      if (event.request?.url) event.request.url = scrubHandoffFragment(event.request.url);
      return event;
    },

    beforeBreadcrumb: breadcrumb => scrubGeoDbBreadcrumb(scrubBreadcrumb(breadcrumb)),
    // Sampled traces include fetch spans to /api/geodb/search?q=…
    beforeSendTransaction: event => scrubGeoDbEvent(event),

    // Injected-script errors that carry no stack, so the frame check above cannot see them.
    // We register no service worker and define no `onHtmlSuccess`; both come from other sites'
    // scripts loaded into the page by the same bot traffic.
    ignoreErrors: [
      /Failed to register a ServiceWorker: The origin of the provided scriptURL/,
      /onHtmlSuccess is not defined/,
    ],

    // Keep only errors with stack frames from first-party origins.
    allowUrls: [
      /^https:\/\/([\w-]+\.)*geobrowser\.io(?:\/|$)/i,
      /^https:\/\/.*\.vercel\.app(?:\/|$)/i,
      /^https?:\/\/localhost(?::\d+)?(?:\/|$)/i,
      /^https?:\/\/127\.0\.0\.1(?::\d+)?(?:\/|$)/i,
    ],

    // Block errors from proxied third-party origins
    denyUrls: [/geo\.framer\.website/, /geo-blog\.vercel\.app/, /geobrowser-v2\.vercel\.app/],

    // Only propagate tracing headers to app-owned/API routes.
    tracePropagationTargets,
  });
}

export const onRouterTransitionStart = Sentry.captureRouterTransitionStart;

import * as React from 'react';

import { Metadata } from 'next';

import cx from 'classnames';
import localFont from 'next/font/local';
import 'react-medium-image-zoom/dist/styles.css';

import { SIGN_IN_PENDING_SCRIPT } from '~/core/auth/sign-in-pending';
import { APP_DESCRIPTION, APP_METADATA_ORIGIN, APP_NAME, IS_DEBATES_APP } from '~/core/environment/app-variant';
import { EXPLORE_WELCOME_DISMISSED_SCRIPT } from '~/core/explore/explore-welcome';
import { Providers } from '~/core/providers';

import { EXPLORE_REDESIGN_PREPAINT_SCRIPT } from '~/partials/left-nav/app-frame-prepaint';

import '../styles/chat.css';
import '../styles/styles.css';
import '../styles/tiptap.css';
import { App } from './entry';

const calibre = localFont({
  src: [
    {
      path: './fonts/calibre-regular.woff2',
      weight: '400',
      style: 'normal',
    },
    {
      path: './fonts/calibre-medium.woff2',
      weight: '500',
      style: 'normal',
    },
    {
      path: './fonts/calibre-semibold.woff2',
      weight: '600',
      style: 'normal',
    },
    {
      path: './fonts/calibre-bold.woff2',
      weight: '700',
      style: 'normal',
    },
  ],
  variable: '--font-calibre',
  // Not preloaded: on slow mobile the four weights (~135KB) share bandwidth with the
  // render-blocking main stylesheet and delay first paint. The fallback is metric-adjusted, so the
  // swap barely shifts layout.
  preload: false,
});

const geistMedium = localFont({
  src: './fonts/Geist-Medium-v1.ttf',
  weight: '500',
  style: 'normal',
  variable: '--font-geist-medium',
  preload: false,
});

// The playback stamps' face (GEO-3277). The same file the OG images already read.
const geistBold = localFont({
  src: '../public/fonts/Geist-Bold.ttf',
  weight: '700',
  style: 'normal',
  variable: '--font-geist-bold',
  preload: false,
});

// The Explore redesign's face (GEO-3999), as the prototype: one latin variable file covers the
// 350 to 600 weights it sets. Applied only by the redesigned surfaces (`font-redesign`).
const geist = localFont({
  src: './fonts/Geist-Variable-latin.woff2',
  weight: '100 900',
  style: 'normal',
  variable: '--font-geist',
  display: 'swap',
  preload: false,
});

export const metadata: Metadata = {
  metadataBase: new URL(process.env.ENV_URL ?? APP_METADATA_ORIGIN),
  title: APP_NAME,
  description: APP_DESCRIPTION,
  manifest: IS_DEBATES_APP ? '/debates.webmanifest' : '/static/site.webmanifest',
  icons: {
    icon: '/static/favicon.png',
    shortcut: '/static/favicon.png',
    apple: {
      sizes: '76x76',
      url: '/static/apple-icon.png',
    },
    other: [
      {
        rel: 'apple-touch-icon-precomposed',
        url: '/static/apple-icon.png',
      },
      {
        rel: 'icon',
        type: 'image/png',
        sizes: '32x32',
        url: '/static/favicon-32x32.png',
      },
      {
        rel: 'icon',
        type: 'image/png',
        sizes: '16x16',
        url: '/static/favicon-16x16.png',
      },
    ],
  },
  twitter: {
    card: 'summary_large_image',
    site: '@geobrowser',
    creator: '@geobrowser',
  },
  appleWebApp: {
    title: APP_NAME,
  },
  robots: 'follow, index',
};

// The marketing tags (GTM forwarding to Meta) load on the production deployment only, so preview
// builds and local runs never send test sessions as conversions.
const loadTagManager = process.env.VERCEL_ENV === 'production';

export default function RootLayout({
  // Layouts must accept a children prop.
  // This will be populated with nested layouts or pages
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html
      lang="en"
      className={cx(calibre.variable, geistMedium.variable, geistBold.variable, geist.variable)}
      suppressHydrationWarning
    >
      <head>
        {/* GEO-3971: hides the Explore welcome card from first paint once it has been dismissed. In
            the head, so it has run before any of the body paints. */}
        <script dangerouslySetInnerHTML={{ __html: EXPLORE_WELCOME_DISMISSED_SCRIPT }} />
        {/* GEO-3965: marks <html> from the stored exploreRedesign flag so Explore's frame is in the first
            paint instead of arriving with hydration. In the head, so it runs before the body paints. */}
        <script dangerouslySetInnerHTML={{ __html: EXPLORE_REDESIGN_PREPAINT_SCRIPT }} />
        {/*
          Async, so it never waits on the head stylesheets. It queues the GTM start event at once and
          requests gtm.js itself after the page has loaded and gone idle; see gtm-init.js.
        */}
        {loadTagManager ? <script async src="/gtm-init.js" /> : null}
      </head>
      <body>
        {loadTagManager ? (
          <noscript>
            <iframe
              src="https://www.googletagmanager.com/ns.html?id=GTM-KJQ3T7W9"
              height="0"
              width="0"
              style={{ display: 'none', visibility: 'hidden' }}
              title="Google Tag Manager"
            />
          </noscript>
        ) : null}
        <div className="relative">
          <Providers>
            <App>{children}</App>
          </Providers>
        </div>
        {/* GEO-3569: hidden unless the sign-in link's script below marks <html>; see sign-in-pending. */}
        <div id="sign-in-pending" role="status" aria-live="polite">
          <div>
            <span aria-hidden />
            Opening sign-in…
          </div>
        </div>
        <script dangerouslySetInnerHTML={{ __html: SIGN_IN_PENDING_SCRIPT }} />
      </body>
    </html>
  );
}

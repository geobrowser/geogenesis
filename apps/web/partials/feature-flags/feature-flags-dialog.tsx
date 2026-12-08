'use client';

import { Content, Description, Overlay, Portal, Root, Title } from '@radix-ui/react-dialog';

import * as React from 'react';

import { usePathname, useRouter } from 'next/navigation';

import { featureFlagDefinitions, useFeatureFlags } from '~/core/state/feature-flags';
import {
  readGeoDbSpacesCookie,
  resolveGeoDbSpacesEnabled,
  writeGeoDbSpacesCookie,
} from '~/core/templates/geodb-spaces-gate';
import { NavUtils } from '~/core/utils/utils';
import { GLOBAL_MODAL_Z_CLASS } from '~/core/z-layers';

import { SquareButton } from '~/design-system/button';
import { Checkbox } from '~/design-system/checkbox';
import { Close } from '~/design-system/icons/close';
import { Text } from '~/design-system/text';

export function FeatureFlagsDialog({ defaultShortcutOpen = false }: { defaultShortcutOpen?: boolean }) {
  const pathname = usePathname();
  const router = useRouter();
  const [shortcutOpen, setShortcutOpen] = React.useState(defaultShortcutOpen);
  const { flags, setFeatureFlag } = useFeatureFlags();
  // Cookie, not localStorage: the server routes read this one.
  const [geoDbSpaces, setGeoDbSpaces] = React.useState(false);
  const routeOpen = pathname === '/feature-flags';
  const open = shortcutOpen || routeOpen;

  const close = React.useCallback(() => {
    setShortcutOpen(false);
    if (routeOpen) router.replace(NavUtils.toExplore());
  }, [routeOpen, router]);

  React.useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || !event.shiftKey || event.key.toLowerCase() !== 'f') return;

      event.preventDefault();
      if (open) close();
      else setShortcutOpen(true);
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [close, open]);

  // Read on open rather than in render, so the `/feature-flags` server render cannot disagree.
  React.useEffect(() => {
    if (open) setGeoDbSpaces(resolveGeoDbSpacesEnabled(readGeoDbSpacesCookie()));
  }, [open]);

  const toggleGeoDbSpaces = () => {
    const next = !geoDbSpaces;
    writeGeoDbSpacesCookie(next);
    setGeoDbSpaces(next);
    router.refresh();
  };

  const onOpenChange = (nextOpen: boolean) => {
    if (nextOpen) setShortcutOpen(true);
    else close();
  };

  return (
    <Root open={open} onOpenChange={onOpenChange}>
      <Portal>
        <Overlay className={`fixed inset-0 ${GLOBAL_MODAL_Z_CLASS.backdrop} bg-text/20`} />

        <Content
          className={`fixed inset-0 ${GLOBAL_MODAL_Z_CLASS.dialog} flex items-center justify-center px-4 py-8 focus:outline-hidden`}
        >
          {/* Capped to the viewport; the list scrolls and the header stays put. */}
          <div className="flex max-h-full w-[420px] max-w-full flex-col gap-4 rounded-xl bg-white p-4 shadow-lg">
            <div className="flex shrink-0 items-start justify-between gap-4">
              <Title asChild>
                <Text variant="smallTitle" as="h2">
                  Feature flags
                </Text>
              </Title>
              <Description className="sr-only">Toggle local preview features for this browser.</Description>
              <SquareButton onClick={close} icon={<Close />} aria-label="Close feature flags" />
            </div>

            <div className="-mr-2 flex min-h-0 flex-col divide-y divide-grey-02 overflow-y-auto overscroll-contain pr-2">
              {featureFlagDefinitions.map(feature => (
                <div key={feature.id} className="flex items-start justify-between gap-4 py-3 first:pt-0 last:pb-0">
                  <div className="flex min-w-0 flex-col gap-1">
                    <span className="text-button text-text">{feature.label}</span>
                    <span className="text-footnote text-grey-04">{feature.description}</span>
                  </div>
                  <Checkbox
                    checked={flags[feature.id]}
                    onChange={() => setFeatureFlag(feature.id, !flags[feature.id])}
                    aria-label={feature.label}
                    aria-pressed={flags[feature.id]}
                    className="mt-0.5 shrink-0"
                  />
                </div>
              ))}
              <div className="flex items-start justify-between gap-4 py-3 first:pt-0 last:pb-0">
                <div className="flex min-w-0 flex-col gap-1">
                  <span className="text-button text-text">Travel space (GeoDB)</span>
                  <span className="text-footnote text-grey-04">
                    Render the Travel space and its city spaces from GeoDB. Off by default in production, on in
                    previews. Saved as a cookie so the server sees it.
                  </span>
                </div>
                <Checkbox
                  checked={geoDbSpaces}
                  onChange={toggleGeoDbSpaces}
                  aria-label="Travel space (GeoDB)"
                  aria-pressed={geoDbSpaces}
                  className="mt-0.5 shrink-0"
                />
              </div>
            </div>
          </div>
        </Content>
      </Portal>
    </Root>
  );
}

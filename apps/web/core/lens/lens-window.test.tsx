import { cleanup, render, screen } from '@testing-library/react';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { NotOnLensWindow, useLensWindowActive } from './lens-window';

const pathname = vi.hoisted(() => ({ current: '/lens/publish' }));
vi.mock('next/navigation', () => ({ usePathname: () => pathname.current }));

function Probe() {
  return <span data-testid="probe">{String(useLensWindowActive())}</span>;
}

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});

describe('the Lens window gate', () => {
  it('is active on /lens/publish when the env turns the window on', () => {
    vi.stubEnv('NEXT_PUBLIC_GEO_LENS_PUBLISH_ENABLED', 'true');
    pathname.current = '/lens/publish';
    render(
      <>
        <Probe />
        <NotOnLensWindow>
          <span data-testid="coordinator" />
        </NotOnLensWindow>
      </>
    );
    expect(screen.getByTestId('probe').textContent).toBe('true');
    expect(screen.queryByTestId('coordinator')).toBeNull();
  });

  it('is off when the env gate is off, so the 404 keeps its chrome', () => {
    vi.stubEnv('NEXT_PUBLIC_GEO_LENS_PUBLISH_ENABLED', '');
    pathname.current = '/lens/publish';
    render(
      <NotOnLensWindow>
        <span data-testid="coordinator" />
      </NotOnLensWindow>
    );
    expect(screen.queryByTestId('coordinator')).not.toBeNull();
  });

  it('is off on every other page', () => {
    vi.stubEnv('NEXT_PUBLIC_GEO_LENS_PUBLISH_ENABLED', 'true');
    pathname.current = '/lens/publish/other';
    render(<Probe />);
    expect(screen.getByTestId('probe').textContent).toBe('false');
  });
});

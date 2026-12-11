import { cleanup, render, screen } from '@testing-library/react';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { GeoDbSpaceLoading } from './geodb-space-loading';
import { TRAVEL_CITY_SPACE_IDS, TRAVEL_SPACE_ID } from './space-ids';

const params = vi.hoisted(() => ({ id: '' as string | undefined }));
vi.mock('next/navigation', () => ({ useParams: () => ({ id: params.id }) }));

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});

function renderFor(id: string | undefined) {
  params.id = id;
  return render(<GeoDbSpaceLoading fallback={<p>legacy skeleton</p>} />);
}

describe('GeoDbSpaceLoading', () => {
  it('shows the Travel skeleton for the Travel home while the gate is on', () => {
    vi.stubEnv('NEXT_PUBLIC_VERCEL_ENV', 'preview');
    renderFor(TRAVEL_SPACE_ID);
    expect(screen.getByLabelText('Loading Travel')).toBeTruthy();
    expect(screen.queryByText('legacy skeleton')).toBeNull();
  });

  it('keeps the legacy skeleton for Travel while the gate is off', () => {
    renderFor(TRAVEL_SPACE_ID);
    expect(screen.getByText('legacy skeleton')).toBeTruthy();
  });

  it('keeps the legacy skeleton for other spaces, including Travel city spaces', () => {
    vi.stubEnv('NEXT_PUBLIC_VERCEL_ENV', 'preview');
    renderFor('c9f267dcb0d270718c2a3c45a64afd32');
    expect(screen.getByText('legacy skeleton')).toBeTruthy();
    cleanup();
    renderFor(TRAVEL_CITY_SPACE_IDS.paris);
    expect(screen.getByText('legacy skeleton')).toBeTruthy();
  });
});

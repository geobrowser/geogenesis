import { act, render } from '@testing-library/react';

import * as React from 'react';
import { hydrateRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';

import { afterEach, describe, expect, it } from 'vitest';

import { resetAppHydratedForTests, useAppHydrated } from './use-app-hydrated';

function Probe({ seen }: { seen: boolean[] }) {
  const hydrated = useAppHydrated();
  seen.push(hydrated);
  return <span>{hydrated ? 'client' : 'server'}</span>;
}

afterEach(() => resetAppHydratedForTests());

describe('useAppHydrated', () => {
  it("hydrates with the server's false, then turns true", async () => {
    const container = document.createElement('div');
    container.innerHTML = renderToString(<Probe seen={[]} />);
    document.body.appendChild(container);
    const seen: boolean[] = [];
    await act(async () => {
      hydrateRoot(container, <Probe seen={seen} />);
    });
    expect(seen[0]).toBe(false);
    expect(container.textContent).toBe('client');
    container.remove();
  });

  it('is true on the first render of a component mounted after the app hydrated', () => {
    render(<Probe seen={[]} />);
    const seen: boolean[] = [];
    render(<Probe seen={seen} />);
    expect(seen[0]).toBe(true);
  });
});

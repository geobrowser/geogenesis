import { cleanup, render, screen } from '@testing-library/react';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { ExplainerView } from './explainer-view';

const mocks = vi.hoisted(() => ({ editing: false, flag: false, source: '# Page' as string | null }));

vi.mock('~/core/hooks/use-user-is-editing', () => ({ useUserIsEditing: () => mocks.editing }));
vi.mock('~/core/state/feature-flags', () => ({ useFeatureFlag: () => mocks.flag }));
vi.mock('~/core/sync/use-store', () => ({
  useValues: () => (mocks.source === null ? [] : [{ value: mocks.source }]),
  getValues: () => [],
  getRelations: () => [],
}));
vi.mock('~/core/sync/use-mutate', () => ({ useMutate: () => ({ storage: {} }) }));
vi.mock('~/core/hooks/use-space', () => ({ useSpace: () => ({ space: null }) }));
vi.mock('~/core/hooks/use-toast', () => ({ useSetToast: () => () => undefined }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => undefined }) }));
vi.mock('./explainer-preview', () => ({ ExplainerPreview: () => <div data-testid="rendered-page" /> }));
vi.mock('./use-source-writer', () => ({
  MAX_MARKDOC_SOURCE_BYTES: 65536,
  useSourceWriter: () => ({ draft: '', change: () => undefined, flush: () => undefined, tooLarge: false }),
}));
vi.mock('~/core/pages/markdoc/validate', () => ({ validateMarkdoc: () => new Promise(() => undefined) }));

afterEach(() => {
  cleanup();
  Object.assign(mocks, { editing: false, flag: false, source: '# Page' });
});

const renderView = () => render(<ExplainerView entityId="e" spaceId="s" variant="route" />);

describe('ExplainerView', () => {
  it.each([false, true])('shows the rendered page without the explainerPages flag (editing: %s)', editing => {
    mocks.editing = editing;
    renderView();
    expect(screen.getByTestId('rendered-page')).toBeTruthy();
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('opens the editor in edit mode with the flag on', () => {
    Object.assign(mocks, { editing: true, flag: true });
    renderView();
    expect(screen.getByRole('textbox')).toBeTruthy();
  });

  it('does not offer editing on an empty page without the flag', () => {
    Object.assign(mocks, { editing: true, source: null });
    renderView();
    expect(screen.getByText(/has no page in this space yet/).textContent).not.toMatch(/edit mode/);
  });
});

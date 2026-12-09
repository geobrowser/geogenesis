import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  RETURN_MARKER_KEY,
  goBackToExplorer,
  isUnmodifiedPrimaryClick,
  readHistoryReturn,
  readReturnMarker,
  tagReturnEntry,
  writeReturnMarker,
} from './claim-page-return';

const click = { button: 0, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false };
const SOURCE = { source: 'explore' as const, returnHref: '/explore?tab=best', entityId: 'debate-1' };

beforeEach(() => {
  window.sessionStorage.clear();
  window.history.replaceState(null, '', '/space/s/c?debate=d&rt=old');
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('writeReturnMarker', () => {
  it('writes nothing for a click the browser opens elsewhere', () => {
    for (const modified of [
      { ...click, button: 1 },
      { ...click, metaKey: true },
      { ...click, ctrlKey: true },
      { ...click, shiftKey: true },
      { ...click, altKey: true },
      { ...click, defaultPrevented: true },
    ]) {
      expect(isUnmodifiedPrimaryClick(modified)).toBe(false);
      expect(writeReturnMarker(modified, SOURCE)).toBeNull();
    }
    expect(window.sessionStorage.getItem(RETURN_MARKER_KEY)).toBeNull();
  });

  it('stores a marker with a nonce for a plain click', () => {
    const nonce = writeReturnMarker(click, SOURCE, 1_000);
    expect(nonce).toEqual(expect.any(String));
    expect(readReturnMarker(1_000)).toMatchObject({ ...SOURCE, nonce });
  });

  it('expires after ten minutes', () => {
    writeReturnMarker(click, SOURCE, 0);
    expect(readReturnMarker(10 * 60 * 1000 - 1)).not.toBeNull();
    expect(readReturnMarker(10 * 60 * 1000)).toBeNull();
  });
});

describe('tagReturnEntry', () => {
  it('tags this entry and strips the URL when the nonce matches', () => {
    const nonce = writeReturnMarker(click, SOURCE, 0);
    expect(tagReturnEntry(nonce, '/space/s/c?debate=d', 1)).toMatchObject(SOURCE);
    expect(window.location.search).toBe('?debate=d');
    expect(readHistoryReturn()).toEqual({ from: 'explore', returnHref: '/explore?tab=best' });
    expect(window.sessionStorage.getItem(RETURN_MARKER_KEY)).toBeNull();
  });

  it('clears a marker another click left and tags nothing', () => {
    writeReturnMarker(click, SOURCE, 0);
    expect(tagReturnEntry('not-it', '/space/s/c?debate=d', 1)).toBeNull();
    expect(readHistoryReturn()).toEqual({ from: null, returnHref: null });
    expect(window.sessionStorage.getItem(RETURN_MARKER_KEY)).toBeNull();
    expect(window.location.search).toBe('?debate=d');
  });

  it('keeps existing tags when it only strips the URL (a second run)', () => {
    const nonce = writeReturnMarker(click, SOURCE, 0);
    tagReturnEntry(nonce, '/space/s/c?debate=d&t=4', 1);
    tagReturnEntry(nonce, '/space/s/c?debate=d', 2);
    expect(readHistoryReturn().from).toBe('explore');
  });
});

describe('goBackToExplorer', () => {
  const router = () => ({ back: vi.fn(), push: vi.fn() });

  it('goes back when this entry was opened from Explore', () => {
    window.history.replaceState({ geoFrom: 'explore', geoReturnHref: '/explore' }, '');
    const r = router();
    goBackToExplorer(r);
    expect(r.back).toHaveBeenCalledTimes(1);
    expect(r.push).not.toHaveBeenCalled();
  });

  it('opens Explore on a cold or untagged entry', () => {
    window.history.replaceState(null, '');
    const r = router();
    goBackToExplorer(r);
    expect(r.back).not.toHaveBeenCalled();
    expect(r.push).toHaveBeenCalledWith('/explore');
  });

  it('opens the return href of an entry tagged from a claim page', () => {
    window.history.replaceState({ geoFrom: 'claim', geoReturnHref: '/space/s/other' }, '');
    const r = router();
    goBackToExplorer(r);
    expect(r.push).toHaveBeenCalledWith('/space/s/other');
  });
});

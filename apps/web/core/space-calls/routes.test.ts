import { describe, expect, it } from 'vitest';

import {
  isSpaceCallPath,
  spaceCallPath,
  spaceCallScheduleNewPath,
  spaceCallSeriesEditPath,
  spaceCallSeriesPath,
  spaceCallsTabPath,
} from './routes';

describe('space call routes', () => {
  it('builds and recognises a call path', () => {
    expect(spaceCallPath('space1', 'call1')).toBe('/space/space1/calls/call1');
    expect(isSpaceCallPath('/space/space1/calls/call1?via=x')).toBe(true);
    // The space's calls list (GEO-3420) is not a call.
    expect(isSpaceCallPath(spaceCallsTabPath('space1'))).toBe(false);
    expect(isSpaceCallPath('/debate/call1')).toBe(false);
    expect(spaceCallScheduleNewPath('space1')).toBe('/space/space1/community/new');
    expect(spaceCallSeriesEditPath('space1', 'series1')).toBe('/space/space1/community/series1/edit');
  });

  it('keeps a series page an ordinary space page, apart from call and edit paths', () => {
    const page = spaceCallSeriesPath('space1', 'series1');
    expect(page).toBe('/space/space1/calls/series/series1');
    expect(isSpaceCallPath(page)).toBe(false);
    expect(isSpaceCallPath(`${page}?x=1`)).toBe(false);
    // A call id is 32 hex, never "series", so no call page is mistaken for one.
    expect(isSpaceCallPath(spaceCallPath('space1', 'a'.repeat(32)))).toBe(true);
    expect(page).not.toBe(spaceCallSeriesEditPath('space1', 'series1'));
  });
});

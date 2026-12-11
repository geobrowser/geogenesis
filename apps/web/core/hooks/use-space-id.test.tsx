import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useRouteSpaceAndEntity, useSpaceId } from './use-space-id';

const nav = vi.hoisted(() => ({
  pathname: '' as string | null,
  params: {} as Record<string, string>,
}));

vi.mock('next/navigation', () => ({
  usePathname: () => nav.pathname,
  useParams: () => nav.params,
}));

const FIRST_SPACE = '89bd0000000000000000000000000001';
const FIRST_DEBATE = '01a20e9a000000000000000000000001';
const NEXT_SPACE = '41e85100000000000000000000000002';
const NEXT_DEBATE = '01a237cb000000000000000000000002';

describe('useSpaceId / useRouteSpaceAndEntity', () => {
  beforeEach(() => {
    nav.pathname = `/space/${FIRST_SPACE}/${FIRST_DEBATE}`;
    nav.params = { id: FIRST_SPACE, entityId: FIRST_DEBATE };
  });

  it('reads the space and entity the page opened at', () => {
    expect(renderHook(() => useSpaceId()).result.current).toBe(FIRST_SPACE);
    expect(renderHook(() => useRouteSpaceAndEntity()).result.current).toEqual({
      spaceId: FIRST_SPACE,
      entityId: FIRST_DEBATE,
    });
  });

  // A full-screen queue's Next rewrites the address with replaceState: usePathname follows it,
  // useParams stays on the debate the page opened at.
  it('follows the address after a full-screen queue steps to a debate in another space', () => {
    nav.pathname = `/space/${NEXT_SPACE}/${NEXT_DEBATE}`;
    expect(renderHook(() => useSpaceId()).result.current).toBe(NEXT_SPACE);
    expect(renderHook(() => useRouteSpaceAndEntity()).result.current).toEqual({
      spaceId: NEXT_SPACE,
      entityId: NEXT_DEBATE,
    });
  });

  it('has no entity on a space page', () => {
    nav.pathname = `/space/${FIRST_SPACE}/debates`;
    nav.params = { id: FIRST_SPACE };
    expect(renderHook(() => useRouteSpaceAndEntity()).result.current).toEqual({
      spaceId: FIRST_SPACE,
      entityId: undefined,
    });
  });

  it('keeps the root and pending personal space routes', () => {
    nav.pathname = '/root';
    nav.params = {};
    expect(renderHook(() => useSpaceId()).result.current).toBeTruthy();
    nav.pathname = '/space/pending/abc';
    nav.params = { topicId: 'abc' };
    expect(renderHook(() => useSpaceId()).result.current).toMatch(/^pending:/);
    expect(renderHook(() => useRouteSpaceAndEntity()).result.current.spaceId).toBeUndefined();
  });

  it('falls back to the route params off /space pages', () => {
    nav.pathname = '/profile/x';
    nav.params = { id: FIRST_SPACE };
    expect(renderHook(() => useSpaceId()).result.current).toBe(FIRST_SPACE);
  });
});

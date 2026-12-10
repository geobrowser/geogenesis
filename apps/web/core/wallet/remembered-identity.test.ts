import { beforeEach, describe, expect, it } from 'vitest';

import { PRIVY_ACCESS_TOKEN_KEY } from './privy-session';
import {
  REMEMBERED_IDENTITY_KEY,
  forgetRememberedIdentity,
  readRememberedIdentity,
  rememberIdentity,
} from './remembered-identity';

const ADDRESS = '0x5D6d0E45D76D360AB4F94941CE9a005b0AEa2ebD';

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem(PRIVY_ACCESS_TOKEN_KEY, JSON.stringify('access-token'));
});

describe('remembered identity', () => {
  it('reads back what was remembered', () => {
    rememberIdentity({ address: ADDRESS, name: 'Max', avatarUrl: 'ipfs://avatar' });

    expect(readRememberedIdentity()).toEqual({ address: ADDRESS, name: 'Max', avatarUrl: 'ipfs://avatar' });
  });

  it('reads nothing once the browser holds no Privy session', () => {
    rememberIdentity({ address: ADDRESS, name: 'Max', avatarUrl: null });
    localStorage.removeItem(PRIVY_ACCESS_TOKEN_KEY);

    expect(readRememberedIdentity()).toBeNull();
  });

  it('reads nothing after it is forgotten', () => {
    rememberIdentity({ address: ADDRESS, name: null, avatarUrl: null });
    forgetRememberedIdentity();

    expect(readRememberedIdentity()).toBeNull();
  });

  it.each([
    ['not JSON', '{'],
    ['not an object', '"0xabc"'],
    ['no address', JSON.stringify({ name: 'Max' })],
    ['a malformed address', JSON.stringify({ address: '0x123', name: 'Max' })],
  ])('ignores a stored value that is %s', (_, raw) => {
    localStorage.setItem(REMEMBERED_IDENTITY_KEY, raw);

    expect(readRememberedIdentity()).toBeNull();
  });

  it('drops empty or non-string profile fields', () => {
    localStorage.setItem(REMEMBERED_IDENTITY_KEY, JSON.stringify({ address: ADDRESS, name: '', avatarUrl: 7 }));

    expect(readRememberedIdentity()).toEqual({ address: ADDRESS, name: null, avatarUrl: null });
  });
});

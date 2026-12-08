// @vitest-environment node
import { describe, expect, it } from 'vitest';

import { SiweMessageRefused, checkSiweMessage } from './siwe-message';
import { testConfig } from './testing/fixtures';

const config = testConfig();
const ADDRESS = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const NOW = Date.parse('2026-12-08T12:00:00Z');

function message(overrides: Partial<Record<string, string>> = {}, resources?: string[]) {
  const f = {
    head: 'relay.test wants you to sign in with your Ethereum account:',
    address: ADDRESS.toLowerCase(),
    uri: 'https://relay.test/',
    version: '1',
    chain: '8453',
    nonce: 'a0b1c2d3e4f546a7b8c9d0e1f2a3b4c5',
    issued: '2026-12-08T12:00:00Z',
    expires: '2026-12-08T12:05:00Z',
    ...overrides,
  };
  return [
    f.head,
    f.address,
    '',
    'Authenticate to geo.travel for geo.',
    '',
    `URI: ${f.uri}`,
    `Version: ${f.version}`,
    `Chain ID: ${f.chain}`,
    `Nonce: ${f.nonce}`,
    `Issued At: ${f.issued}`,
    `Expiration Time: ${f.expires}`,
    'Resources:',
    ...(resources ?? ['urn:geo:app:geo.travel', 'urn:geo:community:geo', 'urn:geo:action:knowledge.read']).map(
      r => `- ${r}`
    ),
  ].join('\n');
}

const check =
  (text: string, chainId = 8453) =>
  () =>
    checkSiweMessage(text, { config, address: ADDRESS, chainId, now: NOW });

describe('checkSiweMessage', () => {
  it('accepts Relay’s message for this app, wallet and chain', () => {
    expect(check(message())).not.toThrow();
  });

  it.each([
    ['another domain', { head: 'evil.test wants you to sign in with your Ethereum account:' }],
    ['the web origin as domain', { head: 'geo.test wants you to sign in with your Ethereum account:' }],
    ['another URI', { uri: 'https://evil.test/' }],
    ['another wallet', { address: '0x0000000000000000000000000000000000000001' }],
    ['another chain than asked', { chain: '1' }],
    ['a version other than 1', { version: '2' }],
    ['no nonce', { nonce: '' }],
    ['no expiry', { expires: '' }],
    ['an expiry past', { expires: '2026-12-08T11:59:00Z' }],
    ['an expiry too far off', { expires: '2026-12-09T12:00:00Z' }],
  ])('refuses %s', (_label, overrides) => {
    expect(check(message(overrides))).toThrow(SiweMessageRefused);
  });

  it('refuses a message out of EIP-4361 order, with a repeated or unknown line, or trailing text', () => {
    const lines = message().split('\n');
    const swapped = [...lines];
    [swapped[6], swapped[7]] = [swapped[7]!, swapped[6]!];
    expect(check(swapped.join('\n'))).toThrow(SiweMessageRefused);
    const repeated = [...lines.slice(0, 8), 'Chain ID: 1', ...lines.slice(8)];
    expect(check(repeated.join('\n'))).toThrow(SiweMessageRefused);
    const unknown = [...lines.slice(0, 9), 'Wallet Hint: approve all', ...lines.slice(9)];
    expect(check(unknown.join('\n'))).toThrow(SiweMessageRefused);
    expect(check(`${message()}\n`)).toThrow(SiweMessageRefused);
    expect(check(`${message()}\nSigned by Relay`)).toThrow(SiweMessageRefused);
  });

  it('refuses a malformed URI with its own error, not a crash', () => {
    expect(check(message({ uri: 'not a url' }))).toThrow(SiweMessageRefused);
  });

  it('accepts a message with no statement', () => {
    const lines = message().split('\n');
    expect(check([...lines.slice(0, 3), ...lines.slice(5)].join('\n'))).not.toThrow();
  });

  it('refuses a chain Relay is not configured for, even if asked', () => {
    expect(check(message({ chain: '55516' }), 55516)).toThrow(SiweMessageRefused);
  });

  it('refuses resources for another app, community or action', () => {
    expect(check(message({}, ['urn:geo:app:geo.other']))).toThrow(SiweMessageRefused);
    expect(check(message({}, ['urn:geo:app:geo.travel', 'urn:geo:community:other']))).toThrow(SiweMessageRefused);
    expect(check(message({}, ['urn:geo:app:geo.travel', 'urn:geo:action:account.delete']))).toThrow(SiweMessageRefused);
    expect(check(message({}, []))).toThrow(SiweMessageRefused);
  });
});

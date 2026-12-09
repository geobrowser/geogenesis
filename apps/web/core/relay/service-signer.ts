import 'server-only';

import type { RelayConfig } from './config';
import { RelayError, type ServiceSigner } from './relay-client';
import { RelayRefusal } from '~/vendor/relay-service/client';
import { keyFromSeed, signDigest } from '~/vendor/relay-service/keys';
import { RelayService } from '~/vendor/relay-service/session';

const READ_ACTION = 'knowledge.read';
const WRITE_ACTION = 'knowledge.write';

/**
 * The app's registered web-signer service: its session proves admitted writes and read grants. The
 * seed never leaves this process.
 */
export function createServiceSigner(
  config: RelayConfig,
  signer: NonNullable<RelayConfig['signer']>,
  send: typeof fetch = fetch,
  now?: () => number
) {
  const key = keyFromSeed(signer.seed);
  const service = new RelayService({
    issuer: config.issuer,
    ...(config.apiOrigin !== config.issuer ? { apiOrigin: config.apiOrigin } : {}),
    identity: {
      subject: signer.subject,
      kid: signer.kid,
      key,
      appId: config.appId,
      actions: [READ_ACTION, WRITE_ACTION],
    },
    fetch: send,
    now,
  });
  return {
    keyIdHex: key.keyIdHex,
    async signer(): Promise<ServiceSigner> {
      try {
        const session = await service.session();
        return {
          accessToken: session.accessToken,
          principal: key.keyIdHex,
          sign: async digest => signDigest(key, digest),
        };
      } catch (error) {
        if (error instanceof RelayRefusal) throw new RelayError(error.status, error.code, error.field || null, error);
        throw error;
      }
    },
    /** Drops the cached service session after Relay refused it. */
    forget(): void {
      service.forget();
    },
  };
}

/** What proves knowledge calls: the web signer (Path A) or a person's agent key (Path B). */
export type ServiceSignerProvider = {
  readonly keyIdHex: string;
  signer(): Promise<ServiceSigner>;
  forget(): void;
};

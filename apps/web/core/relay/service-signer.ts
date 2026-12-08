import { keyFromSeed, signDigest } from '~/vendor/relay-service/keys';
import { RelayRefusal } from '~/vendor/relay-service/client';
import { RelayService } from '~/vendor/relay-service/session';

import type { RelayConfig } from './config';
import { RelayError, type ServiceSigner } from './relay-client';

const READ_ACTION = 'knowledge.read';
const WRITE_ACTION = 'knowledge.write';

/**
 * The app's registered web-signer service (`roles: ["executor", "delegate"]` in its manifest):
 * its own session proves admitted writes and read grants for the signed-in person. The seed
 * comes from `RELAY_SIGNER_SEED` and never leaves this process.
 */
export function createServiceSigner(config: RelayConfig, send: typeof fetch = fetch, now?: () => number) {
  const key = keyFromSeed(config.signer.seed);
  const service = new RelayService({
    issuer: config.issuer,
    ...(config.apiOrigin !== config.issuer ? { apiOrigin: config.apiOrigin } : {}),
    identity: {
      subject: config.signer.subject,
      kid: config.signer.kid,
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

export type ServiceSignerProvider = ReturnType<typeof createServiceSigner>;

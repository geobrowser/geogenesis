import { sign as cryptoSign, type KeyObject } from "node:crypto";

/** What a service asserts (auth's `service.assertion`): its subject, the issuer as audience in
 * canonical form, the application, the actions, a random identifier and whole-second times. */
export type AssertionClaims = {
  readonly subject: string;
  readonly audience: string;
  readonly appId: string;
  readonly actions: readonly string[];
  readonly jti: Uint8Array;
  readonly issuedAtMs: number;
  readonly lifetimeMs: number;
};

/** auth's bounds: a lifetime of at most five minutes, at most 32 actions, a 16-byte jti. */
export const MAX_LIFETIME_MS = 300_000;
export const MAX_ACTIONS = 32;
export const JTI_BYTES = 16;
const MEDIA_TYPE = "geo-service+jwt";

const base64url = (bytes: Uint8Array | string): string => Buffer.from(bytes).toString("base64url");

/** The 32 lowercase hex digits a subject is written as, from either UUID text form. */
export function subjectHex(value: string): string {
  const hex = value.replace(/-/g, "").toLowerCase();
  if (!/^[0-9a-f]{12}4[0-9a-f]{3}[89ab][0-9a-f]{15}$/.test(hex)) throw new Error("SubjectMalformed");
  return hex;
}

/** The compact JWS of a session assertion, byte for byte what auth's signer writes: the header
 * `{"alg":"EdDSA","typ":"geo-service+jwt","kid":<kid>}`, the claims in the order `iss`, `aud`,
 * `app_id`, `jti`, `iat`, `exp`, `actions`, and Ed25519 over the ASCII signing input. */
export function signAssertion(kid: string, claims: AssertionClaims, privateKey: KeyObject): string {
  if (!/^[A-Za-z0-9._:-]{1,64}$/.test(kid)) throw new Error("KidMalformed");
  if (claims.jti.length !== JTI_BYTES) throw new Error("JtiMalformed");
  if (!claims.actions.length || claims.actions.length > MAX_ACTIONS || new Set(claims.actions).size !== claims.actions.length ||
      claims.actions.some(action => !/^[A-Za-z0-9._:-]{1,128}$/.test(action))) throw new Error("ActionsMalformed");
  if (!/^[a-z][a-z0-9+.-]*:\/\/[^\s"]+$/i.test(claims.audience)) throw new Error("AudienceMalformed");
  const issued = Math.floor(claims.issuedAtMs / 1000);
  const lifetime = Math.floor(claims.lifetimeMs / 1000);
  if (issued < 0 || lifetime <= 0 || lifetime * 1000 > MAX_LIFETIME_MS) throw new Error("LifetimeMalformed");
  const header = JSON.stringify({ alg: "EdDSA", typ: MEDIA_TYPE, kid });
  const payload = JSON.stringify({ iss: subjectHex(claims.subject), aud: claims.audience, app_id: claims.appId, jti: base64url(claims.jti), iat: issued, exp: issued + lifetime, actions: claims.actions });
  const input = `${base64url(header)}.${base64url(payload)}`;
  const signature = cryptoSign(null, Buffer.from(input, "ascii"), privateKey);
  return `${input}.${base64url(new Uint8Array(signature))}`;
}

/**
 * Makes the Travel trips Relay signer key: `bun scripts/relay-signer-keygen.ts <seed-file>`.
 * The seed goes only to that file; keep it out of the repo.
 */
import { makeSignerKey } from './lib/relay-signer-key';

const seedPath = process.argv[2];
if (!seedPath || seedPath.startsWith('-')) {
  console.error('usage: bun scripts/relay-signer-keygen.ts <seed-file>');
  process.exit(2);
}

try {
  const report = makeSignerKey(seedPath);
  console.log(`seed written to ${seedPath} (mode 0600)`);
  console.log(`public key (Ed25519): ${report.publicKeyHex}`);
  console.log(`key id:               ${report.keyIdHex}`);
  console.log(`service subject:      ${report.subject}`);
  console.log('');
  console.log(`RELAY_SIGNER_SUBJECT=${report.subject}`);
  console.log('RELAY_SIGNER_KID=<the kid Relay registers for this key>');
  console.log(`RELAY_SIGNER_SEED=<the 64 hex digits in ${seedPath}>`);
} catch (error) {
  const code = (error as NodeJS.ErrnoException).code;
  console.error(code === 'EEXIST' ? `${seedPath} exists; refusing to overwrite a seed` : String(error));
  process.exit(1);
}

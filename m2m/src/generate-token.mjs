// Generates a token for the M2M API of Log Hub and the hash value the server is configured with.
// Usage and the way the token works: ../README.md. Writes no file.
//
// The reader of both formats is server/src/m2m/m2m-token.ts; the scheme is that of API-key format 2
// (server/src/api-keys/api-key.util.ts). Change them together.
import { createHash, randomBytes, randomInt } from 'node:crypto';
import { parseArgs } from 'node:util';
import { argon2id } from '@noble/hashes/argon2.js';

const USAGE = `Usage: node generate-token.js [--json]

Prints a new M2M token for Log Hub, once, and the M2M_TOKEN_HASHES line for the .env of the server.
Nothing is stored or sent anywhere.

  --json   print { "token", "id", "hash" } as JSON instead
  --help   print this text
`;

const PART_CHARS = 'abcdefghijklmnopqrstuvwxyz0123456789';
const PART_LENGTH = 26;
/** API_KEY_ARGON2_OPTIONS of the server. A part has 134 random bits, so the cost may be low. */
const ARGON2 = { m: 19, t: 2, p: 1 };

function randomPart() {
  return Array.from({ length: PART_LENGTH }, () => PART_CHARS[randomInt(PART_CHARS.length)]).join('');
}

function unpaddedBase64(bytes) {
  return Buffer.from(bytes).toString('base64').replace(/=+$/, '');
}

/** The argon2id hash of `text` as a PHC string, the form the server's argon2 library reads. */
function argon2idPhc(text) {
  const salt = randomBytes(16);
  const digest = argon2id(Buffer.from(text), salt, { ...ARGON2, dkLen: 32 });
  const params = `m=${ARGON2.m},t=${ARGON2.t},p=${ARGON2.p}`;
  return `$argon2id$v=19$${params}$${unpaddedBase64(salt)}$${unpaddedBase64(digest)}`;
}

function generateToken() {
  const id = randomBytes(4).toString('hex');
  const partA = randomPart();
  const partB = randomPart();
  const partBSalt = randomBytes(16).toString('hex');
  const partBHash = createHash('sha3-256').update(partBSalt).update(partB).digest('hex');
  // Docker Compose would interpolate the `$` of the PHC string.
  const partAHash = Buffer.from(argon2idPhc(partA)).toString('base64url');
  return {
    token: `lhm_${id}-${partA}-${partB}`,
    id,
    hash: ['v1', id, partBSalt, partBHash, partAHash].join('.'),
  };
}

function readOptions() {
  try {
    return parseArgs({ options: { json: { type: 'boolean' }, help: { type: 'boolean' } } }).values;
  } catch (err) {
    process.stderr.write(`${err.message}\n\n${USAGE}`);
    process.exit(1);
  }
}

const options = readOptions();
if (options.help) {
  process.stdout.write(USAGE);
} else {
  const generated = generateToken();
  process.stdout.write(
    options.json
      ? `${JSON.stringify(generated)}\n`
      : `Token for the platform's server. It is shown only now and cannot be recovered:

${generated.token}

Line for the .env of the Log Hub server. It is not the token:

M2M_TOKEN_HASHES=${generated.hash}
`,
  );
}

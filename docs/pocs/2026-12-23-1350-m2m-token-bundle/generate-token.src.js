// PoC generator: prints a token and the env value for the server, as JSON. Bundled by poc.js.
const { createHash, randomBytes } = require('crypto');
const { argon2id } = require('@noble/hashes/argon2.js');

const CHARS = 'abcdefghijklmnopqrstuvwxyz0123456789';
const ARGON2 = { m: 19, t: 2, p: 1 }; // API_KEY_ARGON2_OPTIONS of the server

function randomString(length) {
  let out = '';
  while (out.length < length) {
    const [byte] = randomBytes(1);
    if (byte < 252) out += CHARS[byte % 36];
  }
  return out;
}

const b64 = (bytes) => Buffer.from(bytes).toString('base64').replace(/=+$/, '');

const id = randomBytes(4).toString('hex');
const partA = randomString(26);
const partB = randomString(26);
const partBSalt = randomBytes(16).toString('hex');
const partBHash = createHash('sha3-256').update(partBSalt).update(partB).digest('hex');
const salt = randomBytes(16);
const digest = argon2id(Buffer.from(partA), salt, { ...ARGON2, dkLen: 32 });
const phc = `$argon2id$v=19$m=${ARGON2.m},t=${ARGON2.t},p=${ARGON2.p}$${b64(salt)}$${b64(digest)}`;

process.stdout.write(`${JSON.stringify({
  token: `lhm_${id}-${partA}-${partB}`,
  env: ['v1', id, partBSalt, partBHash, Buffer.from(phc).toString('base64url')].join('.'),
})}\n`);

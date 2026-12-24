// PoC: a dependency-free bundled M2M token generator, checked by the server's own argon2. See README.md.
// Usage: node poc.js   (needs npm install in server/ and hook/, and Docker for the last two checks)
const fs = require('fs');
const path = require('path');
const { createRequire } = require('module');
const { createHash } = require('crypto');
const { execFileSync } = require('child_process');

const repo = path.resolve(__dirname, '../../..');
const serverRequire = createRequire(path.join(repo, 'server', 'package.json'));
const hookRequire = createRequire(path.join(repo, 'hook', 'package.json'));
const argon2 = serverRequire('argon2');
const esbuild = hookRequire('esbuild');
const out = path.join(__dirname, 'out');
const bundle = path.join(out, 'generate-token.js');
const IMAGE = process.env.POC_NODE_IMAGE || 'node:24-bookworm';
let ok = true;
function check(name, passed, detail) {
  if (!passed) ok = false;
  process.stdout.write(`${passed ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}\n`);
}

async function verifies(token, env) {
  const [, id, partA, partB] = /^lhm_([0-9a-f]{8})-([a-z0-9]{26})-([a-z0-9]{26})$/.exec(token);
  const [version, envId, salt, hash, phc] = env.split('.');
  const actual = createHash('sha3-256').update(salt).update(partB).digest('hex');
  return version === 'v1' && envId === id && actual === hash
    && argon2.verify(Buffer.from(phc, 'base64url').toString(), partA);
}

async function main() {
  fs.mkdirSync(out, { recursive: true });
  esbuild.buildSync({
    entryPoints: [path.join(__dirname, 'generate-token.src.js')],
    outfile: bundle, bundle: true, platform: 'node', target: 'node18', format: 'cjs',
    nodePaths: [path.join(repo, 'server', 'node_modules')],
  });
  const text = fs.readFileSync(bundle, 'utf8');
  const required = [...new Set([...text.matchAll(/require\("([^"]+)"\)/g)].map((m) => m[1]))];
  check('the bundle is one file and needs only Node built-ins', required.every((r) => /^(node:)?crypto$/.test(r)),
    `${fs.statSync(bundle).size} bytes, requires ${required.join(', ')}`);

  const a = JSON.parse(execFileSync(process.execPath, [bundle], { cwd: out, encoding: 'utf8' }));
  const b = JSON.parse(execFileSync(process.execPath, [bundle], { cwd: out, encoding: 'utf8' }));
  check('the server argon2 accepts the token', await verifies(a.token, a.env), `env value ${a.env.length} characters`);
  const flip = (s, i) => s.slice(0, i) + (s[i] === 'a' ? 'b' : 'a') + s.slice(i + 1);
  check('a changed part A is refused', !(await verifies(flip(a.token, 15), a.env)));
  check('a changed part B is refused', !(await verifies(flip(a.token, 45), a.env)));
  check('the env value has no character special to .env or Compose', /^[A-Za-z0-9._-]+$/.test(a.env));
  const phc = Buffer.from(a.env.split('.')[4], 'base64url').toString();
  const started = process.hrtime.bigint();
  for (let i = 0; i < 100; i += 1) await argon2.verify(phc, 'x'.repeat(26));
  process.stdout.write(`INFO  one argon2 check on the server: ${(Number(process.hrtime.bigint() - started) / 1e8).toFixed(2)} ms\n`);

  const value = `${a.env},${b.env}`;
  fs.writeFileSync(path.join(out, 'test.env'), `M2M_TOKEN_HASHES=${value}\nRAW=${phc}\n`);
  fs.writeFileSync(path.join(out, 'docker-compose.yml'),
    `services:\n  app:\n    image: ${IMAGE}\n    env_file: test.env\n    network_mode: none\n`);
  const seen = execFileSync('docker', ['compose', '-p', 'poc-m2m-token', 'run', '--rm', '-T', 'app', 'node', '-p',
    'JSON.stringify([process.env.M2M_TOKEN_HASHES, process.env.RAW])'], { cwd: out, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  const [hashes, raw] = JSON.parse(seen);
  check('two values pass .env and Compose unchanged', hashes === value);
  process.stdout.write(`INFO  a raw argon2 hash through the same path: ${raw === phc ? 'unchanged' : 'damaged'}\n`);

  const inImage = JSON.parse(execFileSync('docker', ['run', '--rm', '--network', 'none', '-v', `${out}:/m2m:ro`,
    '--entrypoint', 'node', IMAGE, '/m2m/generate-token.js'], { encoding: 'utf8' }));
  check('the bundle runs in a container without a network', await verifies(inImage.token, inImage.env), IMAGE);
}

main().then(() => process.exit(ok ? 0 : 1), (err) => {
  process.stderr.write(`poc error: ${err.message}\n`);
  process.exit(1);
});

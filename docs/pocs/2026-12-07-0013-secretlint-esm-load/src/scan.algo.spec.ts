// Jest check: the server's jest 30 + ts-jest CommonJS setup must load the ESM-only secretlint.
import { scan, FAKE_AWS_ID } from './scan';

describe('secretlint under the server jest setup', () => {
  it('finds a fake AWS key id', async () => {
    const hits = await scan(`export AWS_ACCESS_KEY_ID=${FAKE_AWS_ID}\n`);
    console.log(JSON.stringify(hits));
    expect(hits.length).toBeGreaterThan(0);
  });
});

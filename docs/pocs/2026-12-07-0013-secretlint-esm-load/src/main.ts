// Entry for the ncc bundle check (the server is built with `ncc build server/src/main.ts`).
import { scan, FAKE_AWS_ID } from './scan';

void scan(`export AWS_ACCESS_KEY_ID=${FAKE_AWS_ID}\n`).then((hits) => {
  console.log(JSON.stringify(hits));
  process.exit(hits.length > 0 ? 0 : 1);
});

import { roundTrip } from './verify';
import { awsRoundTrip } from './aws-verify';

async function main() {
  console.log(`jose in ncc bundle: ${await roundTrip()}`);
  console.log('aws-jwt-verify in ncc bundle:', await awsRoundTrip());
}

main().catch((err) => {
  console.error('ncc bundle FAILED', err);
  process.exitCode = 1;
});

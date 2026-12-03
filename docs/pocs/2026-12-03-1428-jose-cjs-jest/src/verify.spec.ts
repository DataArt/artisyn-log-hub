import { roundTrip } from './verify';

test('jose verifies an RS256 token when loaded through ts-jest (CommonJS)', async () => {
  expect(await roundTrip()).toBe('A@B.com');
});

import { isUniqueViolation } from '../database/unique-violation';

/**
 * Creates an object that may already exist, or renames one to a name that may be taken.
 * `refuseExisting` looks for the other object and throws the 409 with `existing`. It runs before
 * `create` and, when a concurrent call was faster, again after the
 * rollback: PostgreSQL allows no query in a transaction with a failed insert.
 */
export async function createUnlessExists<T>(
  refuseExisting: () => Promise<void>,
  create: () => Promise<T>,
): Promise<T> {
  await refuseExisting();
  return refuseAfterRace(create, refuseExisting);
}

/** For a `create` that itself refuses an existing object: covers only the concurrent call. */
export async function refuseAfterRace<T>(
  create: () => Promise<T>,
  refuseExisting: () => Promise<void>,
): Promise<T> {
  try {
    return await create();
  } catch (err) {
    if (isUniqueViolation(err)) await refuseExisting();
    throw err;
  }
}

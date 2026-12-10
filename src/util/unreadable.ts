import type { UnreadableObject } from '../schema/serviceSchema.js';
import { CoreError } from './shared.js';

/**
 * Throws `PreconditionFailed` with the reason `unreadable_objects` while a
 * list could not read anything of `what`, with every item on the `cause`,
 * so nothing goes on without an object the Project holds.
 *
 * The message names the ids and the error types only, because a caller logs
 * it and an item's own message can hold a Value a schema rejected.
 */
export function refuseUnreadable(
  unreadable: readonly UnreadableObject[],
  what: string
): void {
  if (unreadable.length === 0) {
    return;
  }
  const named = unreadable.map(({ id, type }) => `"${id}" (${type})`);
  throw CoreError.preconditionFailed(
    `Some ${what} cannot be read: ${named.join(', ')}. Each is on the cause with why. Repair or remove each, then try again.`,
    unreadable,
    'unreadable_objects'
  );
}

/**
 * The `UnreadableObject` an id and the error reading it raised make, which
 * every list and the release diff answer an object they could not read with.
 *
 * An error that is no `CoreError` becomes `Internal` through
 * `CoreError.fromUnknown`. `reason` stays absent where the error carries
 * none, so a caller tells a key that is not there from one holding
 * undefined.
 */
export function unreadableOf(id: string, error: unknown): UnreadableObject {
  const read =
    error instanceof CoreError ? error : CoreError.fromUnknown(error);
  return {
    id,
    type: read.type,
    ...(read.reason === undefined ? {} : { reason: read.reason }),
    message: read.message,
  };
}

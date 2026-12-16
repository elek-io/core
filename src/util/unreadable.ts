import type { UnreadableObject } from '../schema/serviceSchema.js';
import { CoreError } from './shared.js';

/**
 * Throws `PreconditionFailed` with the reason `unreadable_objects` while
 * anything of `what` could not be read, with every item on the `cause`, so
 * nothing goes on without an object the Project holds.
 *
 * The message names the ids and the error types only, because a caller logs
 * it and an item's own message can hold a Value a schema rejected. It ends
 * by the types it names: a `VersionSkew` asks for an update of the
 * `@elek-io/core` dependency, because nothing in such a file is broken, and
 * every other type for a repair or a removal.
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
    `Some ${what} cannot be read: ${named.join(', ')}. Each is on the cause with why. ${remedyFor(unreadable)}`,
    unreadable,
    'unreadable_objects'
  );
}

/**
 * What the refusal ends with, for the error types and reasons the list
 * holds. Nothing in a file another Core wrote is broken, so a `VersionSkew`
 * names the dependency update or the upgrade instead of a repair, and a list
 * holding several kinds names each remedy for the items it fits.
 */
function remedyFor(unreadable: readonly UnreadableObject[]): string {
  const skewed = unreadable.filter(({ type }) => type === 'VersionSkew');
  const older = skewed.filter(({ reason }) => {
    return reason === 'older_core_version';
  }).length;
  const newer = skewed.length - older;
  const remedies = [
    newer === 0
      ? null
      : 'A newer Core wrote each VersionSkew, so update the "@elek-io/core" dependency to at least the version its cause names',
    older === 0
      ? null
      : 'An older Core wrote each VersionSkew naming "older_core_version", so upgrade that Project',
  ].filter((remedy) => remedy !== null);
  if (remedies.length === 0) {
    return 'Repair or remove each, then try again.';
  }
  if (skewed.length === unreadable.length) {
    return `${remedies.join('. ')}, then try again.`;
  }
  return `${remedies.join('. ')}. Repair or remove each other one, then try again.`;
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

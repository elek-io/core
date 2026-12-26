import type {
  CoreErrorReason,
  UnreadableObject,
  UnreadableProjectObject,
} from '../schema/serviceSchema.js';
import { CoreError } from './shared.js';

/**
 * Throws `PreconditionFailed` with the reason `unreadable_objects` while
 * anything of `what` could not be read, with every item on the `cause`, so
 * nothing goes on without an object the Project holds.
 *
 * The message names the ids and the error types only, because a caller logs
 * it and an item's own message can hold a Value a schema rejected. It ends
 * by the types it names: a `VersionSkew` a newer Core wrote asks for an
 * update of the `@elek-io/core` dependency and one an older Core wrote for
 * an upgrade, because nothing in such a file is broken, and every other type
 * for a repair or a removal. Each remedy names the ids it fits.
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
 * names the dependency update or the upgrade instead of a repair, each with
 * the ids it fits, so a list holding both directions tells them apart.
 */
function remedyFor(unreadable: readonly UnreadableObject[]): string {
  const skewed = unreadable.filter(({ type }) => type === 'VersionSkew');
  const olderReason: CoreErrorReason = 'older_core_version';
  const quoted = (items: readonly UnreadableObject[]): string => {
    return items.map(({ id }) => `"${id}"`).join(', ');
  };
  const older = skewed.filter(({ reason }) => reason === olderReason);
  // Every other skew is one a newer Core wrote, which is the direction a
  // `VersionSkew` carrying no reason at all would be read as too
  const newer = skewed.filter(({ reason }) => reason !== olderReason);
  const remedies = [
    newer.length === 0
      ? null
      : `A newer Core wrote ${quoted(newer)}, so update the "@elek-io/core" dependency to at least the version each cause names`,
    older.length === 0
      ? null
      : `An older Core wrote ${quoted(older)}, so upgrade each of those Projects`,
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

/**
 * How a refusal of a Project names one object it cannot read: the type of
 * object, its id and the type of the error. The copy of a Contract version
 * carries that version too, because a Project keeping two copies holds both
 * under one Contract id and a person has to know which file to repair.
 */
export function namedUnreadable(object: UnreadableProjectObject): string {
  const at =
    object.version === undefined ? '' : ` at version "${object.version}"`;
  return `the ${object.objectType} "${object.id}"${at} (${object.type})`;
}

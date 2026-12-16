import { describe, expect, it } from 'vitest';
import type { UnreadableObject } from '../schema/serviceSchema.js';
import { CoreError } from './shared.js';
import { refuseUnreadable } from './unreadable.js';

/**
 * How the shared refusal ends, which is the only remedy a person reading a
 * refused call gets. Every caller of it is proven against real Projects, the
 * Release in `ReleaseService.test.ts` and the commands in
 * `cli/unreadable.test.ts`.
 */
describe('refuseUnreadable', function () {
  const ids = {
    collection: '00000000-0000-4000-8000-000000000001',
    entry: '00000000-0000-4000-8000-000000000002',
  };

  /** An object a read could not take, as a failed read answers it */
  function unreadable(
    id: string,
    type: UnreadableObject['type'],
    reason?: UnreadableObject['reason']
  ): UnreadableObject {
    return {
      id,
      type,
      ...(reason === undefined ? {} : { reason }),
      message: `Reading "${id}" failed`,
    };
  }

  /** The refusal itself, so a test reads the message a caller shows */
  function refusalOf(unreadables: UnreadableObject[]): CoreError {
    let caught: unknown = null;
    try {
      refuseUnreadable(unreadables, 'objects to release');
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(CoreError);
    if (!(caught instanceof CoreError)) {
      throw new Error('refuseUnreadable took the unreadable objects');
    }
    return caught;
  }

  it('should ask for a repair or a removal while no object is a version skew', function () {
    const refusal = refusalOf([
      unreadable(ids.collection, 'BadRequest'),
      unreadable(ids.entry, 'Internal'),
    ]);

    expect(refusal.message).toEqual(
      `Some objects to release cannot be read: "${ids.collection}" (BadRequest), "${ids.entry}" (Internal). Each is on the cause with why. Repair or remove each, then try again.`
    );
  });

  it('should ask for the dependency update alone while every object is a version skew', function () {
    const refusal = refusalOf([
      unreadable(ids.collection, 'VersionSkew', 'newer_core_version'),
      unreadable(ids.entry, 'VersionSkew', 'newer_core_version'),
    ]);

    expect(refusal.message).toEqual(
      `Some objects to release cannot be read: "${ids.collection}" (VersionSkew), "${ids.entry}" (VersionSkew). Each is on the cause with why. A newer Core wrote "${ids.collection}", "${ids.entry}", so update the "@elek-io/core" dependency to at least the version each cause names, then try again.`
    );
  });

  it('should ask for the upgrade of a Project an older Core wrote', function () {
    const refusal = refusalOf([
      unreadable(ids.collection, 'VersionSkew', 'older_core_version'),
    ]);

    expect(refusal.message).toEqual(
      `Some objects to release cannot be read: "${ids.collection}" (VersionSkew). Each is on the cause with why. An older Core wrote "${ids.collection}", so upgrade each of those Projects, then try again.`
    );
  });

  it('should ask for each remedy while both directions of the skew are there', function () {
    const refusal = refusalOf([
      unreadable(ids.collection, 'VersionSkew', 'newer_core_version'),
      unreadable(ids.entry, 'VersionSkew', 'older_core_version'),
    ]);

    // Each remedy names the ids it fits, so a list holding both
    // directions tells the reader which Project each step is about
    expect(refusal.message).toEqual(
      `Some objects to release cannot be read: "${ids.collection}" (VersionSkew), "${ids.entry}" (VersionSkew). Each is on the cause with why. A newer Core wrote "${ids.collection}", so update the "@elek-io/core" dependency to at least the version each cause names. An older Core wrote "${ids.entry}", so upgrade each of those Projects, then try again.`
    );
  });

  it('should ask for both while a version skew sits beside another error', function () {
    const refusal = refusalOf([
      unreadable(ids.collection, 'VersionSkew', 'newer_core_version'),
      unreadable(ids.entry, 'BadRequest'),
    ]);

    expect(refusal.message).toEqual(
      `Some objects to release cannot be read: "${ids.collection}" (VersionSkew), "${ids.entry}" (BadRequest). Each is on the cause with why. A newer Core wrote "${ids.collection}", so update the "@elek-io/core" dependency to at least the version each cause names. Repair or remove each other one, then try again.`
    );
  });
});

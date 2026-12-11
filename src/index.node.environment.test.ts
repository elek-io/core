import { afterEach, describe, expect, it, vi } from 'vitest';
import ElekIoCore, { CoreError } from './index.node.js';
// Erased at build time, so the hoisted replacement below stays the only
// import of the module it replaces
import type * as NodeUtil from './util/node.js';

/**
 * The constructor collects a resolver's `CoreError` into one refusal and
 * leaves every other failure as it was thrown, so a programming error
 * inside a resolver never reaches the caller as an unusable environment.
 *
 * No resolver throws such a failure today, which is why this file replaces
 * one. It gets a file of its own, because the replacement reaches every
 * construction in the file it sits in.
 */
const broken = vi.hoisted(function () {
  return { message: 'Cannot read properties of undefined (reading "trim")' };
});

vi.mock('./util/node.js', async function (importOriginal) {
  const original = await importOriginal<typeof NodeUtil>();
  return {
    ...original,
    // The last resolver the constructor calls, so a refusal before it is
    // collected by the time this one fails
    resolveCloudToken: function (): string | null {
      throw new TypeError(broken.message);
    },
  };
});

describe('a resolver failure that is not a refusal', function () {
  afterEach(function () {
    vi.unstubAllEnvs();
  });

  it('reaches the caller as it was thrown', function () {
    const construct = () => new ElekIoCore();

    expect(construct).toThrow(TypeError);
    expect(construct).toThrow(broken.message);
    expect(construct).not.toThrow(CoreError);
  });

  it('wins over a refusal the constructor collected before it', function () {
    vi.stubEnv('ELEK_IO_READ_ONLY', 'yes');
    const construct = () => new ElekIoCore();

    expect(construct).toThrow(TypeError);
    expect(construct).toThrow(broken.message);
    expect(construct).not.toThrow('cannot use its environment');
    expect(construct).not.toThrow('ELEK_IO_READ_ONLY');
  });
});

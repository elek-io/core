import { describe, expect, it } from 'vitest';
import * as schemas from '../schema/index.js';
import { schemaNamed } from './schemaNamed.js';

describe('a schema read by name', function () {
  it('is the export of the index that carries the name', function () {
    expect(schemaNamed('projectFileSchema')).toBe(schemas.projectFileSchema);
  });

  it('names what the index does not export, rather than reading as nothing', function () {
    expect(() => schemaNamed('projectDocumentSchema')).toThrow(
      'projectDocumentSchema is no schema of the index'
    );
  });
});

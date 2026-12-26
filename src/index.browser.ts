// Export all schemas and shared code that works inside browser environments,
// excluding all code that requires filesystem access / git integration etc.
export * from './schema/index.js';
export * from './util/shared.js';
// The `cause` an update throws, so a consumer can branch on it
export type * from './util/entryIssue.js';
// What a Destination cannot take, so a consumer can branch on it
export type * from './util/destinationIssue.js';
// What following a theme's new version left a website with
export type * from './util/destinationVersion.js';
// What a Release would change and what stops it, as `prepare()` answers it
export type * from './util/releasePreparation.js';
// Which part of a git address is a credential, so a consumer masking one
// reads it the way Core's own refusal does
export * from './util/gitAddress.js';

// Also export the type of ElekIoCore but not the code itself
// This is needed to be able to import and use the type inside the preload script
export type { default } from './index.node.js';

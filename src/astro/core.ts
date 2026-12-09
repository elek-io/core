import Fs from 'fs-extra';
import ElekIoCore, { CoreError } from '../index.node.js';
import { contentChannelSchema } from '../schema/projectSchema.js';
import { resolveContentRef } from '../util/node.js';

let coreInstance: ElekIoCore | undefined;

/**
 * The process-wide ElekIoCore, created on first call so importing the astro
 * entry has no side effect. Every later call returns that same instance,
 * configured from the ELEK_IO_* variables read once at construction.
 *
 * Caching and the process error handlers are off on purpose, and the
 * log level is left to ELEK_IO_LOG_LEVEL. Nothing disposes it, so a caller
 * must not call `dispose()` on what it hands back.
 *
 * @see ../../contributing/astro-entry.md
 * @see ../../contributing/logging.md
 */
export function getCore(): ElekIoCore {
  if (!coreInstance) {
    coreInstance = new ElekIoCore({
      cache: false,
      log: { hasProcessErrorHandlers: false },
    });
  }
  return coreInstance;
}

/**
 * Throws a typed, actionable error when the Project is not in the
 * data directory, which on a CI runner usually means the elek()
 * integration is missing from astro.config
 *
 * Refuses a copy no provisioning marker names while ELEK_IO_CHANNEL asks
 * for `release` or `preview`: such a copy is the working copy of another
 * application, which holds drafts rather than either channel.
 *
 * The way out it names for the channel is a data directory of its own,
 * because provisioning refuses the same copy before any loader runs, so
 * a remoteUrl alone leaves the build where it was.
 */
export async function ensureProjectAvailable(
  core: ElekIoCore,
  alias: string,
  projectId: string
): Promise<void> {
  if (!(await Fs.pathExists(core.util.pathTo.project(projectId)))) {
    throw CoreError.notFound(
      `Project "${alias}" (${projectId}) was not found in the data directory "${core.options.dataDir}". Add the elek() integration to astro.config to provision it from its remote, or point ELEK_IO_DATA_DIR at the directory holding the Project. See the provisioning guide in the docs of @elek-io/core.`
    );
  }

  // An unset variable reads the copy as it is, which is what astro dev
  // does on a machine where the Desktop app keeps the Project. An exact
  // version in the variable throws BadRequest in here, as it does for
  // the integration
  const channel = resolveContentRef(contentChannelSchema.enum.draft);
  if (channel === contentChannelSchema.enum.draft) {
    return;
  }

  if (
    await Fs.pathExists(core.util.pathTo.projectProvisionedMarker(projectId))
  ) {
    return;
  }

  throw CoreError.preconditionFailed(
    `ELEK_IO_CHANNEL asks for "${channel}", but Project "${alias}" (${projectId}) in the data directory "${core.options.dataDir}" is managed by another application, for example elek.io Desktop, so it holds drafts rather than "${channel}". Unset ELEK_IO_CHANNEL or set it to "draft" to read those drafts, or for "${channel}" point ELEK_IO_DATA_DIR at a directory of its own, which "elek provision" or the elek() integration with a remoteUrl fills from the remote.`
  );
}

/**
 * Logs what a loader is about to read, so a build states its content state
 * rather than leaving it to be guessed from the output.
 *
 * The line carries the Project's name and version, the data directory, and a
 * source label: the branch name, or the literal `Release tag` when HEAD is
 * detached.
 */
export async function logReadingProject(
  core: ElekIoCore,
  projectId: string,
  log: (message: string) => void
): Promise<void> {
  const project = await core.projects.read({ id: projectId });
  const branch = await core.projects.branches.current({ id: projectId });
  const source = branch || 'Release tag';
  log(
    `Reading Project "${project.name}" version ${project.version} (${source}) from "${core.options.dataDir}"`
  );
}

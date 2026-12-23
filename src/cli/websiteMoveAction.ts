import type { WebsiteMoveProps } from '../schema/index.js';
import { getCore, websiteNamed, websitesOf } from './util.js';

/**
 * Moves the theme of a website of a Project to another git address and says
 * which other websites of the Project moved with it.
 *
 * The address is checked against every version the Project keeps a copy of,
 * and the new one is written and committed in the Project of Core's data
 * directory, on its `draft` branch. A Project off that branch is refused. A
 * synchronize takes it to the Project's remote. Throws on failure, the binary
 * entry presents the error.
 */
export const websiteMoveAction = async ({
  project,
  name,
  theme,
}: WebsiteMoveProps) => {
  const core = getCore();
  const websites = await websitesOf(core, project);
  const website = websiteNamed(websites, project, name);
  const moved = await core.contracts.update({
    projectId: project,
    id: website.contract.id,
    origin: { kind: 'git', url: theme },
  });
  const alsoMoved = websites.filter((candidate) => {
    return candidate.contract.id === moved.id && candidate.id !== website.id;
  });

  // Ids rather than the website's name, which somebody typed. This goes
  // through Core's logger, so it lands in a log file that can be attached to
  // a bug report. See contributing/logging.md.
  core.logger.info({
    source: 'core',
    message: `Website ${website.id} of Project ${project} reads Contract ${moved.id} at its new address${
      alsoMoved.length === 0
        ? ''
        : `, and so do ${alsoMoved.map(({ id }) => id).join(', ')}`
    }. The address it came from stays in the Project's history. Synchronize the Project to take the new one to its remote.`,
  });
};

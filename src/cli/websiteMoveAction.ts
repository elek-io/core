import type { WebsiteMoveProps } from '../schema/index.js';
import { getCore, websiteNamed, websitesOf } from './util.js';

/**
 * Moves the theme of a website of a Project to another git address and says
 * which other websites of the Project moved with it.
 *
 * The address is checked against every version the Project keeps a copy of,
 * and the new one is written and committed in the Project of Core's data
 * directory, on its `draft` branch. A Project off that branch is refused. A
 * synchronize takes it to the Project's remote. A move to the address the
 * Contract already has writes nothing and says so. Throws on failure, the
 * binary entry presents the error.
 */
export const websiteMoveAction = async ({
  project,
  name,
  theme,
}: WebsiteMoveProps) => {
  const core = getCore();
  const websites = await websitesOf(core, project);
  const website = websiteNamed(websites, project, name);
  // The address before the move, which is what says whether anything was
  // written: a move to the address the Contract has is answered as it is
  const before = await core.contracts.read({
    projectId: project,
    id: website.contract.id,
  });
  const moved = await core.contracts.update({
    projectId: project,
    id: website.contract.id,
    origin: { type: 'git', url: theme },
  });

  // Nothing was written, so nothing moved and nothing waits for a
  // synchronize. Ids rather than the website's name, which somebody typed, as
  // every record of a website is. See contributing/logging.md.
  if (
    before.origin.type === moved.origin.type &&
    before.origin.url === moved.origin.url
  ) {
    core.logger.info({
      source: 'core',
      message: `Website ${website.id} of Project ${project} already reads Contract ${moved.id} at that address, so nothing was written`,
    });
    return;
  }

  const alsoMoved = websites.filter((candidate) => {
    return candidate.contract.id === moved.id && candidate.id !== website.id;
  });

  // The names go to the person at the terminal, because a move reaches
  // websites they did not name, and the one they named reads as one of them.
  // Core's logger gets the ids, which is what resolves the line against the
  // Project without putting a name somebody typed in a log file. See
  // contributing/logging.md.
  console.log(
    `These websites of the Project read the theme at its new address: ${[
      website,
      ...alsoMoved,
    ]
      .map((candidate) => `"${candidate.name}"`)
      .join(', ')}.`
  );
  core.logger.info({
    source: 'core',
    message: `Website ${website.id} of Project ${project} reads Contract ${moved.id} at its new address${
      alsoMoved.length === 0
        ? ''
        : `, and so do ${alsoMoved.map(({ id }) => id).join(', ')}`
    }. The address it came from stays in the Project's history. Synchronize the Project to take the new one to its remote.`,
  });
};

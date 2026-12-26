import Fs from 'fs-extra';
import Path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import {
  componentFileSchema,
  contractFileSchema,
  contractSchema,
  contractVersionFileSchema,
  countContractsSchema,
  contractFromProjectSchema,
  flattenFieldDefinitions,
  listContractsSchema,
  objectTypeSchema,
  projectFromContractSchema,
  projectScopeSchema,
  readContractSchema,
  readContractVersionSchema,
  readThemeContractSchema,
  serviceTypeSchema,
  themeVersionsSchema,
  updateContractSchema,
  CONTRACT_FILE_NAME,
  type ComponentFile,
  type Contract,
  type ContractFile,
  type ContractVersionFile,
  type CountContractsProps,
  type ElekIoCoreOptions,
  type ContractFromProjectProps,
  type KeptContract,
  type ListContractsProps,
  type PaginatedList,
  type Project,
  type ProjectFromContractProps,
  type ReadContractProps,
  type ReadContractVersionProps,
  type ReadThemeContractProps,
  type ThemeContract,
  type ThemeVersionsProps,
  type UpdateContractProps,
  type Uuid,
  type Version,
} from '../schema/index.js';
import {
  assertContractOpens,
  classifyContractDuplicates,
  contractCopyOf,
  contractLanguages,
  keptAtOrigin,
  missingContractReferences,
  parseContract,
  withoutVersions,
} from '../util/contract.js';
import { contractComponentsNeeded } from '../util/contractCreate.js';
import { classifyUnsafeAddress } from '../util/git.js';
import {
  isFileNotFound,
  themeContractFileIn,
  type PathTo,
} from '../util/node.js';
import { CoreError, datetime, uuid } from '../util/shared.js';
import {
  newestThemeVersion,
  themeVersions,
  themeVersionTag,
  versionsNewestFirst,
} from '../util/theme.js';
import { AbstractEntityService } from './AbstractEntityService.js';
import { migrateContractFile } from './migrations/index.js';
import type { CacheService } from './CacheService.js';
import type { GitService } from './GitService.js';
import type { JsonFileService } from './JsonFileService.js';
import type { LogService } from './LogService.js';
import type { ProjectService } from './ProjectService.js';

/**
 * Contracts, each the folder `contracts/<uuid>/` holding `contract.json`
 * and one `<version>.json` copy per version a Destination uses.
 *
 * A Contract states what a theme needs. `export()` writes one from a
 * Project, `import()` makes a new Project from one, and `readFromTheme()`
 * reads one from a git address with the person's own git access. Adding a
 * website keeps it in the Project once per origin, which `read()` and
 * `list()` answer.
 *
 * @see ../../docs/destinations.md
 */
export class ContractService extends AbstractEntityService {
  private coreVersion: string;
  private projectService: ProjectService;

  public constructor(
    coreVersion: string,
    options: ElekIoCoreOptions,
    pathTo: PathTo,
    logService: LogService,
    gitService: GitService,
    jsonFileService: JsonFileService,
    cacheService: CacheService,
    projectService: ProjectService
  ) {
    super(
      serviceTypeSchema.enum.Contract,
      options,
      pathTo,
      logService,
      gitService,
      jsonFileService,
      cacheService
    );
    this.coreVersion = coreVersion;
    this.projectService = projectService;
  }

  /**
   * The Project's Collections and Components as a Contract, under the name,
   * version and Destination type given and with the version of this Core at
   * its top. An author or a description the props leave out is written as
   * `null`, and Core takes neither from a `package.json`. Nothing is
   * written, the caller decides where it goes.
   *
   * Throws `BadRequest` naming every Collection and Component a field
   * definition points at that the Project does not hold, because a Contract
   * whose references lead nowhere cannot be filled.
   */
  public async export(props: ContractFromProjectProps): Promise<Contract> {
    return this.validated(
      'export',
      contractFromProjectSchema,
      props,
      async (validatedProps) => {
        await this.assertProjectOpens('export', validatedProps.projectId);
        const collections = await this.readCollections(
          validatedProps.projectId
        );
        const components = await this.readComponents(validatedProps.projectId);

        const missing = missingContractReferences({ collections, components });
        if (missing.length > 0) {
          const named = missing.map((reference) => {
            return `${reference.objectType} "${reference.id}", which field definition "${reference.fieldDefinitionId}" of "${reference.referencedBy}" points at`;
          });
          throw CoreError.badRequest(
            `Cannot export a Contract of Project "${validatedProps.projectId}", because it would leave out ${named.join(', ')}. Point the field definition at something the Project holds, or add what is missing.`
          );
        }

        return contractSchema.parse({
          coreVersion: this.coreVersion,
          name: validatedProps.name,
          version: validatedProps.version,
          destinationType: validatedProps.destinationType,
          author: validatedProps.author ?? null,
          description: validatedProps.description ?? null,
          collections,
          components,
        });
      }
    );
  }

  /**
   * A new Project holding the Contract's Collections and Components under
   * the Contract's own ids, each committed as a `create` on `draft`. It
   * supports every language the Contract carries and `defaultLanguage`.
   *
   * Throws `BadRequest` for a duplicate id or slug, a reference the
   * Contract does not hold, Components in a ring or a Contract naming no
   * Core version, and `VersionSkew` for one a newer Core exported. A write
   * failing later removes the new Project again.
   *
   * @see ../../docs/destinations.md
   */
  public async import(props: ProjectFromContractProps): Promise<Project> {
    this.assertNotReadOnly('import');
    // Before the props are parsed, so a Contract that names no Core version
    // is refused with the step that writes one rather than with a schema's
    // own words
    assertContractOpens(props.contract, 'The Contract');
    return this.mutating(
      'import',
      projectFromContractSchema,
      props,
      async (validatedProps) => {
        const { contract, defaultLanguage } = validatedProps;
        assertImportable(contract);

        const carried = contractLanguages(contract);
        const [first = defaultLanguage, ...others] = carried.includes(
          defaultLanguage
        )
          ? carried
          : [...carried, defaultLanguage];
        const project = await this.projectService.create({
          name: validatedProps.name,
          description: validatedProps.description,
          settings: {
            language: {
              default: defaultLanguage,
              supported: [first, ...others],
            },
          },
        });

        try {
          // Components first, which the Collections' dynamic fields name
          for (const component of contract.components) {
            await this.createObjectFile(project.id, {
              objectType: 'component',
              file: { ...component, ...this.createdNow() },
            });
          }
          for (const collection of contract.collections) {
            await this.createObjectFile(project.id, {
              objectType: 'collection',
              file: { ...collection, ...this.createdNow() },
            });
          }
        } catch (error) {
          await this.projectService
            .delete({ id: project.id, force: true })
            .catch((deleteError: unknown) => {
              this.logService.error({
                source: 'core',
                message: `Failed to remove Project "${project.id}" after a failed import, it has to be removed by hand`,
                meta: {
                  'elek.project.id': project.id,
                  'exception.message':
                    deleteError instanceof Error
                      ? deleteError.message
                      : String(deleteError),
                },
              });
            });
          throw error;
        }

        return project;
      }
    );
  }

  /**
   * The Contract a theme states at a git address, read at the newest version
   * it tagged or at the one given, with the version and the commit it came
   * from. Core reads it with the person's own git access alone.
   *
   * Throws `BadRequest` for an address it refuses and for a Contract that
   * does not parse or carries another version, `PreconditionFailed` for an
   * address that tagged none, `NotFound` when the version holds no Contract,
   * `Unauthorized` without access and `Internal` for one it cannot read.
   *
   * @see ../../docs/destinations.md
   */
  public async readFromTheme(
    props: ReadThemeContractProps
  ): Promise<ThemeContract> {
    return this.validated(
      'readFromTheme',
      readThemeContractSchema,
      props,
      async (validatedProps) => {
        return this.themeContractAt(
          validatedProps.url,
          await this.tagRefNames(validatedProps.url),
          validatedProps.version
        );
      }
    );
  }

  /**
   * The versions a theme tagged at a git address, newest first, read with
   * the person's own git access. Empty for an address that tagged none.
   *
   * A pre-release is listed too, because an app may offer one. It is never
   * taken unless it is named, see `readFromTheme`.
   *
   * Throws what `readFromTheme` throws about the address itself.
   *
   * @see ../../docs/destinations.md
   */
  public async versionsFromTheme(props: ThemeVersionsProps): Promise<string[]> {
    return this.validated(
      'versionsFromTheme',
      themeVersionsSchema,
      props,
      async (validatedProps) => {
        return themeVersions(await this.tagRefNames(validatedProps.url));
      }
    );
  }

  /**
   * A Contract the Project keeps, with every version it holds a copy of.
   * Throws `NotFound` when the Project keeps no Contract under that id.
   */
  public async read(props: ReadContractProps): Promise<KeptContract> {
    return this.validated(
      'read',
      readContractSchema,
      props,
      async (validatedProps) => {
        await this.assertProjectOpens('read', validatedProps.projectId);
        const contractFile = await this.jsonFileService.read(
          this.pathTo.contractFile(validatedProps.projectId, validatedProps.id),
          contractFileSchema
        );
        return {
          ...contractFile,
          versions: await this.versionsOf(
            validatedProps.projectId,
            validatedProps.id
          ),
        };
      }
    );
  }

  /**
   * The copy of a Contract at one version, with the commit of its origin it
   * was read from. Throws `NotFound` when the Project holds no copy of it.
   */
  public async readVersion(
    props: ReadContractVersionProps
  ): Promise<ContractVersionFile> {
    return this.validated(
      'readVersion',
      readContractVersionSchema,
      props,
      async (validatedProps) => {
        await this.assertProjectOpens('readVersion', validatedProps.projectId);
        return this.jsonFileService.read(
          this.pathTo.contractVersionFile(
            validatedProps.projectId,
            validatedProps.id,
            validatedProps.version
          ),
          contractVersionFileSchema
        );
      }
    );
  }

  /**
   * Changes the git address a Contract the Project keeps comes from, and
   * commits. Every Destination on it follows, with its Mapping and versions
   * as they are, and the address it came from stays in the Project's history.
   * Throws `PreconditionFailed` read-only, on a provisioned copy, off `draft`
   * and while a kept Contract is unreadable, `Conflict` naming every kept
   * Contract at the new address, `BadRequest` naming every version it lacks,
   * carries another Contract at or holds no Contract of, `VersionSkew` for a
   * Contract a newer major or minor of Core exported there, `NotFound` while
   * the Project keeps no Contract under that id, and what `readFromTheme`
   * throws about the address. The address it has is answered as it is.
   */
  public async update(props: UpdateContractProps): Promise<KeptContract> {
    this.assertNotReadOnly('update');
    const { projectId } = this.parseOrThrow(
      'update',
      projectScopeSchema,
      props,
      updateContractSchema
    );
    await this.assertNotProvisioned('update', projectId);
    await this.assertProjectOpens('update', projectId);
    await this.assertOnDraft('update', projectId);

    return this.mutating(
      'update',
      updateContractSchema,
      props,
      async (validatedProps) => {
        const { origin } = validatedProps;
        const kept = await this.read({
          projectId: validatedProps.projectId,
          id: validatedProps.id,
        });
        if (
          kept.origin.type === origin.type &&
          kept.origin.url === origin.url
        ) {
          return kept;
        }

        const others = keptAtOrigin({
          projectId: validatedProps.projectId,
          kept: await this.list({
            projectId: validatedProps.projectId,
            limit: 0,
          }),
          origin,
        });
        if (others.length > 0) {
          const named = quoted(others.map(({ id }) => id));
          throw CoreError.conflict(
            others.length === 1
              ? `Project "${validatedProps.projectId}" already keeps Contract ${named} at that address, and it keeps one Contract per address. Move that Contract instead, or give this one an address of its own.`
              : `Project "${validatedProps.projectId}" already keeps Contracts ${named} at that address, and it keeps one Contract per address. Move those Contracts instead, or give this one an address of its own.`
          );
        }
        await this.assertThemeCarries(
          validatedProps.projectId,
          kept,
          origin.url
        );

        const projectPath = this.pathTo.project(validatedProps.projectId);
        const contractFilePath = this.pathTo.contractFile(
          validatedProps.projectId,
          kept.id
        );
        const contractFile: ContractFile = {
          ...withoutVersions(kept),
          origin,
          updated: datetime(),
        };
        await this.withGitRollback(projectPath, async () => {
          await this.jsonFileService.update(
            contractFile,
            contractFilePath,
            contractFileSchema
          );
          await this.gitService.add(projectPath, [contractFilePath]);
          await this.gitService.commit(projectPath, {
            method: 'update',
            reference: { objectType: 'contract', id: kept.id },
          });
        });

        return { ...contractFile, versions: kept.versions };
      }
    );
  }

  /**
   * One page of the Contracts the Project keeps, newest first.
   *
   * Every Contract is read before the page is cut, because the folder order
   * says nothing about when one was kept, so `total` counts the folders
   * while the page comes out of the ones that read. `unreadable` holds every
   * one that did not, whichever page is asked for.
   */
  public async list(
    props: ListContractsProps
  ): Promise<PaginatedList<KeptContract>> {
    return this.validated(
      'list',
      listContractsSchema,
      props,
      async (validatedProps) => {
        await this.assertProjectOpens('list', validatedProps.projectId);
        const limit = validatedProps.limit ?? 15;
        const offset = validatedProps.offset ?? 0;
        const ids = await this.contractIds(validatedProps.projectId);
        const { list: kept, unreadable } = await this.collectResults(
          ids,
          (id) => this.read({ projectId: validatedProps.projectId, id })
        );
        const newestFirst = kept.toSorted((a, b) => {
          return b.created.localeCompare(a.created);
        });
        return {
          total: ids.length,
          limit,
          offset,
          list:
            limit === 0
              ? newestFirst.slice(offset)
              : newestFirst.slice(offset, offset + limit),
          unreadable,
        };
      }
    );
  }

  /**
   * How many Contracts the Project keeps, without reading one, so it counts
   * the ones `list` answers in `unreadable` as well
   */
  public async count(props: CountContractsProps): Promise<number> {
    return this.validated(
      'count',
      countContractsSchema,
      props,
      async (validatedProps) => {
        await this.assertProjectOpens('count', validatedProps.projectId);
        return (await this.contractIds(validatedProps.projectId)).length;
      }
    );
  }

  /**
   * Migrates a potentially outdated `contract.json` to the current schema, from the
   * Core version of the `project.json` it belongs to.
   *
   * Throws `BadRequest` when the file does not match what Core expects, with
   * the underlying `ZodError` as its cause, and `VersionSkew` for a
   * `fromVersion` of a newer major or minor. Reads no disk.
   */
  public migrate(
    fromVersion: Version,
    potentiallyOutdatedContractFile: unknown
  ) {
    return migrateContractFile(fromVersion, potentiallyOutdatedContractFile);
  }

  /**
   * Throws `BadRequest` naming every version the Project keeps a copy of
   * that a git address does not tag, tags with another Contract than the
   * copy, or tags without a Contract of that version, so a move names all
   * of them at once rather than the first.
   *
   * The tags the address advertises are read once, which refuses an address
   * Core does not accept before git runs, and every version is read against
   * those. The Contract rather than the commit is compared, because a theme
   * can tag a version it released again at a new commit.
   */
  private async assertThemeCarries(
    projectId: Uuid,
    kept: KeptContract,
    url: string
  ): Promise<void> {
    const refNames = await this.tagRefNames(url);
    const tagged = themeVersions(refNames);
    const missing: string[] = [];
    const different: string[] = [];
    const unreadable: string[] = [];
    for (const version of kept.versions) {
      if (tagged.includes(version) === false) {
        missing.push(version);
        continue;
      }
      const theme = await this.themeContractAt(url, refNames, version).catch(
        (error: unknown) => {
          if (isTagWithoutContract(error)) {
            return null;
          }
          throw error;
        }
      );
      if (theme === null) {
        unreadable.push(version);
        continue;
      }
      const copy = await this.readVersion({ projectId, id: kept.id, version });
      if (isDeepStrictEqual(contractCopyOf(theme.contract), copy.contract)) {
        continue;
      }
      different.push(version);
    }
    if (
      missing.length === 0 &&
      different.length === 0 &&
      unreadable.length === 0
    ) {
      return;
    }

    const named = [
      ...(missing.length === 0 ? [] : [`does not tag ${quoted(missing)}`]),
      ...(different.length === 0
        ? []
        : [`carries another Contract at ${quoted(different)}`]),
      ...(unreadable.length === 0
        ? []
        : [`holds no Contract of ${quoted(unreadable)}`]),
    ];
    throw CoreError.badRequest(
      `Contract "${kept.id}" cannot move, because the address ${named.join(' and ')}. Project "${projectId}" keeps a copy of each of those versions. Tag every one of them there, each with the Contract the Project keeps, or keep the address the Contract has.`
    );
  }

  /**
   * The Contract a theme states at one of the tags a git address has already
   * advertised, which is what `readFromTheme()` answers once it has read
   * them. A caller comparing several versions reads the address once and
   * hands the same ref names in for each of them.
   *
   * Throws what `readFromTheme()` throws from the ref names on, because it
   * neither checks the address nor lists its tags again, and fetches only the
   * one tag.
   */
  private async themeContractAt(
    url: string,
    refNames: readonly string[],
    atVersion?: string
  ): Promise<ThemeContract> {
    const version = atVersion ?? newestThemeVersion(refNames);
    if (version === null) {
      throw CoreError.preconditionFailed(
        'The theme has tagged no version. Tag one as "v<version>", such as "v1.0.0", and read it again.',
        undefined,
        'theme_without_version'
      );
    }
    const tag = themeVersionTag(version);
    if (refNames.includes(`refs/tags/${tag}`) === false) {
      throw CoreError.notFound(
        `The theme has no tag "${tag}". Tag that version, or read one it has tagged.`
      );
    }

    const scratchPath = Path.join(this.pathTo.tmp, uuid());
    try {
      const read = await this.gitService.readFileAtRemoteTag({
        url,
        tag,
        filePath: themeContractFileIn(scratchPath),
        scratchPath,
      });
      const contract = parseContract(
        read.content,
        `The ${CONTRACT_FILE_NAME} of the theme at "${tag}"`
      );
      if (contract.version !== version) {
        throw CoreError.badRequest(
          `The ${CONTRACT_FILE_NAME} of the theme at "${tag}" carries version "${contract.version}" rather than "${version}". Export it with the version its tag names.`
        );
      }
      return { contract, version, commit: read.commit };
    } catch (error) {
      throw this.asMissingContract(error, tag);
    } finally {
      await Fs.remove(scratchPath).catch(() => undefined);
    }
  }

  /**
   * The ref names a git address advertises for its tags, read with the
   * person's own git access. Refuses an address Core does not accept before
   * git runs, because both callers write or read from it.
   */
  private async tagRefNames(url: string): Promise<string[]> {
    const unsafe = classifyUnsafeAddress(url);
    if (unsafe) {
      throw unsafe;
    }
    try {
      return await this.gitService.lsRemote(url, {
        tags: true,
        isOwnGitAccess: true,
      });
    } catch (error) {
      throw this.asUnreadableAddress(error);
    }
  }

  /** The ids of the Project's Contract folders */
  private async contractIds(projectId: Uuid): Promise<Uuid[]> {
    const references = await this.listReferences(
      objectTypeSchema.enum.contract,
      projectId
    );
    return references.map(({ id }) => id);
  }

  /** The versions the Project holds a copy of, newest first */
  private async versionsOf(projectId: Uuid, id: Uuid): Promise<string[]> {
    const names = await Fs.readdir(this.pathTo.contract(projectId, id)).catch(
      (error: unknown) => {
        if (isFileNotFound(error)) {
          throw CoreError.notFound(
            `Project "${projectId}" keeps no Contract "${id}"`
          );
        }
        throw error;
      }
    );
    return versionsNewestFirst(
      names
        .filter((name) => name.endsWith('.json') && name !== 'contract.json')
        .map((name) => name.slice(0, -'.json'.length))
    );
  }

  /**
   * Turns a git failure at the address itself into words a person can act
   * on, and leaves every refusal Core already typed as it is, the
   * `Unauthorized` of an address needing access first.
   *
   * It stays `Internal`, because what git failed at is between the two: a
   * repository that is not there, a host that is not answering and a git
   * that would not run all arrive as the same exit code, and git's own
   * words are localized, so they are no basis for telling them apart. They
   * stay on the cause.
   */
  private asUnreadableAddress(error: unknown): unknown {
    if (error instanceof CoreError && error.type !== 'Internal') {
      return error;
    }
    return CoreError.internal(
      'Could not read the theme at that address. Check that it names a git repository this machine can reach, and that you have access to it.',
      error
    );
  }

  /**
   * Turns a theme whose tag holds no `elek.contract.json` into the
   * `NotFound` the caller can act on, and leaves every other failure as it
   * is. git reports the missing blob as a failed `cat-file`, so the shape
   * rather than a type says so.
   */
  private asMissingContract(error: unknown, tag: string): unknown {
    if (
      error instanceof CoreError &&
      error.type === 'Internal' &&
      error.message.includes('cat-file')
    ) {
      return CoreError.notFound(
        `The theme has no ${CONTRACT_FILE_NAME} at "${tag}". Export it with "elek export:contract", commit it and tag that version again.`
      );
    }
    return error;
  }

  /** Every Component of a Project, in folder order */
  /** What a file this Core creates now carries, whatever Core wrote it before */
  private createdNow() {
    return {
      created: datetime(),
      updated: null,
    };
  }

  private async readComponents(projectId: Uuid): Promise<ComponentFile[]> {
    const references = await this.listReferences(
      objectTypeSchema.enum.component,
      projectId
    );
    return Promise.all(
      references.map(({ id }) =>
        this.jsonFileService.read(
          this.pathTo.componentFile(projectId, id),
          componentFileSchema
        )
      )
    );
  }
}

/**
 * Throws `BadRequest` for a Contract that cannot become a Project's own
 * Collections and Components, naming ids only: a duplicate id or slug, a
 * reference to one it does not hold, or Components pointing at each other in
 * a ring, which no order of creates can write.
 */
function assertImportable(contract: Contract): void {
  const duplicates = classifyContractDuplicates(contract);
  if (duplicates !== null) {
    throw duplicates;
  }

  const missing = missingContractReferences(contract);
  if (missing.length > 0) {
    const named = missing.map((reference) => {
      return `${reference.objectType} "${reference.id}", which field definition "${reference.fieldDefinitionId}" of "${reference.referencedBy}" points at`;
    });
    throw CoreError.badRequest(
      `The Contract does not hold ${named.join(', ')}. Add it to the Contract, or point the field definition at one it holds.`
    );
  }

  const { cyclic } = contractComponentsNeeded({
    fieldDefinitions: [
      ...contract.collections.flatMap(({ fieldDefinitions }) => {
        return flattenFieldDefinitions(fieldDefinitions);
      }),
      ...contract.components.flatMap(({ fieldDefinitions }) => {
        return fieldDefinitions;
      }),
    ],
    contract,
  });
  if (cyclic.length > 0) {
    const ids = contract.components
      .filter(({ slug }) => cyclic.includes(slug))
      .map(({ id }) => `"${id}"`);
    throw CoreError.badRequest(
      `The Contract holds Components ${ids.join(', ')}, which point at each other in a ring a Project cannot hold. Point one of them at none of the others.`
    );
  }
}

/** Every item of a list, quoted, as a refusal names them */
function quoted(items: readonly string[]): string {
  return items.map((item) => `"${item}"`).join(', ');
}

/**
 * Whether a refusal of one of a theme's tags is about the Contract that tag
 * holds rather than about the address: `NotFound` for a tag holding no
 * `elek.contract.json`, `BadRequest` for one holding a file that is no
 * Contract or names another version.
 *
 * Every other failure says nothing about that one version, the `VersionSkew`
 * of a Contract a newer Core wrote and git failing at the address itself, so
 * it leaves the comparison rather than joining a list of versions.
 */
function isTagWithoutContract(error: unknown): boolean {
  return (
    error instanceof CoreError &&
    (error.type === 'NotFound' || error.type === 'BadRequest')
  );
}

import * as Path from 'path'
import { Repository } from '../../models/repository'
import { Commit } from '../../models/commit'
import { CommitIdentity } from '../../models/commit-identity'
import {
  AppFileStatus,
  AppFileStatusKind,
  CommittedFileChange,
  GitStatusEntry,
  WorkingDirectoryFileChange,
} from '../../models/status'
import {
  DiffSelection,
  DiffSelectionType,
  DiffType,
  IDiff,
  IRawDiff,
} from '../../models/diff'
import { DiffParser } from '../diff-parser'
import {
  IStatusEntry,
  isStatusEntry,
  parsePorcelainStatus,
} from '../status-parser'
import { git } from './core'
import { createLogParser } from './git-delimiter-parser'
import { parseRawUnfoldedTrailers } from './interpret-trailers'
import { convertDiff } from './diff'
import { IChangesetData, parseRawLogWithNumstat } from './log'
import { enqueueStagingOperation } from './staging'

export type GraphRefBadgeKind = 'local' | 'remote' | 'tag'

export interface IGraphRefBadge {
  readonly kind: GraphRefBadgeKind
  readonly name: string
  readonly shortName: string
  readonly remoteName?: string
  readonly isHead: boolean
  readonly fullRef: string
}

export interface IGraphWorkspaceCommitEntry {
  readonly commit: Commit
  readonly refs: ReadonlyArray<IGraphRefBadge>
  readonly isHead: boolean
}

export interface ILocalBranchRef {
  readonly name: string
  readonly fullRef: string
  readonly sha: string
  readonly upstream: string | null
  readonly isHead: boolean
  readonly ahead: number
  readonly behind: number
}

export interface IRemoteBranchRef {
  readonly name: string
  readonly shortName: string
  readonly remoteName: string
  readonly fullRef: string
  readonly sha: string
}

export interface IRemoteBranchGroup {
  readonly remoteName: string
  readonly branches: ReadonlyArray<IRemoteBranchRef>
}

export interface ITagRef {
  readonly name: string
  readonly fullRef: string
  readonly sha: string
}

export interface IStashRef {
  readonly ref: string
  readonly sha: string
  readonly parentSha: string | null
  readonly message: string
  readonly relativeTime: string
}

export interface ISubmoduleRef {
  readonly path: string
  readonly sha: string
  readonly statusChar: string
}

export interface IGraphWorkspaceRefTreeData {
  readonly headSha: string | null
  readonly headBranch: string | null
  readonly localBranches: ReadonlyArray<ILocalBranchRef>
  readonly remoteGroups: ReadonlyArray<IRemoteBranchGroup>
  readonly tags: ReadonlyArray<ITagRef>
  readonly stashes: ReadonlyArray<IStashRef>
  readonly submodules: ReadonlyArray<ISubmoduleRef>
}

export type WipFileSide = 'staged' | 'unstaged'

export interface IGraphWorkspaceWipFile {
  readonly id: string
  readonly path: string
  readonly oldPath?: string
  readonly side: WipFileSide
  readonly statusKind: AppFileStatusKind
  readonly statusCode: string
  readonly isConflicted: boolean
  readonly fileChange: WorkingDirectoryFileChange
}

export interface IGraphWorkspaceWipStatus {
  readonly unstaged: ReadonlyArray<IGraphWorkspaceWipFile>
  readonly staged: ReadonlyArray<IGraphWorkspaceWipFile>
  readonly conflicted: ReadonlyArray<IGraphWorkspaceWipFile>
  readonly totalUniqueFiles: number
}

const conflictStatusCodes = new Set(['DD', 'AU', 'UD', 'UA', 'DU', 'AA', 'UU'])

function parseDecoratedRefs(rawRefs: string): {
  readonly refs: ReadonlyArray<IGraphRefBadge>
  readonly isHead: boolean
} {
  const trimmed = rawRefs.trim()
  if (trimmed.length === 0) {
    return { refs: [], isHead: false }
  }

  const refs: IGraphRefBadge[] = []
  let isHead = false

  for (const part of trimmed.split(', ')) {
    const token = part.trim()
    if (token.length === 0) {
      continue
    }

    if (token === 'HEAD') {
      isHead = true
      continue
    }

    if (token.startsWith('HEAD -> ')) {
      isHead = true
      const target = token.substring('HEAD -> '.length)
      const shortName = target.startsWith('refs/heads/')
        ? target.substring('refs/heads/'.length)
        : target
      refs.push({
        kind: 'local',
        name: shortName,
        shortName,
        isHead: true,
        fullRef: target,
      })
      continue
    }

    if (token.startsWith('tag: ')) {
      const target = token.substring('tag: '.length)
      const shortName = target.startsWith('refs/tags/')
        ? target.substring('refs/tags/'.length)
        : target
      refs.push({
        kind: 'tag',
        name: shortName,
        shortName,
        isHead: false,
        fullRef: target,
      })
      continue
    }

    if (token.startsWith('refs/heads/')) {
      const shortName = token.substring('refs/heads/'.length)
      refs.push({
        kind: 'local',
        name: shortName,
        shortName,
        isHead: false,
        fullRef: token,
      })
      continue
    }

    if (token.startsWith('refs/remotes/')) {
      const rest = token.substring('refs/remotes/'.length)
      const slash = rest.indexOf('/')
      if (slash === -1) {
        continue
      }
      const remoteName = rest.substring(0, slash)
      const shortName = rest.substring(slash + 1)
      if (shortName === 'HEAD') {
        continue
      }
      refs.push({
        kind: 'remote',
        name: rest,
        shortName,
        remoteName,
        isHead: false,
        fullRef: token,
      })
      continue
    }
  }

  return { refs, isHead }
}

export async function getAllBranchesGraph(
  repository: Repository,
  limit: number = 400,
  skip: number = 0
): Promise<ReadonlyArray<IGraphWorkspaceCommitEntry>> {
  const { formatArgs, parse } = createLogParser({
    sha: '%H',
    shortSha: '%h',
    summary: '%s',
    body: '%b',
    author: '%an <%ae> %ad',
    committer: '%cn <%ce> %cd',
    parents: '%P',
    trailers: '%(trailers:unfold,only)',
    refs: '%D',
  })

  const args = [
    'log',
    '--all',
    '--date-order',
    '--date=raw',
    '--decorate=full',
    `--max-count=${limit}`,
    ...(skip > 0 ? [`--skip=${skip}`] : []),
    ...formatArgs,
    '--no-show-signature',
    '--no-color',
    '--',
  ]

  const result = await git(args, repository.path, 'getAllBranchesGraph', {
    successExitCodes: new Set([0, 128]),
    encoding: 'buffer',
  })

  if (result.exitCode === 128) {
    return []
  }

  const parsed = parse(result.stdout)

  return parsed.map(entry => {
    const rawRefs = entry.refs.toString()
    const { refs, isHead } = parseDecoratedRefs(rawRefs)
    const tags = refs.filter(r => r.kind === 'tag').map(r => r.name)

    const commit = new Commit(
      entry.sha.toString(),
      entry.shortSha.toString(),
      entry.summary.subarray(0, 100 * 1024).toString(),
      entry.body.subarray(0, 100 * 1024).toString(),
      CommitIdentity.parseIdentity(entry.author.toString()),
      CommitIdentity.parseIdentity(entry.committer.toString()),
      entry.parents.length > 0 ? entry.parents.toString().split(' ') : [],
      parseRawUnfoldedTrailers(entry.trailers.toString(), ':'),
      tags
    )

    return { commit, refs, isHead }
  })
}

function parseAheadBehind(track: string): {
  readonly ahead: number
  readonly behind: number
} {
  let ahead = 0
  let behind = 0
  const aheadMatch = /ahead (\d+)/.exec(track)
  if (aheadMatch) {
    ahead = Number(aheadMatch[1])
  }
  const behindMatch = /behind (\d+)/.exec(track)
  if (behindMatch) {
    behind = Number(behindMatch[1])
  }
  return { ahead, behind }
}

export async function getAllRefsSummary(
  repository: Repository
): Promise<IGraphWorkspaceRefTreeData> {
  const [refsResult, stashesResult, submodulesResult, headResult] =
    await Promise.all([
      git(
        [
          'for-each-ref',
          '--sort=-committerdate',
          '--format=%(refname)%00%(objectname)%00%(HEAD)%00%(upstream:short)%00%(upstream:track)%00%(*objectname)',
          'refs/heads',
          'refs/remotes',
          'refs/tags',
        ],
        repository.path,
        'getAllRefsSummary:refs',
        { successExitCodes: new Set([0, 128]) }
      ),
      git(
        ['stash', 'list', '--format=%gd%x00%H%x00%P%x00%gs%x00%cr'],
        repository.path,
        'getAllRefsSummary:stashes',
        { successExitCodes: new Set([0, 128]) }
      ),
      git(
        ['submodule', 'status'],
        repository.path,
        'getAllRefsSummary:submodules',
        { successExitCodes: new Set([0, 1, 128]) }
      ),
      git(
        ['rev-parse', '--verify', '--quiet', 'HEAD'],
        repository.path,
        'getAllRefsSummary:head',
        { successExitCodes: new Set([0, 1, 128]) }
      ),
    ])

  const localBranches: ILocalBranchRef[] = []
  const remoteMap = new Map<string, IRemoteBranchRef[]>()
  const tags: ITagRef[] = []
  let headBranch: string | null = null

  if (refsResult.exitCode === 0) {
    for (const line of refsResult.stdout.split(/\r?\n/)) {
      if (line.length === 0) {
        continue
      }
      const [fullRef, objectName, headMarker, upstream, track, peeledSha] =
        line.split('\0')
      if (!fullRef || !objectName) {
        continue
      }

      if (fullRef.startsWith('refs/heads/')) {
        const name = fullRef.substring('refs/heads/'.length)
        const isHead = headMarker === '*'
        if (isHead) {
          headBranch = name
        }
        const { ahead, behind } = parseAheadBehind(track ?? '')
        localBranches.push({
          name,
          fullRef,
          sha: objectName,
          upstream: upstream && upstream.length > 0 ? upstream : null,
          isHead,
          ahead,
          behind,
        })
      } else if (fullRef.startsWith('refs/remotes/')) {
        const rest = fullRef.substring('refs/remotes/'.length)
        const slash = rest.indexOf('/')
        if (slash === -1) {
          continue
        }
        const remoteName = rest.substring(0, slash)
        const shortName = rest.substring(slash + 1)
        if (shortName === 'HEAD') {
          continue
        }
        let group = remoteMap.get(remoteName)
        if (!group) {
          group = []
          remoteMap.set(remoteName, group)
        }
        group.push({
          name: rest,
          shortName,
          remoteName,
          fullRef,
          sha: objectName,
        })
      } else if (fullRef.startsWith('refs/tags/')) {
        const name = fullRef.substring('refs/tags/'.length)
        tags.push({
          name,
          fullRef,
          sha: peeledSha && peeledSha.length > 0 ? peeledSha : objectName,
        })
      }
    }
  }

  localBranches.sort((a, b) => {
    if (a.isHead !== b.isHead) {
      return a.isHead ? -1 : 1
    }
    return a.name.localeCompare(b.name)
  })

  const remoteGroups: IRemoteBranchGroup[] = Array.from(remoteMap.entries())
    .sort(([a], [b]) => {
      if (a === 'origin') {
        return -1
      }
      if (b === 'origin') {
        return 1
      }
      return a.localeCompare(b)
    })
    .map(([remoteName, branches]) => ({
      remoteName,
      branches: branches.sort((a, b) => a.shortName.localeCompare(b.shortName)),
    }))

  const stashes: IStashRef[] = []
  if (stashesResult.exitCode === 0) {
    for (const line of stashesResult.stdout.split(/\r?\n/)) {
      if (line.trim().length === 0) {
        continue
      }
      const [ref, sha, parents, message, relativeTime] = line.split('\0')
      if (!ref || !sha) {
        continue
      }
      const parentSha = parents ? parents.split(' ')[0] ?? null : null
      stashes.push({
        ref,
        sha,
        parentSha,
        message: message ?? '',
        relativeTime: relativeTime ?? '',
      })
    }
  }

  const submodules: ISubmoduleRef[] = []
  if (submodulesResult.exitCode === 0) {
    for (const line of submodulesResult.stdout.split(/\r?\n/)) {
      const match = /^([ +-U])([0-9a-f]+)\s+(.+?)(?:\s+\(.*\))?$/.exec(line)
      if (match) {
        submodules.push({
          statusChar: match[1],
          sha: match[2],
          path: match[3],
        })
      }
    }
  }

  const headSha =
    headResult.exitCode === 0 && headResult.stdout.trim().length > 0
      ? headResult.stdout.trim()
      : null

  return {
    headSha,
    headBranch,
    localBranches,
    remoteGroups,
    tags,
    stashes,
    submodules,
  }
}

function statusKindForChar(
  code: string,
  oldPath?: string
): { readonly kind: AppFileStatusKind; readonly status: AppFileStatus } {
  switch (code) {
    case GitStatusEntry.Added:
      return {
        kind: AppFileStatusKind.New,
        status: { kind: AppFileStatusKind.New },
      }
    case GitStatusEntry.Deleted:
      return {
        kind: AppFileStatusKind.Deleted,
        status: { kind: AppFileStatusKind.Deleted },
      }
    case GitStatusEntry.Renamed:
      if (oldPath) {
        return {
          kind: AppFileStatusKind.Renamed,
          status: {
            kind: AppFileStatusKind.Renamed,
            oldPath,
            renameIncludesModifications: false,
          },
        }
      }
      return {
        kind: AppFileStatusKind.Modified,
        status: { kind: AppFileStatusKind.Modified },
      }
    case GitStatusEntry.Copied:
      if (oldPath) {
        return {
          kind: AppFileStatusKind.Copied,
          status: {
            kind: AppFileStatusKind.Copied,
            oldPath,
            renameIncludesModifications: false,
          },
        }
      }
      return {
        kind: AppFileStatusKind.New,
        status: { kind: AppFileStatusKind.New },
      }
    case GitStatusEntry.Untracked:
      return {
        kind: AppFileStatusKind.Untracked,
        status: { kind: AppFileStatusKind.Untracked },
      }
    default:
      return {
        kind: AppFileStatusKind.Modified,
        status: { kind: AppFileStatusKind.Modified },
      }
  }
}

function buildWipFile(
  entry: IStatusEntry,
  side: WipFileSide,
  char: string,
  isConflicted: boolean
): IGraphWorkspaceWipFile {
  const { kind, status } = statusKindForChar(
    char,
    side === 'staged' ? entry.oldPath : undefined
  )
  const selection = DiffSelection.fromInitialSelection(
    side === 'staged' ? DiffSelectionType.All : DiffSelectionType.None
  )
  const fileChange = new WorkingDirectoryFileChange(
    entry.path,
    status,
    selection
  )

  return {
    id: `${side}:${entry.path}`,
    path: entry.path,
    oldPath: side === 'staged' ? entry.oldPath : undefined,
    side,
    statusKind: isConflicted ? AppFileStatusKind.Conflicted : kind,
    statusCode: entry.statusCode,
    isConflicted,
    fileChange,
  }
}

export async function getGraphWorkspaceWipStatus(
  repository: Repository
): Promise<IGraphWorkspaceWipStatus> {
  const result = await git(
    ['status', '--untracked-files=all', '--porcelain=2', '-z'],
    repository.path,
    'getGraphWorkspaceWipStatus',
    {
      encoding: 'buffer',
      successExitCodes: new Set([0, 128]),
    }
  )

  if (result.exitCode !== 0) {
    return {
      unstaged: [],
      staged: [],
      conflicted: [],
      totalUniqueFiles: 0,
    }
  }

  const items = parsePorcelainStatus(result.stdout)
  const unstaged: IGraphWorkspaceWipFile[] = []
  const staged: IGraphWorkspaceWipFile[] = []
  const conflicted: IGraphWorkspaceWipFile[] = []
  const uniquePaths = new Set<string>()

  for (const item of items) {
    if (!isStatusEntry(item)) {
      continue
    }

    uniquePaths.add(item.path)

    if (conflictStatusCodes.has(item.statusCode)) {
      conflicted.push(buildWipFile(item, 'unstaged', 'M', true))
      continue
    }

    if (item.statusCode === '??') {
      unstaged.push(buildWipFile(item, 'unstaged', '?', false))
      continue
    }

    const indexChar = item.statusCode[0] ?? '.'
    const workTreeChar = item.statusCode[1] ?? '.'

    if (indexChar !== '.' && indexChar !== '?') {
      staged.push(buildWipFile(item, 'staged', indexChar, false))
    }

    if (workTreeChar !== '.') {
      unstaged.push(buildWipFile(item, 'unstaged', workTreeChar, false))
    }
  }

  return {
    unstaged,
    staged,
    conflicted,
    totalUniqueFiles: uniquePaths.size,
  }
}

function ensureRelativePath(path: string): string {
  return Path.isAbsolute(path) ? `:(top,literal)${path}` : `:(literal)${path}`
}

function parseRawDiffBuffer(stdout: Buffer): IRawDiff {
  const text = stdout.toString('utf-8')
  const pieces = text.split('\0')
  const body = pieces.at(-1) ?? ''
  return new DiffParser().parse(body)
}

export async function getGraphWorkspaceWipFileDiff(
  repository: Repository,
  wipFile: IGraphWorkspaceWipFile,
  hideWhitespace: boolean
): Promise<IDiff> {
  const wsFlags = hideWhitespace ? ['-w'] : []

  if (
    wipFile.side === 'unstaged' &&
    wipFile.statusKind === AppFileStatusKind.Untracked
  ) {
    const fullPath = Path.join(repository.path, wipFile.path)
    const { stdout } = await git(
      [
        'diff',
        ...wsFlags,
        '--no-ext-diff',
        '--no-index',
        '--patch-with-raw',
        '-z',
        '--no-color',
        '--',
        '/dev/null',
        fullPath,
      ],
      repository.path,
      'getGraphWorkspaceWipFileDiff:untracked',
      {
        encoding: 'buffer',
        successExitCodes: new Set([0, 1]),
      }
    )

    const raw = parseRawDiffBuffer(stdout)
    return convertDiff(repository, wipFile.fileChange, raw, 'HEAD', 'HEAD')
  }

  const args = [
    'diff',
    ...(wipFile.side === 'staged' ? ['--cached'] : []),
    ...wsFlags,
    '--no-ext-diff',
    '--patch-with-raw',
    '-z',
    '--no-color',
    '--',
    ensureRelativePath(wipFile.path),
  ]

  if (wipFile.oldPath) {
    args.push(ensureRelativePath(wipFile.oldPath))
  }

  const { stdout } = await git(
    args,
    repository.path,
    `getGraphWorkspaceWipFileDiff:${wipFile.side}`,
    {
      encoding: 'buffer',
      successExitCodes: new Set([0, 1]),
    }
  )

  if (stdout.length === 0) {
    return {
      kind: DiffType.Text,
      text: '',
      hunks: [],
      maxLineNumber: 0,
      hasHiddenBidiChars: false,
    }
  }

  const raw = parseRawDiffBuffer(stdout)
  return convertDiff(repository, wipFile.fileChange, raw, 'HEAD', 'HEAD')
}

export async function stageWipFile(
  repository: Repository,
  wipFile: IGraphWorkspaceWipFile
): Promise<void> {
  await enqueueStagingOperation(repository.path, async () => {
    await git(
      ['--literal-pathspecs', 'add', '-A', '--', wipFile.path],
      repository.path,
      'graphWorkspace:stageFile'
    )
  })
}

export async function stageAllWipFiles(repository: Repository): Promise<void> {
  await enqueueStagingOperation(repository.path, async () => {
    await git(['add', '-A'], repository.path, 'graphWorkspace:stageAll')
  })
}

async function repoHasHead(repository: Repository): Promise<boolean> {
  const result = await git(
    ['rev-parse', '--verify', '--quiet', 'HEAD'],
    repository.path,
    'graphWorkspace:hasHead',
    { successExitCodes: new Set([0, 1]) }
  )
  return result.exitCode === 0
}

export async function unstageWipFile(
  repository: Repository,
  wipFile: IGraphWorkspaceWipFile
): Promise<void> {
  await enqueueStagingOperation(repository.path, async () => {
    const paths = wipFile.oldPath ? [wipFile.path, wipFile.oldPath] : [wipFile.path]
    if (await repoHasHead(repository)) {
      await git(
        ['--literal-pathspecs', 'reset', 'HEAD', '--', ...paths],
        repository.path,
        'graphWorkspace:unstageFile'
      )
    } else {
      await git(
        ['--literal-pathspecs', 'rm', '--cached', '--ignore-unmatch', '-f', '--', ...paths],
        repository.path,
        'graphWorkspace:unstageFileUnborn'
      )
    }
  })
}

export async function unstageAllWipFiles(
  repository: Repository
): Promise<void> {
  await enqueueStagingOperation(repository.path, async () => {
    if (await repoHasHead(repository)) {
      await git(['reset', 'HEAD'], repository.path, 'graphWorkspace:unstageAll')
    } else {
      await git(
        ['rm', '--cached', '-r', '-f', '--ignore-unmatch', '.'],
        repository.path,
        'graphWorkspace:unstageAllUnborn'
      )
    }
  })
}

export async function discardWipUnstagedFile(
  repository: Repository,
  wipFile: IGraphWorkspaceWipFile
): Promise<void> {
  await enqueueStagingOperation(repository.path, async () => {
    if (wipFile.statusKind === AppFileStatusKind.Untracked) {
      await git(
        ['--literal-pathspecs', 'clean', '-fd', '--', wipFile.path],
        repository.path,
        'graphWorkspace:discardUntracked'
      )
    } else {
      await git(
        ['--literal-pathspecs', 'checkout', '--', wipFile.path],
        repository.path,
        'graphWorkspace:discardUnstaged'
      )
    }
  })
}

export async function getStashFilesSummary(
  repository: Repository,
  stashSha: string
): Promise<IChangesetData> {
  const { stdout } = await git(
    [
      'stash',
      'show',
      '--include-untracked',
      '--raw',
      '--numstat',
      '-z',
      stashSha,
    ],
    repository.path,
    'graphWorkspace:getStashFiles',
    { successExitCodes: new Set([0, 1]) }
  )

  if (stdout.trim().length === 0) {
    return { files: [], linesAdded: 0, linesDeleted: 0 }
  }

  return parseRawLogWithNumstat(stdout, stashSha, `${stashSha}^1`)
}

export async function getStashFileDiff(
  repository: Repository,
  stashSha: string,
  file: CommittedFileChange,
  hideWhitespace: boolean
): Promise<IDiff> {
  const { stdout } = await git(
    [
      'diff',
      ...(hideWhitespace ? ['-w'] : []),
      '--no-ext-diff',
      '--patch-with-raw',
      '-z',
      '--no-color',
      `${stashSha}^1`,
      stashSha,
      '--',
      ensureRelativePath(file.path),
    ],
    repository.path,
    'graphWorkspace:getStashFileDiff',
    {
      encoding: 'buffer',
      successExitCodes: new Set([0, 1]),
    }
  )

  if (stdout.length === 0) {
    return {
      kind: DiffType.Text,
      text: '',
      hunks: [],
      maxLineNumber: 0,
      hasHiddenBidiChars: false,
    }
  }

  const raw = parseRawDiffBuffer(stdout)
  return convertDiff(repository, file, raw, stashSha, `${stashSha}^1`)
}

export async function createBranchAtSha(
  repository: Repository,
  branchName: string,
  startPoint: string,
  checkout: boolean = true
): Promise<void> {
  if (checkout) {
    await git(
      ['checkout', '-b', branchName, startPoint],
      repository.path,
      'graphWorkspace:createAndCheckoutBranch'
    )
  } else {
    await git(
      ['branch', branchName, startPoint],
      repository.path,
      'graphWorkspace:createBranch'
    )
  }
}

export async function checkoutRefByName(
  repository: Repository,
  refName: string
): Promise<void> {
  await git(['checkout', refName], repository.path, 'graphWorkspace:checkoutRef')
}

export async function mergeRefIntoCurrent(
  repository: Repository,
  refName: string
): Promise<void> {
  await git(['merge', refName], repository.path, 'graphWorkspace:mergeRef')
}

export async function rebaseCurrentOntoRef(
  repository: Repository,
  refName: string
): Promise<void> {
  await git(['rebase', refName], repository.path, 'graphWorkspace:rebaseOntoRef')
}

export async function applyOrPopStash(
  repository: Repository,
  stashRef: string,
  mode: 'apply' | 'pop' | 'drop'
): Promise<void> {
  await git(
    ['stash', mode, stashRef],
    repository.path,
    `graphWorkspace:stash:${mode}`
  )
}

export async function createStashFromWip(
  repository: Repository,
  message?: string
): Promise<void> {
  const args = ['stash', 'push', '--include-untracked']
  if (message && message.trim().length > 0) {
    args.push('-m', message.trim())
  }
  await git(args, repository.path, 'graphWorkspace:stashPush')
}

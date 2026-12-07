import { isAbsolute } from 'path'
import { Repository } from '../../models/repository'
import {
  AppFileStatus,
  AppFileStatusKind,
  WorkingDirectoryFileChange,
} from '../../models/status'
import {
  DiffLineType,
  DiffSelection,
  DiffSelectionType,
  ILargeTextDiff,
  ITextDiff,
} from '../../models/diff'
import { DiffParser } from '../diff-parser'
import { git } from './core'
import { stageFiles } from './update-index'
import { applyPatchToIndex } from './apply'
import { GitResetMode, resetPaths } from './reset'

const conflictStatusCodes = new Set(['DD', 'AU', 'UD', 'UA', 'DU', 'AA', 'UU'])

const ensureRelativePath = (path: string) =>
  isAbsolute(path) ? `:(top,literal)${path}` : `:(literal)${path}`

interface IRepoStagingQueue {
  tail: Promise<unknown>
  pendingCount: number
}

const repoQueues = new Map<string, IRepoStagingQueue>()

export function enqueueStagingOperation<T>(
  repositoryPath: string,
  operation: () => Promise<T>
): Promise<T> {
  const existing = repoQueues.get(repositoryPath)
  const queue: IRepoStagingQueue = existing ?? {
    tail: Promise.resolve(),
    pendingCount: 0,
  }
  if (!existing) {
    repoQueues.set(repositoryPath, queue)
  }

  queue.pendingCount += 1

  const next = queue.tail.then(operation, operation).finally(() => {
    queue.pendingCount -= 1
    if (queue.pendingCount === 0 && repoQueues.get(repositoryPath) === queue) {
      repoQueues.delete(repositoryPath)
    }
  })

  queue.tail = next.then(
    () => undefined,
    () => undefined
  )

  return next
}

export function hasQueuedStagingOperationsAfterCurrent(
  repositoryPath: string
): boolean {
  const queue = repoQueues.get(repositoryPath)
  return queue !== undefined && queue.pendingCount > 1
}

export async function waitForPendingStagingOperations(
  repositoryPath: string
): Promise<void> {
  while (true) {
    const queue = repoQueues.get(repositoryPath)
    if (!queue) {
      return
    }
    await queue.tail
  }
}

export function getSelectionFromGitStatusCode(
  statusCode: string,
  appStatus: AppFileStatus
): DiffSelection {
  if (
    appStatus.kind === AppFileStatusKind.Modified &&
    appStatus.submoduleStatus !== undefined &&
    !appStatus.submoduleStatus.commitChanged
  ) {
    return DiffSelection.fromInitialSelection(DiffSelectionType.None)
  }

  if (statusCode === '??' || conflictStatusCodes.has(statusCode)) {
    return DiffSelection.fromInitialSelection(DiffSelectionType.None)
  }

  const indexCode = statusCode[0]
  const workTreeCode = statusCode[1]

  if (indexCode === '.' || indexCode === '?' || indexCode === undefined) {
    return DiffSelection.fromInitialSelection(DiffSelectionType.None)
  }

  if (workTreeCode === '.' || workTreeCode === undefined) {
    return DiffSelection.fromInitialSelection(DiffSelectionType.All)
  }

  return DiffSelection.fromInitialSelection(
    DiffSelectionType.None
  ).withLineSelection(-1, true)
}

function isStageableFile(file: WorkingDirectoryFileChange): boolean {
  if (file.status.kind === AppFileStatusKind.Conflicted) {
    return false
  }

  if (
    file.status.kind === AppFileStatusKind.Modified &&
    file.status.submoduleStatus !== undefined &&
    !file.status.submoduleStatus.commitChanged
  ) {
    return false
  }

  return true
}

export async function stageWorkingDirectoryFiles(
  repository: Repository,
  files: ReadonlyArray<WorkingDirectoryFileChange>
): Promise<void> {
  const stageable = files
    .filter(isStageableFile)
    .map(f => f.withIncludeAll(true))
  if (stageable.length === 0) {
    return
  }

  await stageFiles(repository, stageable)
}

async function hasHeadCommit(repository: Repository): Promise<boolean> {
  const result = await git(
    ['rev-parse', '--verify', '--quiet', 'HEAD'],
    repository.path,
    'hasHeadCommit',
    { successExitCodes: new Set([0, 1]) }
  )
  return result.exitCode === 0
}

export async function unstageWorkingDirectoryFiles(
  repository: Repository,
  files: ReadonlyArray<WorkingDirectoryFileChange>
): Promise<void> {
  const paths = new Set<string>()
  for (const file of files) {
    if (file.status.kind === AppFileStatusKind.Conflicted) {
      continue
    }
    paths.add(file.path)
    if (file.status.kind === AppFileStatusKind.Renamed) {
      paths.add(file.status.oldPath)
    }
  }

  const pathList = Array.from(paths)
  if (pathList.length === 0) {
    return
  }

  if (await hasHeadCommit(repository)) {
    await resetPaths(repository, GitResetMode.Mixed, 'HEAD', pathList)
  } else {
    await git(
      [
        '--literal-pathspecs',
        'rm',
        '--cached',
        '--ignore-unmatch',
        '-f',
        '--',
        ...pathList,
      ],
      repository.path,
      'unstageWorkingDirectoryFiles'
    )
  }
}

export async function stagePartialFileSelection(
  repository: Repository,
  file: WorkingDirectoryFileChange,
  selection: DiffSelection
): Promise<void> {
  const selectionType = selection.getSelectionType()
  if (selectionType === DiffSelectionType.All) {
    await stageWorkingDirectoryFiles(repository, [file])
    return
  }

  if (selectionType === DiffSelectionType.None) {
    await unstageWorkingDirectoryFiles(repository, [file])
    return
  }

  await unstageWorkingDirectoryFiles(repository, [file])
  await applyPatchToIndex(repository, file.withSelection(selection))
}

async function parseSingleFileRawDiff(
  repository: Repository,
  args: ReadonlyArray<string>,
  name: string
) {
  const { stdout } = await git([...args], repository.path, name, {
    encoding: 'buffer',
    successExitCodes: new Set([0, 1]),
  })
  const text = stdout.toString('utf-8')
  const pieces = text.split('\0')
  const body = pieces.at(-1) ?? ''
  if (body.length === 0) {
    return null
  }
  return new DiffParser().parse(body)
}

export async function computeStagedDiffSelection(
  repository: Repository,
  file: WorkingDirectoryFileChange,
  diff: ITextDiff | ILargeTextDiff,
  selectableLines: Set<number>,
  hideWhitespace: boolean
): Promise<DiffSelection> {
  if (selectableLines.size === 0) {
    return file.selection
  }

  if (file.status.kind === AppFileStatusKind.Renamed) {
    return file.selection
  }

  const commonFlags = [
    'diff',
    ...(hideWhitespace ? ['-w'] : []),
    '--no-ext-diff',
    '--patch-with-raw',
    '-z',
    '--no-color',
  ]
  const pathArg = ensureRelativePath(file.path)

  const [cachedDiff, unstagedDiff] = await Promise.all([
    parseSingleFileRawDiff(
      repository,
      [...commonFlags, '--cached', '--', pathArg],
      'computeStagedDiffSelection:cached'
    ),
    parseSingleFileRawDiff(
      repository,
      [...commonFlags, '--', pathArg],
      'computeStagedDiffSelection:unstaged'
    ),
  ])

  const cachedDeletedOldLines = new Set<number>()
  if (cachedDiff !== null) {
    for (const hunk of cachedDiff.hunks) {
      for (const line of hunk.lines) {
        if (line.type === DiffLineType.Delete && line.oldLineNumber !== null) {
          cachedDeletedOldLines.add(line.oldLineNumber)
        }
      }
    }
  }

  const unstagedAddedNewLines = new Set<number>()
  if (unstagedDiff !== null) {
    for (const hunk of unstagedDiff.hunks) {
      for (const line of hunk.lines) {
        if (line.type === DiffLineType.Add && line.newLineNumber !== null) {
          unstagedAddedNewLines.add(line.newLineNumber)
        }
      }
    }
  }

  let selection = DiffSelection.fromInitialSelection(
    DiffSelectionType.None
  ).withSelectableLines(selectableLines)

  for (const hunk of diff.hunks) {
    for (let i = 0; i < hunk.lines.length; i++) {
      const line = hunk.lines[i]
      if (!line.isIncludeableLine()) {
        continue
      }

      const lineIndex = hunk.unifiedDiffStart + i
      let isStaged = false
      if (line.type === DiffLineType.Delete) {
        isStaged =
          line.oldLineNumber !== null &&
          cachedDeletedOldLines.has(line.oldLineNumber)
      } else if (line.type === DiffLineType.Add) {
        isStaged =
          line.newLineNumber !== null &&
          !unstagedAddedNewLines.has(line.newLineNumber)
      }

      if (isStaged) {
        selection = selection.withLineSelection(lineIndex, true)
      }
    }
  }

  return selection
}

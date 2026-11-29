import { git } from './core'

export type StaleBranchReason = 'gone' | 'merged'

export interface IStaleBranch {
  readonly name: string
  readonly upstream: string
  readonly lastCommitRelative: string
  readonly reason: StaleBranchReason
}

const PROTECTED_BRANCHES = new Set([
  'main',
  'master',
  'develop',
  'development',
])

export async function getStaleBranches(
  repositoryPath: string
): Promise<ReadonlyArray<IStaleBranch>> {
  const [refsResult, mergedResult] = await Promise.all([
    git(
      [
        'for-each-ref',
        '--format=%(refname:short)%00%(upstream:short)%00%(upstream:track)%00%(committerdate:relative)%00%(HEAD)',
        'refs/heads',
      ],
      repositoryPath,
      'listLocalBranchesForCleanup'
    ),
    git(
      ['branch', '--merged', 'HEAD', '--format=%(refname:short)'],
      repositoryPath,
      'listMergedBranchesForCleanup',
      { successExitCodes: new Set([0, 128]) }
    ),
  ])

  const mergedSet = new Set(
    mergedResult.exitCode === 0
      ? mergedResult.stdout
          .split(/\r?\n/)
          .map(s => s.trim())
          .filter(Boolean)
      : []
  )

  const stale: IStaleBranch[] = []
  const lines = refsResult.stdout.split(/\r?\n/).filter(l => l.length > 0)

  for (const line of lines) {
    const [name, upstream, track, lastCommitRelative, headMarker] =
      line.split('\0')
    if (!name || headMarker === '*' || PROTECTED_BRANCHES.has(name)) {
      continue
    }

    const isGone = track?.includes('gone') ?? false
    const isMerged = mergedSet.has(name)

    if (isGone) {
      stale.push({
        name,
        upstream: upstream ?? '',
        lastCommitRelative: lastCommitRelative ?? '',
        reason: 'gone',
      })
    } else if (isMerged) {
      stale.push({
        name,
        upstream: upstream ?? '',
        lastCommitRelative: lastCommitRelative ?? '',
        reason: 'merged',
      })
    }
  }

  stale.sort((a, b) => {
    if (a.reason !== b.reason) {
      return a.reason === 'gone' ? -1 : 1
    }
    return a.name.localeCompare(b.name)
  })

  return stale
}

export async function deleteLocalBranches(
  repositoryPath: string,
  branchNames: ReadonlyArray<string>
): Promise<void> {
  if (branchNames.length === 0) {
    return
  }
  await git(
    ['branch', '-D', '--', ...branchNames],
    repositoryPath,
    'deleteStaleBranches'
  )
}

import { git } from './core'

export interface ICherryPickFileStat {
  readonly path: string
  readonly added: number | null
  readonly deleted: number | null
  readonly isBinary: boolean
}

export interface ICherryPickCommitPreview {
  readonly sha: string
  readonly shortSha: string
  readonly summary: string
  readonly body: string
  readonly authorName: string
  readonly authorEmail: string
  readonly authorDateRelative: string
  readonly authorDateIso: string
  readonly parentCount: number
  readonly isMergeCommit: boolean
  readonly alreadyInHead: boolean
  readonly files: ReadonlyArray<ICherryPickFileStat>
  readonly totalAdded: number
  readonly totalDeleted: number
  readonly diffLines: ReadonlyArray<string>
  readonly diffTruncated: boolean
}

const MAX_DIFF_LINES = 500

export async function getCherryPickCommitPreview(
  repoPath: string,
  revInput: string
): Promise<ICherryPickCommitPreview> {
  const rev = revInput.trim()
  if (!rev || rev.startsWith('-')) {
    throw new Error('Enter a valid commit SHA or ref.')
  }

  const verify = await git(
    ['rev-parse', '--verify', '--quiet', `${rev}^{commit}`],
    repoPath,
    'cherryPickPreviewVerify',
    { successExitCodes: new Set([0, 1, 128]) }
  )

  const resolvedSha = verify.stdout.trim()
  if (verify.exitCode !== 0 || !resolvedSha) {
    throw new Error(
      `Commit "${rev}" not found in this repository. Fetch first if it lives on a remote branch.`
    )
  }

  const [metaResult, ancestorResult, numstatResult, diffResult] =
    await Promise.all([
      git(
        [
          'show',
          '-s',
          '--format=%H%x00%h%x00%s%x00%b%x00%an%x00%ae%x00%ar%x00%ci%x00%P',
          resolvedSha,
        ],
        repoPath,
        'cherryPickPreviewMeta'
      ),
      git(
        ['merge-base', '--is-ancestor', resolvedSha, 'HEAD'],
        repoPath,
        'cherryPickPreviewAncestor',
        { successExitCodes: new Set([0, 1, 128]) }
      ),
      git(
        ['show', '--numstat', '--format=', '-m', '--first-parent', resolvedSha],
        repoPath,
        'cherryPickPreviewNumstat'
      ),
      git(
        ['show', '--format=', '--patch', '-m', '--first-parent', resolvedSha],
        repoPath,
        'cherryPickPreviewDiff'
      ),
    ])

  const parts = metaResult.stdout.split('\0')
  const sha = (parts[0] ?? resolvedSha).trim()
  const shortSha = (parts[1] ?? sha.slice(0, 7)).trim()
  const summary = (parts[2] ?? '').trim()
  const body = (parts[3] ?? '').trim()
  const authorName = (parts[4] ?? '').trim()
  const authorEmail = (parts[5] ?? '').trim()
  const authorDateRelative = (parts[6] ?? '').trim()
  const authorDateIso = (parts[7] ?? '').trim()
  const parentsRaw = (parts[8] ?? '').trim()
  const parentCount = parentsRaw ? parentsRaw.split(/\s+/).length : 0

  const files: ICherryPickFileStat[] = []
  let totalAdded = 0
  let totalDeleted = 0

  for (const line of numstatResult.stdout.split('\n')) {
    if (!line.trim()) {
      continue
    }
    const cols = line.split('\t')
    if (cols.length < 3) {
      continue
    }
    const [addedRaw, deletedRaw, ...pathParts] = cols
    const filePath = pathParts.join('\t')
    const isBinary = addedRaw === '-' && deletedRaw === '-'
    const added = isBinary ? null : parseInt(addedRaw, 10) || 0
    const deleted = isBinary ? null : parseInt(deletedRaw, 10) || 0
    if (added !== null) {
      totalAdded += added
    }
    if (deleted !== null) {
      totalDeleted += deleted
    }
    files.push({ path: filePath, added, deleted, isBinary })
  }

  const rawDiffLines = diffResult.stdout
    ? diffResult.stdout.replace(/\n$/, '').split('\n')
    : []
  const diffTruncated = rawDiffLines.length > MAX_DIFF_LINES
  const diffLines = diffTruncated
    ? rawDiffLines.slice(0, MAX_DIFF_LINES)
    : rawDiffLines

  return {
    sha,
    shortSha,
    summary,
    body,
    authorName,
    authorEmail,
    authorDateRelative,
    authorDateIso,
    parentCount,
    isMergeCommit: parentCount > 1,
    alreadyInHead: ancestorResult.exitCode === 0,
    files,
    totalAdded,
    totalDeleted,
    diffLines,
    diffTruncated,
  }
}

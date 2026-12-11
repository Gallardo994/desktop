import { Branch, BranchType } from '../../models/branch'
import { Repository } from '../../models/repository'
import { PullRequest } from '../../models/pull-request'
import { git } from './core'
import { getConfigValue, removeConfigValue, setConfigValue } from './config'

export interface IBaseBranchStatus {
  readonly baseBranchName: string
  readonly baseRefName: string
  readonly baseSha: string
  readonly headSha: string
  readonly behind: number
  readonly ahead: number
  readonly conflictCount: number
  readonly conflictedFiles: ReadonlyArray<string>
  readonly isRecorded: boolean
}

export interface IBaseBranchStatusResult {
  readonly status: IBaseBranchStatus | null
  readonly isNone: boolean
}

export const NO_BASE_BRANCH_VALUE = ':none'

interface IResolvedBaseRef {
  readonly baseBranchName: string
  readonly baseRefName: string
  readonly baseSha: string
  readonly isRecorded: boolean
}

interface IMergeConflictCheck {
  readonly conflictedFiles: ReadonlyArray<string>
}

const MAX_CACHE_SIZE = 200
const mergeConflictCache = new Map<string, IMergeConflictCheck>()
const shaPattern = /^[0-9a-f]{40}$/i

function configKeyForBranch(branchName: string): string {
  return `branch.${branchName}.desktopBaseBranch`
}

export async function getRecordedBaseBranch(
  repository: Repository,
  branchName: string
): Promise<string | null> {
  try {
    const value = await getConfigValue(
      repository,
      configKeyForBranch(branchName),
      true
    )
    const trimmed = value?.trim()
    return trimmed && trimmed.length > 0 ? trimmed : null
  } catch {
    return null
  }
}

export async function setRecordedBaseBranch(
  repository: Repository,
  branchName: string,
  baseBranchName: string
): Promise<void> {
  const normalized = normalizeBaseBranchName(baseBranchName)
  if (
    !normalized ||
    normalized === branchName ||
    normalized === NO_BASE_BRANCH_VALUE
  ) {
    return
  }
  await setConfigValue(repository, configKeyForBranch(branchName), normalized)
}

export async function setNoRecordedBaseBranch(
  repository: Repository,
  branchName: string
): Promise<void> {
  await setConfigValue(
    repository,
    configKeyForBranch(branchName),
    NO_BASE_BRANCH_VALUE
  )
}

export async function clearRecordedBaseBranch(
  repository: Repository,
  branchName: string
): Promise<void> {
  try {
    await removeConfigValue(repository, configKeyForBranch(branchName))
  } catch {
    return
  }
}

function normalizeBaseBranchName(refName: string): string {
  let name = refName.trim()
  if (name.startsWith('refs/heads/')) {
    name = name.slice('refs/heads/'.length)
  } else if (name.startsWith('refs/remotes/origin/')) {
    name = name.slice('refs/remotes/origin/'.length)
  } else if (name.startsWith('refs/remotes/')) {
    name = name.slice('refs/remotes/'.length)
  } else if (name.startsWith('origin/')) {
    name = name.slice('origin/'.length)
  }
  return name
}

async function revParseSha(
  repository: Repository,
  ref: string
): Promise<string | null> {
  const result = await git(
    ['rev-parse', '--verify', '--quiet', ref],
    repository.path,
    'baseBranchStatus:revParse',
    { successExitCodes: new Set([0, 1, 128]) }
  )
  if (result.exitCode !== 0) {
    return null
  }
  const sha = result.stdout.trim()
  return sha.length > 0 ? sha : null
}

async function resolveBaseRefAgainstOrigin(
  repository: Repository,
  baseBranchName: string,
  isRecorded: boolean
): Promise<IResolvedBaseRef | null> {
  const normalized = normalizeBaseBranchName(baseBranchName)
  if (!normalized) {
    return null
  }

  const originSha = await revParseSha(
    repository,
    `refs/remotes/origin/${normalized}`
  )
  if (originSha !== null) {
    return {
      baseBranchName: normalized,
      baseRefName: `origin/${normalized}`,
      baseSha: originSha,
      isRecorded,
    }
  }

  if (baseBranchName.includes('/')) {
    const remoteSha = await revParseSha(
      repository,
      `refs/remotes/${baseBranchName}`
    )
    if (remoteSha !== null) {
      return {
        baseBranchName,
        baseRefName: baseBranchName,
        baseSha: remoteSha,
        isRecorded,
      }
    }
  }

  const localSha = await revParseSha(repository, `refs/heads/${normalized}`)
  if (localSha !== null) {
    return {
      baseBranchName: normalized,
      baseRefName: normalized,
      baseSha: localSha,
      isRecorded,
    }
  }

  return null
}

async function getReflogBaseBranchName(
  repository: Repository,
  branchName: string
): Promise<string | null> {
  const result = await git(
    ['reflog', 'show', '--format=%gs', `refs/heads/${branchName}`],
    repository.path,
    'baseBranchStatus:reflog',
    { successExitCodes: new Set([0, 128]) }
  )
  if (result.exitCode !== 0) {
    return null
  }

  const lines = result.stdout
    .split('\n')
    .map(l => l.trim())
    .filter(l => l.length > 0)
  const oldest = lines.at(-1)
  if (!oldest) {
    return null
  }

  const match = oldest.match(/^branch: Created from (.+)$/)
  if (!match) {
    return null
  }

  const createdFrom = match[1].trim()
  if (
    createdFrom === 'HEAD' ||
    shaPattern.test(createdFrom) ||
    createdFrom.includes('~') ||
    createdFrom.includes('^')
  ) {
    return null
  }

  const normalized = normalizeBaseBranchName(createdFrom)
  if (!normalized || normalized === branchName) {
    return null
  }

  return normalized
}

async function getAheadBehindBetweenShas(
  repository: Repository,
  baseSha: string,
  headSha: string
): Promise<{ readonly behind: number; readonly ahead: number } | null> {
  if (baseSha === headSha) {
    return { behind: 0, ahead: 0 }
  }

  const result = await git(
    ['rev-list', '--left-right', '--count', `${baseSha}...${headSha}`],
    repository.path,
    'baseBranchStatus:revListCount',
    { successExitCodes: new Set([0, 128]) }
  )
  if (result.exitCode !== 0) {
    return null
  }

  const parts = result.stdout.trim().split(/\s+/)
  if (parts.length < 2) {
    return null
  }

  const behind = parseInt(parts[0], 10)
  const ahead = parseInt(parts[1], 10)
  if (isNaN(behind) || isNaN(ahead)) {
    return null
  }

  return { behind, ahead }
}

async function inferBaseRefFromGraph(
  repository: Repository,
  currentBranch: Branch,
  defaultBranch: Branch | null
): Promise<IResolvedBaseRef | null> {
  const result = await git(
    [
      'for-each-ref',
      '--sort=-committerdate',
      '--count=30',
      '--format=%(refname)\t%(objectname)',
      'refs/remotes/origin',
      'refs/heads',
    ],
    repository.path,
    'baseBranchStatus:forEachRef',
    { successExitCodes: new Set([0, 128]) }
  )
  if (result.exitCode !== 0) {
    return null
  }

  const currentShort = currentBranch.name
  const currentUpstream = currentBranch.upstreamWithoutRemote
  const defaultShort = defaultBranch?.nameWithoutRemote ?? null

  const candidateByShortName = new Map<
    string,
    { readonly refName: string; readonly sha: string; readonly isOrigin: boolean }
  >()

  for (const rawLine of result.stdout.split('\n')) {
    const line = rawLine.trim()
    if (!line) {
      continue
    }
    const [fullRef, sha] = line.split('\t')
    if (!fullRef || !sha) {
      continue
    }

    let shortName: string
    let displayRef: string
    let isOrigin = false

    if (fullRef.startsWith('refs/remotes/origin/')) {
      shortName = fullRef.slice('refs/remotes/origin/'.length)
      if (shortName === 'HEAD') {
        continue
      }
      displayRef = `origin/${shortName}`
      isOrigin = true
    } else if (fullRef.startsWith('refs/heads/')) {
      shortName = fullRef.slice('refs/heads/'.length)
      displayRef = shortName
    } else {
      continue
    }

    if (
      shortName === currentShort ||
      (currentUpstream !== null && shortName === currentUpstream)
    ) {
      continue
    }

    const existing = candidateByShortName.get(shortName)
    if (!existing || (isOrigin && !existing.isOrigin)) {
      candidateByShortName.set(shortName, {
        refName: displayRef,
        sha,
        isOrigin,
      })
    }
  }

  const headSha = currentBranch.tip.sha
  const defaultEntry =
    defaultShort !== null ? candidateByShortName.get(defaultShort) : undefined
  const defaultCounts =
    defaultEntry !== undefined
      ? await getAheadBehindBetweenShas(repository, defaultEntry.sha, headSha)
      : null

  const otherEntries = Array.from(candidateByShortName.entries())
    .filter(([name]) => name !== defaultShort)
    .slice(0, 12)

  let bestIntermediate: {
    readonly shortName: string
    readonly refName: string
    readonly sha: string
    readonly ahead: number
    readonly behind: number
  } | null = null

  const checked = await Promise.all(
    otherEntries.map(async ([shortName, entry]) => {
      const counts = await getAheadBehindBetweenShas(
        repository,
        entry.sha,
        headSha
      )
      return counts ? { shortName, entry, counts } : null
    })
  )

  const maxAllowedAhead =
    defaultCounts !== null ? defaultCounts.ahead : Number.POSITIVE_INFINITY

  for (const item of checked) {
    if (item === null) {
      continue
    }
    const { shortName, entry, counts } = item
    if (counts.ahead <= 0 || counts.ahead >= maxAllowedAhead) {
      continue
    }
    if (
      bestIntermediate === null ||
      counts.ahead < bestIntermediate.ahead ||
      (counts.ahead === bestIntermediate.ahead &&
        counts.behind < bestIntermediate.behind)
    ) {
      bestIntermediate = {
        shortName,
        refName: entry.refName,
        sha: entry.sha,
        ahead: counts.ahead,
        behind: counts.behind,
      }
    }
  }

  if (bestIntermediate !== null) {
    return {
      baseBranchName: bestIntermediate.shortName,
      baseRefName: bestIntermediate.refName,
      baseSha: bestIntermediate.sha,
      isRecorded: false,
    }
  }

  if (defaultShort !== null && defaultEntry !== undefined) {
    return {
      baseBranchName: defaultShort,
      baseRefName: defaultEntry.refName,
      baseSha: defaultEntry.sha,
      isRecorded: false,
    }
  }

  return null
}

async function checkMergeConflicts(
  repository: Repository,
  headSha: string,
  baseSha: string
): Promise<ReadonlyArray<string>> {
  const cacheKey = `${repository.path}\0${headSha}\0${baseSha}`
  const cached = mergeConflictCache.get(cacheKey)
  if (cached !== undefined) {
    return cached.conflictedFiles
  }

  const result = await git(
    [
      'merge-tree',
      '--write-tree',
      '--name-only',
      '--no-messages',
      '-z',
      headSha,
      baseSha,
    ],
    repository.path,
    'baseBranchStatus:mergeTree',
    { successExitCodes: new Set([0, 1, 128]) }
  )

  let conflictedFiles: ReadonlyArray<string> = []
  if (result.exitCode === 1) {
    const parts = result.stdout.split('\0').slice(1)
    const unique = new Set<string>()
    for (const part of parts) {
      if (part.length > 0) {
        unique.add(part)
      }
    }
    conflictedFiles = Array.from(unique)
  }

  if (mergeConflictCache.size >= MAX_CACHE_SIZE) {
    const oldestKey = mergeConflictCache.keys().next().value
    if (oldestKey !== undefined) {
      mergeConflictCache.delete(oldestKey)
    }
  }
  mergeConflictCache.set(cacheKey, { conflictedFiles })

  return conflictedFiles
}

export async function getBaseBranchStatusResult(
  repository: Repository,
  currentBranch: Branch,
  defaultBranch: Branch | null,
  currentPullRequest: PullRequest | null
): Promise<IBaseBranchStatusResult> {
  if (currentBranch.type !== BranchType.Local) {
    return { status: null, isNone: false }
  }

  const recordedName = await getRecordedBaseBranch(
    repository,
    currentBranch.name
  )

  if (recordedName === NO_BASE_BRANCH_VALUE) {
    return { status: null, isNone: true }
  }

  let resolved: IResolvedBaseRef | null = null

  if (recordedName !== null && recordedName !== currentBranch.name) {
    resolved = await resolveBaseRefAgainstOrigin(repository, recordedName, true)
  }

  if (resolved === null) {
    if (
      defaultBranch !== null &&
      currentBranch.name === defaultBranch.nameWithoutRemote
    ) {
      return { status: null, isNone: false }
    }

    if (
      currentPullRequest !== null &&
      currentPullRequest.base.ref !== currentBranch.name
    ) {
      resolved = await resolveBaseRefAgainstOrigin(
        repository,
        currentPullRequest.base.ref,
        false
      )
    }
  }

  if (resolved === null) {
    const reflogName = await getReflogBaseBranchName(
      repository,
      currentBranch.name
    )
    if (reflogName !== null) {
      resolved = await resolveBaseRefAgainstOrigin(
        repository,
        reflogName,
        false
      )
    }
  }

  if (resolved === null) {
    resolved = await inferBaseRefFromGraph(
      repository,
      currentBranch,
      defaultBranch
    )
  }

  if (resolved === null) {
    return { status: null, isNone: false }
  }

  const headSha = currentBranch.tip.sha
  const counts = await getAheadBehindBetweenShas(
    repository,
    resolved.baseSha,
    headSha
  )
  if (counts === null) {
    return { status: null, isNone: false }
  }

  let conflictedFiles: ReadonlyArray<string> = []
  if (counts.behind > 0 && counts.ahead > 0) {
    conflictedFiles = await checkMergeConflicts(
      repository,
      headSha,
      resolved.baseSha
    )
  }

  return {
    status: {
      baseBranchName: resolved.baseBranchName,
      baseRefName: resolved.baseRefName,
      baseSha: resolved.baseSha,
      headSha,
      behind: counts.behind,
      ahead: counts.ahead,
      conflictCount: conflictedFiles.length,
      conflictedFiles,
      isRecorded: resolved.isRecorded,
    },
    isNone: false,
  }
}

export async function getBaseBranchStatus(
  repository: Repository,
  currentBranch: Branch,
  defaultBranch: Branch | null,
  currentPullRequest: PullRequest | null
): Promise<IBaseBranchStatus | null> {
  const result = await getBaseBranchStatusResult(
    repository,
    currentBranch,
    defaultBranch,
    currentPullRequest
  )
  return result.status
}

export function resolveRecordedBaseNameForNewBranch(
  startPoint: string | null,
  currentTipBranchName: string | null,
  allBranches: ReadonlyArray<Branch>
): string | null {
  if (startPoint === null) {
    return currentTipBranchName
  }

  if (shaPattern.test(startPoint)) {
    return null
  }

  const matching = allBranches.find(
    b => b.name === startPoint || b.nameWithoutRemote === startPoint
  )
  return matching !== undefined ? matching.name : null
}

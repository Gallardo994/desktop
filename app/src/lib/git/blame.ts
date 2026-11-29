import { git } from './core'

export interface IBlameLine {
  readonly lineNumber: number
  readonly sha: string
  readonly shortSha: string
  readonly author: string
  readonly authorTime: number
  readonly summary: string
  readonly text: string
  readonly isUncommitted: boolean
}

interface ICommitMeta {
  author: string
  authorTime: number
  summary: string
}

const ZERO_SHA = '0000000000000000000000000000000000000000'

export async function getFileBlame(
  repositoryPath: string,
  filePath: string,
  revision?: string
): Promise<ReadonlyArray<IBlameLine>> {
  const args = ['blame', '--porcelain']
  if (revision) {
    args.push(revision)
  }
  args.push('--', filePath)

  const result = await git(args, repositoryPath, 'getFileBlame', {
    successExitCodes: new Set([0, 128]),
  })

  if (result.exitCode !== 0) {
    throw new Error(result.stderr.trim() || 'Unable to blame file')
  }

  const lines = result.stdout.split(/\r?\n/)
  const metaBySha = new Map<string, ICommitMeta>()
  const blameLines: IBlameLine[] = []

  let currentSha = ''
  let currentLineNumber = 0

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (line.length === 0) {
      continue
    }

    if (line.startsWith('\t')) {
      const meta = metaBySha.get(currentSha) ?? {
        author: 'Unknown',
        authorTime: 0,
        summary: '',
      }
      const isUncommitted = currentSha === ZERO_SHA
      blameLines.push({
        lineNumber: currentLineNumber,
        sha: currentSha,
        shortSha: isUncommitted ? 'uncomm.' : currentSha.slice(0, 7),
        author: isUncommitted ? 'Not Committed' : meta.author,
        authorTime: meta.authorTime,
        summary: meta.summary,
        text: line.slice(1),
        isUncommitted,
      })
      continue
    }

    const headerMatch = /^([0-9a-f]{40})\s+\d+\s+(\d+)/.exec(line)
    if (headerMatch) {
      currentSha = headerMatch[1]
      currentLineNumber = parseInt(headerMatch[2], 10)
      if (!metaBySha.has(currentSha)) {
        metaBySha.set(currentSha, { author: '', authorTime: 0, summary: '' })
      }
      continue
    }

    const meta = metaBySha.get(currentSha)
    if (!meta) {
      continue
    }
    if (line.startsWith('author ')) {
      meta.author = line.slice(7)
    } else if (line.startsWith('author-time ')) {
      meta.authorTime = parseInt(line.slice(12), 10) * 1000
    } else if (line.startsWith('summary ')) {
      meta.summary = line.slice(8)
    }
  }

  return blameLines
}

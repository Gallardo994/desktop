import { git } from './core'
import { createLogParser } from './git-delimiter-parser'
import { parseRawUnfoldedTrailers } from './interpret-trailers'
import { Repository } from '../../models/repository'
import { Commit } from '../../models/commit'
import { CommitIdentity } from '../../models/commit-identity'

export interface IParsedCommitSearchQuery {
  readonly authors: ReadonlyArray<string>
  readonly paths: ReadonlyArray<string>
  readonly messageTerms: ReadonlyArray<string>
  readonly pickaxeTerms: ReadonlyArray<string>
  readonly since?: string
  readonly until?: string
  readonly rawSha?: string
}

function tokenizeQuery(input: string): string[] {
  const tokens: string[] = []
  let current = ''
  let quote: '"' | "'" | null = null

  for (let i = 0; i < input.length; i++) {
    const ch = input[i]
    if (quote !== null) {
      if (ch === quote) {
        quote = null
      } else {
        current += ch
      }
      continue
    }

    if (ch === '"' || ch === "'") {
      quote = ch
      continue
    }

    if (/\s/.test(ch)) {
      if (current.length > 0) {
        tokens.push(current)
        current = ''
      }
      continue
    }

    current += ch
  }

  if (current.length > 0) {
    tokens.push(current)
  }

  return tokens
}

export function parseCommitSearchQuery(raw: string): IParsedCommitSearchQuery {
  const tokens = tokenizeQuery(raw.trim())
  const authors: string[] = []
  const paths: string[] = []
  const messageTerms: string[] = []
  const pickaxeTerms: string[] = []
  let since: string | undefined
  let until: string | undefined
  let rawSha: string | undefined

  for (const token of tokens) {
    const colonIdx = token.indexOf(':')
    if (colonIdx > 0) {
      const key = token.slice(0, colonIdx).toLowerCase()
      const value = token.slice(colonIdx + 1).trim()
      if (value.length === 0) {
        continue
      }

      if (
        key === 'author' ||
        key === 'by' ||
        key === 'user' ||
        key === 'from'
      ) {
        authors.push(value)
        continue
      }
      if (key === 'path' || key === 'file' || key === 'in') {
        paths.push(value)
        continue
      }
      if (key === 'msg' || key === 'grep' || key === 'message') {
        messageTerms.push(value)
        continue
      }
      if (key === 'code' || key === 's' || key === 'diff') {
        pickaxeTerms.push(value)
        continue
      }
      if (key === 'since' || key === 'after') {
        since = value
        continue
      }
      if (key === 'until' || key === 'before') {
        until = value
        continue
      }
      if (key === 'sha' || key === 'commit') {
        rawSha = value
        continue
      }
    }

    if (token.startsWith('@') && token.length > 1) {
      authors.push(token.slice(1))
      continue
    }

    messageTerms.push(token)
  }

  if (
    tokens.length === 1 &&
    authors.length === 0 &&
    paths.length === 0 &&
    pickaxeTerms.length === 0 &&
    !since &&
    !until &&
    !rawSha &&
    /^[0-9a-f]{7,40}$/i.test(tokens[0])
  ) {
    rawSha = tokens[0]
  }

  return {
    authors,
    paths,
    messageTerms,
    pickaxeTerms,
    since,
    until,
    rawSha,
  }
}

function toGitPathspec(pattern: string): string {
  if (pattern.startsWith(':(')) {
    return pattern
  }
  const hasWildcard = pattern.includes('*') || pattern.includes('?')
  if (hasWildcard) {
    return `:(glob,icase)${pattern}`
  }
  return `:(glob,icase)**/*${pattern}*`
}

export async function searchCommits(
  repository: Repository,
  rawQuery: string,
  limit = 200
): Promise<ReadonlyArray<Commit>> {
  const parsedQuery = parseCommitSearchQuery(rawQuery)
  const hasStructuredFilters =
    parsedQuery.authors.length > 0 ||
    parsedQuery.paths.length > 0 ||
    parsedQuery.pickaxeTerms.length > 0 ||
    parsedQuery.since !== undefined ||
    parsedQuery.until !== undefined

  if (
    !hasStructuredFilters &&
    parsedQuery.messageTerms.length === 0 &&
    !parsedQuery.rawSha
  ) {
    return []
  }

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

  const runLog = async (extraArgs: ReadonlyArray<string>) => {
    const args = [
      'log',
      '--date=raw',
      `--max-count=${limit}`,
      ...formatArgs,
      '--no-show-signature',
      '--no-color',
      ...extraArgs,
    ]
    const result = await git(args, repository.path, 'searchCommits', {
      successExitCodes: new Set([0, 128]),
      encoding: 'buffer',
    })
    if (result.exitCode !== 0) {
      return []
    }
    return parse(result.stdout).map(commit => {
      const tags = commit.refs
        .toString()
        .split(', ')
        .flatMap(ref => (ref.startsWith('tag: ') ? ref.substring(5) : []))

      return new Commit(
        commit.sha.toString(),
        commit.shortSha.toString(),
        commit.summary.subarray(0, 100 * 1024).toString(),
        commit.body.subarray(0, 100 * 1024).toString(),
        CommitIdentity.parseIdentity(commit.author.toString()),
        CommitIdentity.parseIdentity(commit.committer.toString()),
        commit.parents.length > 0 ? commit.parents.toString().split(' ') : [],
        parseRawUnfoldedTrailers(commit.trailers.toString(), ':'),
        tags
      )
    })
  }

  if (parsedQuery.rawSha && !hasStructuredFilters) {
    const bySha = await runLog(['-n', '1', parsedQuery.rawSha, '--'])
    if (bySha.length > 0) {
      return bySha
    }
  }

  const extraArgs: string[] = ['--regexp-ignore-case']

  for (const author of parsedQuery.authors) {
    extraArgs.push(`--author=${author}`)
  }

  if (parsedQuery.messageTerms.length > 0) {
    extraArgs.push('--all-match')
    for (const term of parsedQuery.messageTerms) {
      extraArgs.push(`--grep=${term}`)
    }
  }

  for (const codeTerm of parsedQuery.pickaxeTerms) {
    extraArgs.push(`-S${codeTerm}`)
  }

  if (parsedQuery.since) {
    extraArgs.push(`--since=${parsedQuery.since}`)
  }

  if (parsedQuery.until) {
    extraArgs.push(`--until=${parsedQuery.until}`)
  }

  if (parsedQuery.paths.length > 0) {
    extraArgs.push('--', ...parsedQuery.paths.map(toGitPathspec))
  } else {
    extraArgs.push('--')
  }

  return runLog(extraArgs)
}

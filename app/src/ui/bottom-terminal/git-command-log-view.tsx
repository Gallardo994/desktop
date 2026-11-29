import * as React from 'react'
import * as Path from 'path'
import classNames from 'classnames'
import {
  formatGitCommand,
  IGitCommandLogEntry,
} from '../../lib/git/command-log'
import { writeClipboardText } from '../main-process-proxy'

interface IGitCommandLogViewProps {
  readonly entries: ReadonlyArray<IGitCommandLogEntry>
  readonly hideBackground: boolean
  readonly mutationsOnly: boolean
  readonly filterText: string
}

interface IGitCommandLogViewState {
  readonly expandedIds: ReadonlySet<number>
  readonly copiedId: number | null
}

function formatTime(timestamp: number): string {
  const d = new Date(timestamp)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

export class GitCommandLogView extends React.Component<
  IGitCommandLogViewProps,
  IGitCommandLogViewState
> {
  private listRef = React.createRef<HTMLDivElement>()
  private shouldAutoScroll = true
  private copyResetTimer: number | null = null

  public constructor(props: IGitCommandLogViewProps) {
    super(props)
    this.state = {
      expandedIds: new Set<number>(),
      copiedId: null,
    }
  }

  public componentDidMount(): void {
    this.scrollToBottom()
  }

  public componentDidUpdate(prevProps: IGitCommandLogViewProps): void {
    if (
      prevProps.entries !== this.props.entries &&
      this.shouldAutoScroll
    ) {
      this.scrollToBottom()
    }
  }

  public componentWillUnmount(): void {
    if (this.copyResetTimer !== null) {
      window.clearTimeout(this.copyResetTimer)
    }
  }

  private scrollToBottom(): void {
    const el = this.listRef.current
    if (el) {
      el.scrollTop = el.scrollHeight
    }
  }

  private onScroll = (): void => {
    const el = this.listRef.current
    if (!el) {
      return
    }
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight
    this.shouldAutoScroll = distanceFromBottom < 32
  }

  private toggleExpand = (id: number): void => {
    this.setState(prev => {
      const next = new Set(prev.expandedIds)
      if (next.has(id)) {
        next.delete(id)
      } else {
        next.add(id)
      }
      return { expandedIds: next }
    })
  }

  private onCopyCommand = (
    e: React.MouseEvent,
    entry: IGitCommandLogEntry
  ): void => {
    e.stopPropagation()
    writeClipboardText(formatGitCommand(entry.args))
    this.setState({ copiedId: entry.id })
    if (this.copyResetTimer !== null) {
      window.clearTimeout(this.copyResetTimer)
    }
    this.copyResetTimer = window.setTimeout(() => {
      this.setState({ copiedId: null })
    }, 1200)
  }

  private getFilteredEntries(): ReadonlyArray<IGitCommandLogEntry> {
    const { entries, hideBackground, mutationsOnly, filterText } = this.props
    const needle = filterText.trim().toLowerCase()

    return entries.filter(entry => {
      if (hideBackground && entry.isBackgroundTask) {
        return false
      }
      if (mutationsOnly && entry.isReadOnly) {
        return false
      }
      if (needle.length > 0) {
        const cmd = formatGitCommand(entry.args).toLowerCase()
        const repo = Path.basename(entry.path).toLowerCase()
        return (
          cmd.includes(needle) ||
          repo.includes(needle) ||
          entry.name.toLowerCase().includes(needle)
        )
      }
      return true
    })
  }

  public render() {
    const filtered = this.getFilteredEntries()

    if (filtered.length === 0) {
      return (
        <div className="git-command-log-empty">
          No git commands recorded yet.
        </div>
      )
    }

    return (
      <div
        className="git-command-log-list"
        ref={this.listRef}
        onScroll={this.onScroll}
      >
        {filtered.map(entry => {
          const hasOutput = entry.output.trim().length > 0
          const isExpanded = this.state.expandedIds.has(entry.id)
          const commandStr = formatGitCommand(entry.args)
          const repoName = entry.path ? Path.basename(entry.path) : ''

          return (
            <div
              key={entry.id}
              className={classNames('git-command-log-entry', entry.status, {
                expandable: hasOutput,
                expanded: isExpanded,
                mutation: !entry.isReadOnly,
              })}
            >
              <div
                className="git-command-log-row"
                onClick={() => hasOutput && this.toggleExpand(entry.id)}
              >
                <span className={classNames('status-dot', entry.status)} />
                <span className="timestamp">{formatTime(entry.timestamp)}</span>
                {repoName && (
                  <span className="repo-badge" title={entry.path}>
                    {repoName}
                  </span>
                )}
                <span className="command-text" title={commandStr}>
                  {commandStr}
                </span>
                <span className="entry-meta">
                  {hasOutput && (
                    <span className="output-indicator">
                      {isExpanded ? '▾' : '▸'} output
                    </span>
                  )}
                  {entry.durationMs !== undefined && (
                    <span className="duration">{entry.durationMs}ms</span>
                  )}
                  {entry.status === 'error' && entry.exitCode !== undefined && (
                    <span className="exit-code">exit {entry.exitCode}</span>
                  )}
                  <button
                    type="button"
                    className="copy-button"
                    onClick={e => this.onCopyCommand(e, entry)}
                    title="Copy command"
                  >
                    {this.state.copiedId === entry.id ? 'Copied' : 'Copy'}
                  </button>
                </span>
              </div>
              {isExpanded && hasOutput && (
                <pre className="git-command-log-output">{entry.output}</pre>
              )}
            </div>
          )
        })}
      </div>
    )
  }
}

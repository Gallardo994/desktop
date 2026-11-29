import * as React from 'react'
import classNames from 'classnames'
import { getFileBlame, IBlameLine } from '../../lib/git/blame'
import {
  IFileBlameRequest,
  requestHistorySearch,
  subscribeFileBlame,
} from '../../lib/fork-actions'

interface IFileBlameOverlayProps {
  readonly repositoryPath: string | null
}

interface IFileBlameOverlayState {
  readonly request: IFileBlameRequest | null
  readonly lines: ReadonlyArray<IBlameLine>
  readonly loading: boolean
  readonly error: string | null
  readonly filterText: string
}

function formatDate(ms: number): string {
  if (!ms) {
    return ''
  }
  const d = new Date(ms)
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

export class FileBlameOverlay extends React.Component<
  IFileBlameOverlayProps,
  IFileBlameOverlayState
> {
  private unsubscribe: (() => void) | null = null
  private requestId = 0

  public constructor(props: IFileBlameOverlayProps) {
    super(props)
    this.state = {
      request: null,
      lines: [],
      loading: false,
      error: null,
      filterText: '',
    }
  }

  public componentDidMount(): void {
    this.unsubscribe = subscribeFileBlame(this.onBlameRequested)
    window.addEventListener('keydown', this.onKeyDown)
  }

  public componentWillUnmount(): void {
    this.unsubscribe?.()
    window.removeEventListener('keydown', this.onKeyDown)
  }

  private onKeyDown = (e: KeyboardEvent): void => {
    if (this.state.request && e.key === 'Escape') {
      e.preventDefault()
      this.close()
    }
  }

  private onBlameRequested = async (
    request: IFileBlameRequest
  ): Promise<void> => {
    const repoPath = this.props.repositoryPath
    if (!repoPath) {
      return
    }

    const id = ++this.requestId
    this.setState({
      request,
      lines: [],
      loading: true,
      error: null,
      filterText: '',
    })

    try {
      const lines = await getFileBlame(
        repoPath,
        request.filePath,
        request.revision
      )
      if (id !== this.requestId) {
        return
      }
      this.setState({ lines, loading: false })
    } catch (err) {
      if (id !== this.requestId) {
        return
      }
      this.setState({
        loading: false,
        error: err instanceof Error ? err.message : String(err),
      })
    }
  }

  private close = (): void => {
    this.requestId++
    this.setState({
      request: null,
      lines: [],
      loading: false,
      error: null,
      filterText: '',
    })
  }

  private onJumpToCommit = (sha: string): void => {
    this.close()
    requestHistorySearch(`sha:${sha}`)
  }

  public render() {
    const { request, lines, loading, error, filterText } = this.state
    if (!request) {
      return null
    }

    const needle = filterText.trim().toLowerCase()
    const visibleLines =
      needle.length === 0
        ? lines
        : lines.filter(
            l =>
              l.text.toLowerCase().includes(needle) ||
              l.author.toLowerCase().includes(needle) ||
              l.shortSha.toLowerCase().includes(needle) ||
              l.summary.toLowerCase().includes(needle)
          )

    let groupIndex = 0
    let prevSha = ''

    return (
      <div className="fork-modal-overlay" onMouseDown={this.close}>
        <div
          className="fork-modal blame-modal"
          onMouseDown={e => e.stopPropagation()}
        >
          <div className="fork-modal-header">
            <div className="fork-modal-title">
              <strong>Blame:</strong> {request.filePath}
              {request.revision && (
                <span className="blame-rev-badge">
                  @{request.revision.slice(0, 7)}
                </span>
              )}
            </div>
            <div className="fork-modal-controls">
              <input
                type="text"
                className="header-filter-input"
                placeholder="Filter lines or author…"
                value={filterText}
                onChange={e => this.setState({ filterText: e.target.value })}
              />
              <button
                type="button"
                className="header-action-button"
                onClick={this.close}
              >
                Close
              </button>
            </div>
          </div>

          <div className="blame-body">
            {loading && <div className="stashes-empty">Running git blame…</div>}
            {error && <div className="stashes-error">{error}</div>}
            {!loading && !error && visibleLines.length === 0 && (
              <div className="stashes-empty">No matching lines.</div>
            )}
            {!loading && !error && visibleLines.length > 0 && (
              <div className="blame-table">
                {visibleLines.map(line => {
                  const isNewGroup = line.sha !== prevSha
                  if (isNewGroup) {
                    groupIndex++
                    prevSha = line.sha
                  }

                  return (
                    <div
                      key={line.lineNumber}
                      className={classNames('blame-row', {
                        'group-start': isNewGroup,
                        'group-alt': groupIndex % 2 === 1,
                      })}
                    >
                      <div
                        className="blame-gutter"
                        title={
                          line.summary
                            ? `${line.shortSha} — ${line.author} (${formatDate(
                                line.authorTime
                              )})\n${line.summary}`
                            : line.author
                        }
                      >
                        {isNewGroup ? (
                          <>
                            {line.isUncommitted ? (
                              <span className="blame-sha uncommitted">
                                {line.shortSha}
                              </span>
                            ) : (
                              <button
                                type="button"
                                className="blame-sha"
                                onClick={() => this.onJumpToCommit(line.sha)}
                                title={`Jump to commit ${line.shortSha} in History`}
                              >
                                {line.shortSha}
                              </button>
                            )}
                            <span className="blame-author">{line.author}</span>
                            <span className="blame-date">
                              {formatDate(line.authorTime)}
                            </span>
                          </>
                        ) : null}
                      </div>
                      <div className="blame-linenum">{line.lineNumber}</div>
                      <div className="blame-code">{line.text || ' '}</div>
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    )
  }
}

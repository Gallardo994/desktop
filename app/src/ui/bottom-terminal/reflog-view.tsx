import * as React from 'react'
import classNames from 'classnames'
import { git } from '../../lib/git/core'
import { writeClipboardText } from '../main-process-proxy'

export interface IGitReflogEntry {
  readonly selector: string
  readonly shortSha: string
  readonly sha: string
  readonly action: string
  readonly relativeTime: string
  readonly subject: string
}

interface IReflogViewProps {
  readonly repositoryPath: string | null
  readonly isVisible: boolean
  readonly filterText: string
  readonly onRefreshRepository?: () => void
}

interface IReflogViewState {
  readonly entries: ReadonlyArray<IGitReflogEntry>
  readonly loading: boolean
  readonly busy: boolean
  readonly error: string | null
  readonly expandedSelector: string | null
  readonly previewBySha: Readonly<Record<string, string>>
  readonly confirmAction: {
    readonly selector: string
    readonly kind: 'reset-soft' | 'checkout'
  } | null
  readonly copiedSha: string | null
}

export class ReflogView extends React.Component<
  IReflogViewProps,
  IReflogViewState
> {
  private unmounted = false
  private copyResetTimer: number | null = null

  public constructor(props: IReflogViewProps) {
    super(props)
    this.state = {
      entries: [],
      loading: false,
      busy: false,
      error: null,
      expandedSelector: null,
      previewBySha: {},
      confirmAction: null,
      copiedSha: null,
    }
  }

  public componentDidMount(): void {
    if (this.props.repositoryPath && this.props.isVisible) {
      this.refresh()
    }
  }

  public componentDidUpdate(prevProps: IReflogViewProps): void {
    if (prevProps.repositoryPath !== this.props.repositoryPath) {
      this.setState({
        entries: [],
        expandedSelector: null,
        previewBySha: {},
        confirmAction: null,
        error: null,
      })
      if (this.props.repositoryPath && this.props.isVisible) {
        this.refresh()
      }
      return
    }

    if (
      !prevProps.isVisible &&
      this.props.isVisible &&
      this.props.repositoryPath
    ) {
      this.refresh()
    }
  }

  public componentWillUnmount(): void {
    this.unmounted = true
    if (this.copyResetTimer !== null) {
      window.clearTimeout(this.copyResetTimer)
    }
  }

  public refresh = async (): Promise<void> => {
    const { repositoryPath } = this.props
    if (!repositoryPath) {
      return
    }

    this.setState({ loading: true, error: null })
    try {
      const result = await git(
        ['reflog', '-n', '100', '--format=%gd%x00%h%x00%H%x00%gs%x00%cr%x00%s'],
        repositoryPath,
        'listReflog'
      )

      if (this.unmounted || this.props.repositoryPath !== repositoryPath) {
        return
      }

      const entries: IGitReflogEntry[] = result.stdout
        .split(/\r?\n/)
        .filter(line => line.trim().length > 0)
        .map(line => {
          const [selector, shortSha, sha, action, relativeTime, subject] =
            line.split('\0')
          return {
            selector: selector ?? '',
            shortSha: shortSha ?? '',
            sha: sha ?? '',
            action: action ?? '',
            relativeTime: relativeTime ?? '',
            subject: subject ?? '',
          }
        })

      this.setState({ entries, loading: false, confirmAction: null })
    } catch (e) {
      if (this.unmounted) {
        return
      }
      this.setState({
        loading: false,
        error: e instanceof Error ? e.message : String(e),
      })
    }
  }

  private runAction = async (
    kind: 'reset-soft' | 'checkout',
    sha: string
  ): Promise<void> => {
    const { repositoryPath } = this.props
    if (!repositoryPath || this.state.busy) {
      return
    }

    const args =
      kind === 'reset-soft' ? ['reset', '--soft', sha] : ['checkout', sha]

    this.setState({ busy: true, error: null, confirmAction: null })
    try {
      await git(args, repositoryPath, `reflog-${kind}`)
      if (this.unmounted) {
        return
      }
      this.setState({ busy: false })
      await this.refresh()
      this.props.onRefreshRepository?.()
    } catch (err) {
      if (this.unmounted) {
        return
      }
      this.setState({
        busy: false,
        error: err instanceof Error ? err.message : String(err),
      })
    }
  }

  private togglePreview = async (entry: IGitReflogEntry): Promise<void> => {
    const { repositoryPath } = this.props
    if (!repositoryPath) {
      return
    }

    if (this.state.expandedSelector === entry.selector) {
      this.setState({ expandedSelector: null })
      return
    }

    this.setState({ expandedSelector: entry.selector })
    if (this.state.previewBySha[entry.sha] !== undefined) {
      return
    }

    try {
      const result = await git(
        ['show', '--stat', '--format=fuller', entry.sha],
        repositoryPath,
        'showReflogCommit'
      )
      if (this.unmounted || this.props.repositoryPath !== repositoryPath) {
        return
      }
      this.setState(prev => ({
        previewBySha: {
          ...prev.previewBySha,
          [entry.sha]: result.stdout.trim() || '(no commit details)',
        },
      }))
    } catch (err) {
      if (this.unmounted) {
        return
      }
      this.setState(prev => ({
        previewBySha: {
          ...prev.previewBySha,
          [entry.sha]: err instanceof Error ? err.message : String(err),
        },
      }))
    }
  }

  private onCopySha = (e: React.MouseEvent, sha: string): void => {
    e.stopPropagation()
    writeClipboardText(sha)
    this.setState({ copiedSha: sha })
    if (this.copyResetTimer !== null) {
      window.clearTimeout(this.copyResetTimer)
    }
    this.copyResetTimer = window.setTimeout(() => {
      this.setState({ copiedSha: null })
    }, 1200)
  }

  private getFilteredEntries(): ReadonlyArray<IGitReflogEntry> {
    const needle = this.props.filterText.trim().toLowerCase()
    if (needle.length === 0) {
      return this.state.entries
    }
    return this.state.entries.filter(
      e =>
        e.selector.toLowerCase().includes(needle) ||
        e.shortSha.toLowerCase().includes(needle) ||
        e.action.toLowerCase().includes(needle) ||
        e.subject.toLowerCase().includes(needle)
    )
  }

  public render() {
    const { repositoryPath } = this.props
    const {
      loading,
      busy,
      error,
      expandedSelector,
      previewBySha,
      confirmAction,
      copiedSha,
    } = this.state

    if (!repositoryPath) {
      return (
        <div className="stashes-empty">
          Select a repository to view its reflog.
        </div>
      )
    }

    const filtered = this.getFilteredEntries()

    return (
      <div className="reflog-view">
        {error && <div className="stashes-error">{error}</div>}
        {filtered.length === 0 ? (
          <div className="stashes-empty">
            {loading ? 'Loading reflog…' : 'No reflog entries found.'}
          </div>
        ) : (
          <div className="reflog-list">
            {filtered.map(entry => {
              const isExpanded = expandedSelector === entry.selector
              const preview = previewBySha[entry.sha]
              const isConfirmReset =
                confirmAction?.selector === entry.selector &&
                confirmAction.kind === 'reset-soft'
              const isConfirmCheckout =
                confirmAction?.selector === entry.selector &&
                confirmAction.kind === 'checkout'

              return (
                <div
                  key={`${entry.selector}-${entry.sha}`}
                  className={classNames('reflog-entry', {
                    expanded: isExpanded,
                  })}
                >
                  <div
                    className="reflog-row"
                    onClick={() => this.togglePreview(entry)}
                  >
                    <span className="stash-chevron">
                      {isExpanded ? '▾' : '▸'}
                    </span>
                    <span className="stash-ref">{entry.selector}</span>
                    <span className="reflog-sha" title={entry.sha}>
                      {entry.shortSha}
                    </span>
                    <span className="reflog-action" title={entry.action}>
                      {entry.action}
                    </span>
                    {entry.subject &&
                      !entry.action.includes(entry.subject) && (
                        <span
                          className="reflog-subject"
                          title={entry.subject}
                        >
                          — {entry.subject}
                        </span>
                      )}
                    <span className="stash-time">{entry.relativeTime}</span>
                    <span
                      className="stash-actions"
                      onClick={e => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        className="stash-action-btn"
                        onClick={e => this.onCopySha(e, entry.shortSha)}
                        title="Copy commit SHA"
                      >
                        {copiedSha === entry.shortSha ? 'Copied' : 'Copy'}
                      </button>
                      {isConfirmReset ? (
                        <button
                          type="button"
                          className="stash-action-btn danger"
                          disabled={busy}
                          onClick={() =>
                            this.runAction('reset-soft', entry.sha)
                          }
                        >
                          Confirm reset
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="stash-action-btn"
                          disabled={busy}
                          onClick={() =>
                            this.setState({
                              confirmAction: {
                                selector: entry.selector,
                                kind: 'reset-soft',
                              },
                            })
                          }
                          title="git reset --soft to this commit (keeps working tree & index)"
                        >
                          Reset --soft
                        </button>
                      )}
                      {isConfirmCheckout ? (
                        <button
                          type="button"
                          className="stash-action-btn danger"
                          disabled={busy}
                          onClick={() =>
                            this.runAction('checkout', entry.sha)
                          }
                        >
                          Confirm checkout
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="stash-action-btn"
                          disabled={busy}
                          onClick={() =>
                            this.setState({
                              confirmAction: {
                                selector: entry.selector,
                                kind: 'checkout',
                              },
                            })
                          }
                          title="git checkout this commit (detached HEAD)"
                        >
                          Checkout
                        </button>
                      )}
                    </span>
                  </div>
                  {isExpanded && (
                    <div className="stash-preview-container">
                      {preview === undefined ? (
                        <div className="stash-preview-loading">
                          Loading commit…
                        </div>
                      ) : (
                        <pre className="reflog-commit-preview">{preview}</pre>
                      )}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        )}
      </div>
    )
  }
}

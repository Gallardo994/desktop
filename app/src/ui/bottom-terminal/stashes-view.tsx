import * as React from 'react'
import classNames from 'classnames'
import { git } from '../../lib/git/core'

export interface IGitStashItem {
  readonly ref: string
  readonly message: string
  readonly relativeTime: string
  readonly sha: string
}

interface IStashesViewProps {
  readonly repositoryPath: string | null
  readonly isVisible: boolean
  readonly onRefreshRepository?: () => void
  readonly onCountChanged?: (count: number) => void
}

interface IStashesViewState {
  readonly stashes: ReadonlyArray<IGitStashItem>
  readonly loading: boolean
  readonly busy: boolean
  readonly error: string | null
  readonly message: string
  readonly includeUntracked: boolean
  readonly expandedRef: string | null
  readonly previewByRef: Readonly<Record<string, string>>
  readonly confirmDropRef: string | null
}

export class StashesView extends React.Component<
  IStashesViewProps,
  IStashesViewState
> {
  private unmounted = false

  public constructor(props: IStashesViewProps) {
    super(props)
    this.state = {
      stashes: [],
      loading: false,
      busy: false,
      error: null,
      message: '',
      includeUntracked: true,
      expandedRef: null,
      previewByRef: {},
      confirmDropRef: null,
    }
  }

  public componentDidMount(): void {
    if (this.props.repositoryPath) {
      this.refresh()
    }
  }

  public componentDidUpdate(prevProps: IStashesViewProps): void {
    if (prevProps.repositoryPath !== this.props.repositoryPath) {
      this.setState({
        stashes: [],
        expandedRef: null,
        previewByRef: {},
        confirmDropRef: null,
        error: null,
      })
      if (this.props.repositoryPath) {
        this.refresh()
      } else {
        this.props.onCountChanged?.(0)
      }
      return
    }

    if (!prevProps.isVisible && this.props.isVisible && this.props.repositoryPath) {
      this.refresh()
    }
  }

  public componentWillUnmount(): void {
    this.unmounted = true
  }

  public refresh = async (): Promise<void> => {
    const { repositoryPath } = this.props
    if (!repositoryPath) {
      this.props.onCountChanged?.(0)
      return
    }

    this.setState({ loading: true, error: null })
    try {
      const result = await git(
        ['stash', 'list', '--format=%gd%x00%gs%x00%cr%x00%H'],
        repositoryPath,
        'listAllStashes'
      )

      if (this.unmounted || this.props.repositoryPath !== repositoryPath) {
        return
      }

      const stashes: IGitStashItem[] = result.stdout
        .split(/\r?\n/)
        .filter(line => line.trim().length > 0)
        .map(line => {
          const [ref, message, relativeTime, sha] = line.split('\0')
          return {
            ref: ref ?? '',
            message: message ?? '',
            relativeTime: relativeTime ?? '',
            sha: sha ?? '',
          }
        })

      this.setState({ stashes, loading: false, confirmDropRef: null })
      this.props.onCountChanged?.(stashes.length)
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

  private onCreateStash = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault()
    const { repositoryPath } = this.props
    if (!repositoryPath || this.state.busy) {
      return
    }

    const args = ['stash', 'push']
    if (this.state.includeUntracked) {
      args.push('--include-untracked')
    }
    const trimmed = this.state.message.trim()
    if (trimmed.length > 0) {
      args.push('-m', trimmed)
    }

    this.setState({ busy: true, error: null })
    try {
      await git(args, repositoryPath, 'createNamedStash')
      if (this.unmounted) {
        return
      }
      this.setState({ message: '', busy: false, previewByRef: {} })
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

  private runStashAction = async (
    action: 'apply' | 'pop' | 'drop',
    ref: string
  ): Promise<void> => {
    const { repositoryPath } = this.props
    if (!repositoryPath || this.state.busy) {
      return
    }

    this.setState({ busy: true, error: null, confirmDropRef: null })
    try {
      await git(['stash', action, ref], repositoryPath, `stash-${action}`)
      if (this.unmounted) {
        return
      }
      this.setState({
        busy: false,
        expandedRef: action === 'apply' ? this.state.expandedRef : null,
        previewByRef: {},
      })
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

  private togglePreview = async (ref: string): Promise<void> => {
    const { repositoryPath } = this.props
    if (!repositoryPath) {
      return
    }

    if (this.state.expandedRef === ref) {
      this.setState({ expandedRef: null })
      return
    }

    this.setState({ expandedRef: ref })
    if (this.state.previewByRef[ref] !== undefined) {
      return
    }

    try {
      const result = await git(
        ['stash', 'show', '--stat', '-p', '--include-untracked', ref],
        repositoryPath,
        'showStashPreview',
        { successExitCodes: new Set([0, 1]) }
      )
      if (this.unmounted || this.props.repositoryPath !== repositoryPath) {
        return
      }
      const preview = result.stdout.trim() || '(empty stash)'
      this.setState(prev => ({
        previewByRef: { ...prev.previewByRef, [ref]: preview },
      }))
    } catch (err) {
      if (this.unmounted) {
        return
      }
      this.setState(prev => ({
        previewByRef: {
          ...prev.previewByRef,
          [ref]: err instanceof Error ? err.message : String(err),
        },
      }))
    }
  }

  private renderDiffPreview(text: string) {
    const lines = text.split(/\r?\n/)
    return (
      <pre className="stash-diff-preview">
        {lines.map((line, i) => {
          const lineClass = classNames('diff-line', {
            add: line.startsWith('+') && !line.startsWith('+++'),
            del: line.startsWith('-') && !line.startsWith('---'),
            hunk: line.startsWith('@@'),
            meta:
              line.startsWith('diff --git') ||
              line.startsWith('+++') ||
              line.startsWith('---'),
          })
          return (
            <div key={i} className={lineClass}>
              {line || ' '}
            </div>
          )
        })}
      </pre>
    )
  }

  public render() {
    const { repositoryPath } = this.props
    const {
      stashes,
      loading,
      busy,
      error,
      message,
      includeUntracked,
      expandedRef,
      previewByRef,
      confirmDropRef,
    } = this.state

    if (!repositoryPath) {
      return (
        <div className="stashes-empty">
          Select a repository to manage stashes.
        </div>
      )
    }

    return (
      <div className="stashes-view">
        <form className="stashes-create-bar" onSubmit={this.onCreateStash}>
          <input
            type="text"
            className="stash-message-input"
            placeholder="Stash message (optional)…"
            value={message}
            disabled={busy}
            onChange={e => this.setState({ message: e.target.value })}
          />
          <label className="header-checkbox">
            <input
              type="checkbox"
              checked={includeUntracked}
              disabled={busy}
              onChange={e =>
                this.setState({ includeUntracked: e.target.checked })
              }
            />
            Include untracked
          </label>
          <button
            type="submit"
            className="header-action-button accent"
            disabled={busy}
          >
            {busy ? 'Working…' : 'Stash changes'}
          </button>
        </form>

        {error && <div className="stashes-error">{error}</div>}

        {stashes.length === 0 ? (
          <div className="stashes-empty">
            {loading ? 'Loading stashes…' : 'No stashes in this repository.'}
          </div>
        ) : (
          <div className="stashes-list">
            {stashes.map(item => {
              const isExpanded = expandedRef === item.ref
              const isConfirmingDrop = confirmDropRef === item.ref
              const preview = previewByRef[item.ref]

              return (
                <div
                  key={`${item.ref}-${item.sha}`}
                  className={classNames('stash-entry', {
                    expanded: isExpanded,
                  })}
                >
                  <div
                    className="stash-row"
                    onClick={() => this.togglePreview(item.ref)}
                  >
                    <span className="stash-chevron">
                      {isExpanded ? '▾' : '▸'}
                    </span>
                    <span className="stash-ref">{item.ref}</span>
                    <span className="stash-message" title={item.message}>
                      {item.message}
                    </span>
                    <span className="stash-time">{item.relativeTime}</span>
                    <span
                      className="stash-actions"
                      onClick={e => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        className="stash-action-btn"
                        disabled={busy}
                        onClick={() => this.runStashAction('apply', item.ref)}
                        title="Apply stash without removing it"
                      >
                        Apply
                      </button>
                      <button
                        type="button"
                        className="stash-action-btn"
                        disabled={busy}
                        onClick={() => this.runStashAction('pop', item.ref)}
                        title="Apply stash and remove it from list"
                      >
                        Pop
                      </button>
                      {isConfirmingDrop ? (
                        <button
                          type="button"
                          className="stash-action-btn danger"
                          disabled={busy}
                          onClick={() => this.runStashAction('drop', item.ref)}
                        >
                          Confirm drop
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="stash-action-btn"
                          disabled={busy}
                          onClick={() =>
                            this.setState({ confirmDropRef: item.ref })
                          }
                          title="Delete this stash"
                        >
                          Drop
                        </button>
                      )}
                    </span>
                  </div>
                  {isExpanded && (
                    <div className="stash-preview-container">
                      {preview === undefined ? (
                        <div className="stash-preview-loading">
                          Loading diff…
                        </div>
                      ) : (
                        this.renderDiffPreview(preview)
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

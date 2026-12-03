import * as React from 'react'
import classNames from 'classnames'
import { Repository } from '../../models/repository'
import { Branch } from '../../models/branch'
import { CommitOneLine } from '../../models/commit'
import {
  getCherryPickCommitPreview,
  ICherryPickCommitPreview,
} from '../../lib/git/cherry-pick-preview'
import { subscribeCherryPickBySha } from '../../lib/fork-actions'

interface ICherryPickByShaOverlayProps {
  readonly repository: Repository | null
  readonly currentBranch: Branch | null
  readonly onCherryPick: (
    repository: Repository,
    targetBranch: Branch,
    commit: CommitOneLine
  ) => void
}

interface ICherryPickByShaOverlayState {
  readonly isOpen: boolean
  readonly input: string
  readonly loading: boolean
  readonly error: string | null
  readonly preview: ICherryPickCommitPreview | null
  readonly activeTab: 'files' | 'diff'
}

export class CherryPickByShaOverlay extends React.Component<
  ICherryPickByShaOverlayProps,
  ICherryPickByShaOverlayState
> {
  private unsubscribe: (() => void) | null = null
  private inputRef = React.createRef<HTMLInputElement>()
  private debounceTimer: number | null = null
  private requestId = 0

  public constructor(props: ICherryPickByShaOverlayProps) {
    super(props)
    this.state = {
      isOpen: false,
      input: '',
      loading: false,
      error: null,
      preview: null,
      activeTab: 'diff',
    }
  }

  public componentDidMount(): void {
    this.unsubscribe = subscribeCherryPickBySha(this.open)
    window.addEventListener('keydown', this.onKeyDown)
  }

  public componentWillUnmount(): void {
    this.unsubscribe?.()
    window.removeEventListener('keydown', this.onKeyDown)
    if (this.debounceTimer !== null) {
      window.clearTimeout(this.debounceTimer)
    }
  }

  private onKeyDown = (e: KeyboardEvent): void => {
    if (!this.state.isOpen) {
      return
    }
    if (e.key === 'Escape') {
      e.preventDefault()
      this.close()
    } else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      if (this.canConfirm()) {
        e.preventDefault()
        this.confirmCherryPick()
      }
    }
  }

  private open = (): void => {
    if (!this.props.repository) {
      return
    }
    if (this.debounceTimer !== null) {
      window.clearTimeout(this.debounceTimer)
      this.debounceTimer = null
    }
    this.requestId++
    this.setState(
      {
        isOpen: true,
        input: '',
        loading: false,
        error: null,
        preview: null,
        activeTab: 'diff',
      },
      () => {
        this.inputRef.current?.focus()
      }
    )
  }

  private close = (): void => {
    if (this.debounceTimer !== null) {
      window.clearTimeout(this.debounceTimer)
      this.debounceTimer = null
    }
    this.requestId++
    this.setState({ isOpen: false, error: null })
  }

  private onInputChange = (e: React.ChangeEvent<HTMLInputElement>): void => {
    const value = e.target.value
    this.setState({ input: value })

    if (this.debounceTimer !== null) {
      window.clearTimeout(this.debounceTimer)
      this.debounceTimer = null
    }

    const trimmed = value.trim()
    if (!trimmed) {
      this.requestId++
      this.setState({ loading: false, error: null, preview: null })
      return
    }

    this.debounceTimer = window.setTimeout(() => {
      this.debounceTimer = null
      this.loadPreview(trimmed)
    }, 220)
  }

  private onInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>): void => {
    if (e.key === 'Enter' && !e.metaKey && !e.ctrlKey) {
      e.preventDefault()
      if (this.debounceTimer !== null) {
        window.clearTimeout(this.debounceTimer)
        this.debounceTimer = null
      }
      const trimmed = this.state.input.trim()
      if (trimmed) {
        this.loadPreview(trimmed)
      }
    }
  }

  private loadPreview = async (rev: string): Promise<void> => {
    const repo = this.props.repository
    if (!repo) {
      return
    }
    const id = ++this.requestId
    this.setState({ loading: true, error: null })

    try {
      const preview = await getCherryPickCommitPreview(repo.path, rev)
      if (id !== this.requestId) {
        return
      }
      this.setState({ loading: false, error: null, preview })
    } catch (err) {
      if (id !== this.requestId) {
        return
      }
      this.setState({
        loading: false,
        preview: null,
        error: err instanceof Error ? err.message : String(err),
      })
    }
  }

  private canConfirm(): boolean {
    return (
      !this.state.loading &&
      this.state.preview !== null &&
      this.props.repository !== null &&
      this.props.currentBranch !== null
    )
  }

  private confirmCherryPick = (): void => {
    const { repository, currentBranch, onCherryPick } = this.props
    const { preview } = this.state
    if (!repository || !currentBranch || !preview) {
      return
    }
    const commit: CommitOneLine = {
      sha: preview.sha,
      summary: preview.summary,
    }
    this.close()
    onCherryPick(repository, currentBranch, commit)
  }

  private renderDiffLine(line: string, index: number) {
    let kind = 'ctx'
    if (line.startsWith('diff --git ') || line.startsWith('index ')) {
      kind = 'meta'
    } else if (line.startsWith('@@')) {
      kind = 'hunk'
    } else if (line.startsWith('+++') || line.startsWith('---')) {
      kind = 'meta'
    } else if (line.startsWith('+')) {
      kind = 'add'
    } else if (line.startsWith('-')) {
      kind = 'del'
    }
    return (
      <div key={index} className={classNames('cherry-pick-diff-line', kind)}>
        {line || ' '}
      </div>
    )
  }

  private renderPreview(preview: ICherryPickCommitPreview) {
    const { currentBranch } = this.props
    const { activeTab } = this.state

    return (
      <div className="cherry-pick-preview">
        <div className="cherry-pick-meta-card">
          <div className="cherry-pick-meta-top">
            <span className="cherry-pick-sha-badge">{preview.shortSha}</span>
            {preview.isMergeCommit && (
              <span className="cherry-pick-badge merge">
                Merge commit (-m 1)
              </span>
            )}
            {preview.alreadyInHead && (
              <span className="cherry-pick-badge warn">
                Already in {currentBranch ? currentBranch.name : 'HEAD'}
              </span>
            )}
            <span
              className="cherry-pick-author"
              title={`${preview.authorName} <${preview.authorEmail}> · ${preview.authorDateIso}`}
            >
              {preview.authorName} · {preview.authorDateRelative}
            </span>
          </div>
          <div className="cherry-pick-summary">{preview.summary}</div>
          {preview.body && (
            <pre className="cherry-pick-body-text">{preview.body}</pre>
          )}
        </div>

        <div className="cherry-pick-tabs-bar">
          <div className="cherry-pick-tabs">
            <button
              type="button"
              className={classNames('cherry-pick-tab', {
                active: activeTab === 'diff',
              })}
              onClick={() => this.setState({ activeTab: 'diff' })}
            >
              Diff Preview
            </button>
            <button
              type="button"
              className={classNames('cherry-pick-tab', {
                active: activeTab === 'files',
              })}
              onClick={() => this.setState({ activeTab: 'files' })}
            >
              Changed Files ({preview.files.length})
            </button>
          </div>
          <div className="cherry-pick-stats">
            <span className="stat-files">
              {preview.files.length}{' '}
              {preview.files.length === 1 ? 'file' : 'files'}
            </span>
            <span className="stat-add">+{preview.totalAdded}</span>
            <span className="stat-del">-{preview.totalDeleted}</span>
          </div>
        </div>

        {activeTab === 'files' ? (
          <div className="cherry-pick-files-list">
            {preview.files.length === 0 ? (
              <div className="cherry-pick-empty">No file changes (empty commit).</div>
            ) : (
              preview.files.map(f => (
                <div key={f.path} className="cherry-pick-file-row">
                  <span className="cherry-pick-file-path" title={f.path}>
                    {f.path}
                  </span>
                  <span className="cherry-pick-file-counts">
                    {f.isBinary ? (
                      <span className="stat-bin">binary</span>
                    ) : (
                      <>
                        {f.added !== null && f.added > 0 && (
                          <span className="stat-add">+{f.added}</span>
                        )}
                        {f.deleted !== null && f.deleted > 0 && (
                          <span className="stat-del">-{f.deleted}</span>
                        )}
                      </>
                    )}
                  </span>
                </div>
              ))
            )}
          </div>
        ) : (
          <div className="cherry-pick-diff-view">
            {preview.diffLines.length === 0 ? (
              <div className="cherry-pick-empty">No diff content (empty commit).</div>
            ) : (
              <>
                {preview.diffLines.map((line, i) =>
                  this.renderDiffLine(line, i)
                )}
                {preview.diffTruncated && (
                  <div className="cherry-pick-diff-truncated">
                    Diff preview truncated at 500 lines. Switch to Changed Files to inspect all {preview.files.length} files.
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </div>
    )
  }

  public render() {
    if (!this.state.isOpen) {
      return null
    }

    const { repository, currentBranch } = this.props
    const { input, loading, error, preview } = this.state

    return (
      <div
        className="fork-modal-backdrop"
        onMouseDown={e => {
          if (e.target === e.currentTarget) {
            this.close()
          }
        }}
      >
        <div className="fork-modal cherry-pick-modal">
          <div className="fork-modal-header">
            <div className="fork-modal-title">
              <strong>Cherry-pick Commit by SHA</strong>
              {repository && (
                <span className="blame-rev-badge">
                  {repository.name}
                  {currentBranch ? ` → ${currentBranch.name}` : ' (detached HEAD)'}
                </span>
              )}
            </div>
            <div className="fork-modal-controls">
              <button
                type="button"
                className="header-action-button"
                onClick={this.close}
              >
                ×
              </button>
            </div>
          </div>

          <div className="cherry-pick-input-bar">
            <input
              ref={this.inputRef}
              type="text"
              className="cherry-pick-sha-input"
              placeholder="Paste commit SHA or ref (e.g. a1b2c3d)…"
              value={input}
              onChange={this.onInputChange}
              onKeyDown={this.onInputKeyDown}
              spellCheck={false}
            />
            <button
              type="button"
              className="header-action-button"
              disabled={!input.trim() || loading}
              onClick={() => {
                const trimmed = input.trim()
                if (trimmed) {
                  this.loadPreview(trimmed)
                }
              }}
            >
              {loading ? 'Loading…' : 'Preview'}
            </button>
          </div>

          <div className="cherry-pick-body">
            {error && <div className="stash-error">{error}</div>}
            {!error && loading && !preview && (
              <div className="cherry-pick-empty">Resolving commit…</div>
            )}
            {!error && !loading && !preview && (
              <div className="cherry-pick-empty">
                Enter a commit SHA (short or full) to preview its message, changed files, and diff before cherry-picking.
              </div>
            )}
            {preview && this.renderPreview(preview)}
          </div>

          <div className="fork-modal-footer">
            <span className="branch-cleanup-summary">
              {!currentBranch
                ? 'Check out a branch to cherry-pick into.'
                : preview
                  ? __DARWIN__
                    ? '⌘↵ to cherry-pick'
                    : 'Ctrl+Enter to cherry-pick'
                  : 'Preview a commit to enable cherry-pick'}
            </span>
            <div className="fork-modal-controls">
              <button
                type="button"
                className="header-action-button"
                onClick={this.close}
              >
                Cancel
              </button>
              <button
                type="button"
                className="header-action-button primary"
                disabled={!this.canConfirm()}
                onClick={this.confirmCherryPick}
              >
                {currentBranch
                  ? `Cherry-pick into ${currentBranch.name}`
                  : 'Cherry-pick'}
              </button>
            </div>
          </div>
        </div>
      </div>
    )
  }
}

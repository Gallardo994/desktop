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
import {
  Dialog,
  DialogContent,
  DialogError,
  DialogFooter,
  DialogStackContext,
  OkCancelButtonGroup,
} from '../dialog'
import { TextBox } from '../lib/text-box'
import { Ref } from '../lib/ref'
import { Row } from '../lib/row'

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
      activeTab: 'files',
    }
  }

  public componentDidMount(): void {
    this.unsubscribe = subscribeCherryPickBySha(this.open)
  }

  public componentWillUnmount(): void {
    this.unsubscribe?.()
    if (this.debounceTimer !== null) {
      window.clearTimeout(this.debounceTimer)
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
    this.setState({
      isOpen: true,
      input: '',
      loading: false,
      error: null,
      preview: null,
      activeTab: 'files',
    })
  }

  private close = (): void => {
    if (this.debounceTimer !== null) {
      window.clearTimeout(this.debounceTimer)
      this.debounceTimer = null
    }
    this.requestId++
    this.setState({ isOpen: false, error: null })
  }

  private onInputChanged = (value: string): void => {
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

  private onSubmit = (): void => {
    if (!this.canConfirm()) {
      return
    }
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
    if (
      line.startsWith('diff --git ') ||
      line.startsWith('index ') ||
      line.startsWith('+++') ||
      line.startsWith('---')
    ) {
      kind = 'meta'
    } else if (line.startsWith('@@')) {
      kind = 'hunk'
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
      <div className="cherry-pick-preview-box">
        <div className="cherry-pick-meta-card">
          <div className="cherry-pick-meta-top">
            <Ref>{preview.shortSha}</Ref>
            {preview.isMergeCommit && (
              <span className="cherry-pick-badge merge">Merge (-m 1)</span>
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
                active: activeTab === 'files',
              })}
              onClick={() => this.setState({ activeTab: 'files' })}
            >
              Files ({preview.files.length})
            </button>
            <button
              type="button"
              className={classNames('cherry-pick-tab', {
                active: activeTab === 'diff',
              })}
              onClick={() => this.setState({ activeTab: 'diff' })}
            >
              Diff
            </button>
          </div>
          <div className="cherry-pick-stats">
            <span className="stat-add">+{preview.totalAdded}</span>
            <span className="stat-del">-{preview.totalDeleted}</span>
          </div>
        </div>

        {activeTab === 'files' ? (
          <div className="cherry-pick-files-list">
            {preview.files.length === 0 ? (
              <div className="cherry-pick-empty">
                No file changes (empty commit).
              </div>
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
              <div className="cherry-pick-empty">
                No diff content (empty commit).
              </div>
            ) : (
              <>
                {preview.diffLines.map((line, i) =>
                  this.renderDiffLine(line, i)
                )}
                {preview.diffTruncated && (
                  <div className="cherry-pick-diff-truncated">
                    Diff preview truncated at 500 lines.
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

    const { currentBranch } = this.props
    const { input, loading, error, preview } = this.state

    return (
      <DialogStackContext.Provider value={{ isTopMost: true }}>
        <Dialog
          id="cherry-pick-by-sha"
          title={
            __DARWIN__
              ? 'Cherry-pick Commit by SHA'
              : 'Cherry-pick commit by SHA'
          }
          onSubmit={this.onSubmit}
          onDismissed={this.close}
          loading={loading}
        >
          {error && <DialogError>{error}</DialogError>}

          <DialogContent>
            <Row>
              <TextBox
                label="Commit SHA"
                placeholder="Paste a commit SHA or ref…"
                value={input}
                autoFocus={true}
                displayClearButton={true}
                onValueChanged={this.onInputChanged}
              />
            </Row>

            <Row className="cherry-pick-target-row">
              {currentBranch ? (
                <span>
                  Cherry-picking into <Ref>{currentBranch.name}</Ref>
                </span>
              ) : (
                <span>Check out a branch before cherry-picking.</span>
              )}
            </Row>

            {preview && this.renderPreview(preview)}
          </DialogContent>

          <DialogFooter>
            <OkCancelButtonGroup
              okButtonText={
                __DARWIN__ ? 'Cherry-pick Commit' : 'Cherry-pick commit'
              }
              okButtonDisabled={!this.canConfirm()}
            />
          </DialogFooter>
        </Dialog>
      </DialogStackContext.Provider>
    )
  }
}

import * as React from 'react'
import * as Path from 'path'
import classNames from 'classnames'
import { Repository } from '../../models/repository'
import { Commit } from '../../models/commit'
import {
  AppFileStatusKind,
  CommittedFileChange,
} from '../../models/status'
import { IChangesetData } from '../../lib/git/log'
import {
  IGraphWorkspaceWipFile,
  IGraphWorkspaceWipStatus,
  IGraphRefBadge,
  IStashRef,
} from '../../lib/git/graph-workspace'
import {
  formatPathSearchQuery,
  requestFileBlame,
  requestHistorySearch,
} from '../../lib/fork-actions'
import { IMenuItem, showContextualMenu } from '../../lib/menu-item'
import { writeClipboardText } from '../main-process-proxy'
import { revealInFileManager } from '../../lib/app-shell'
import { Octicon } from '../octicons'
import * as octicons from '../octicons/octicons.generated'

function splitDisplayPath(filePath: string): {
  readonly baseName: string
  readonly dirName: string
} {
  const normalized = filePath.replace(/\\/g, '/')
  const idx = normalized.lastIndexOf('/')
  if (idx === -1) {
    return { baseName: normalized, dirName: '' }
  }
  return {
    baseName: normalized.substring(idx + 1),
    dirName: normalized.substring(0, idx),
  }
}

function renderStatusBadge(kind: AppFileStatusKind): JSX.Element {
  switch (kind) {
    case AppFileStatusKind.New:
    case AppFileStatusKind.Untracked:
      return (
        <span className="gw-file-status is-added" title={kind}>
          A
        </span>
      )
    case AppFileStatusKind.Deleted:
      return (
        <span className="gw-file-status is-deleted" title={kind}>
          D
        </span>
      )
    case AppFileStatusKind.Renamed:
      return (
        <span className="gw-file-status is-renamed" title={kind}>
          R
        </span>
      )
    case AppFileStatusKind.Copied:
      return (
        <span className="gw-file-status is-added" title={kind}>
          C
        </span>
      )
    case AppFileStatusKind.Conflicted:
      return (
        <span className="gw-file-status is-conflicted" title={kind}>
          !
        </span>
      )
    default:
      return (
        <span className="gw-file-status is-modified" title={kind}>
          M
        </span>
      )
  }
}

export type InspectorMode =
  | { readonly kind: 'wip' }
  | {
      readonly kind: 'commit'
      readonly commit: Commit
      readonly refs: ReadonlyArray<IGraphRefBadge>
      readonly changeset: IChangesetData | null
      readonly loading: boolean
    }
  | {
      readonly kind: 'stash'
      readonly stash: IStashRef
      readonly changeset: IChangesetData | null
      readonly loading: boolean
    }

export interface IRightInspectorPanelProps {
  readonly repository: Repository
  readonly width: number
  readonly mode: InspectorMode
  readonly wipStatus: IGraphWorkspaceWipStatus
  readonly headCommit: Commit | null
  readonly selectedWipFileId: string | null
  readonly selectedCommitFilePath: string | null
  readonly isCommitting: boolean
  readonly commitError: string | null
  readonly allowEmptyCommit: boolean
  readonly onSelectWipFile: (file: IGraphWorkspaceWipFile) => void
  readonly onStageFile: (file: IGraphWorkspaceWipFile) => void
  readonly onUnstageFile: (file: IGraphWorkspaceWipFile) => void
  readonly onStageAll: () => void
  readonly onUnstageAll: () => void
  readonly onDiscardFile: (file: IGraphWorkspaceWipFile) => void
  readonly onCreateStash: () => void
  readonly onCommit: (
    summary: string,
    description: string,
    amend: boolean
  ) => Promise<boolean>
  readonly onSelectCommitFile: (file: CommittedFileChange) => void
  readonly onSelectStashFile: (file: CommittedFileChange) => void
  readonly onJumpToSha: (sha: string) => void
  readonly onStashAction: (
    stash: IStashRef,
    mode: 'apply' | 'pop' | 'drop'
  ) => void
  readonly onOpenInExternalEditor: (fullPath: string) => void
  readonly onViewCommitOnGitHub: (sha: string, filePath?: string) => void
  readonly onResize: (width: number) => void
}

interface IRightInspectorPanelState {
  readonly summary: string
  readonly description: string
  readonly amend: boolean
  readonly fileFilter: string
}

export class RightInspectorPanel extends React.Component<
  IRightInspectorPanelProps,
  IRightInspectorPanelState
> {
  private dragStartX: number | null = null
  private dragStartWidth: number | null = null

  public constructor(props: IRightInspectorPanelProps) {
    super(props)
    this.state = {
      summary: '',
      description: '',
      amend: false,
      fileFilter: '',
    }
  }

  public componentDidUpdate(prevProps: IRightInspectorPanelProps): void {
    if (prevProps.repository.id !== this.props.repository.id) {
      this.setState({
        summary: '',
        description: '',
        amend: false,
        fileFilter: '',
      })
    }
  }

  public componentWillUnmount(): void {
    window.removeEventListener('mousemove', this.onResizeMove)
    window.removeEventListener('mouseup', this.onResizeEnd)
  }

  private onResizeStart = (e: React.MouseEvent<HTMLDivElement>) => {
    e.preventDefault()
    this.dragStartX = e.clientX
    this.dragStartWidth = this.props.width
    window.addEventListener('mousemove', this.onResizeMove)
    window.addEventListener('mouseup', this.onResizeEnd)
  }

  private onResizeMove = (e: MouseEvent) => {
    if (this.dragStartX === null || this.dragStartWidth === null) {
      return
    }
    const next = Math.max(
      260,
      Math.min(560, this.dragStartWidth - (e.clientX - this.dragStartX))
    )
    this.props.onResize(next)
  }

  private onResizeEnd = () => {
    this.dragStartX = null
    this.dragStartWidth = null
    window.removeEventListener('mousemove', this.onResizeMove)
    window.removeEventListener('mouseup', this.onResizeEnd)
  }

  private onToggleAmend = (e: React.ChangeEvent<HTMLInputElement>) => {
    const amend = e.target.checked
    if (amend && this.state.summary.trim().length === 0 && this.props.headCommit) {
      this.setState({
        amend,
        summary: this.props.headCommit.summary,
        description: this.props.headCommit.body,
      })
    } else {
      this.setState({ amend })
    }
  }

  private canCommit(): boolean {
    if (this.props.isCommitting) {
      return false
    }
    if (this.state.summary.trim().length === 0) {
      return false
    }
    if (this.state.amend || this.props.allowEmptyCommit) {
      return true
    }
    return this.props.wipStatus.staged.length > 0
  }

  private handleCommit = async () => {
    if (!this.canCommit()) {
      return
    }
    const ok = await this.props.onCommit(
      this.state.summary.trim(),
      this.state.description.trim(),
      this.state.amend
    )
    if (ok) {
      this.setState({ summary: '', description: '', amend: false })
    }
  }

  private onCommitKeyDown = (e: React.KeyboardEvent) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault()
      this.handleCommit()
    }
  }

  private onWipFileContextMenu(
    file: IGraphWorkspaceWipFile,
    e: React.MouseEvent
  ) {
    e.preventDefault()
    const fullPath = Path.join(this.props.repository.path, file.path)
    const items: IMenuItem[] = []

    if (file.side === 'unstaged' && !file.isConflicted) {
      items.push(
        {
          label: 'Stage File',
          action: () => this.props.onStageFile(file),
        },
        {
          label: 'Discard Changes',
          action: () => this.props.onDiscardFile(file),
        },
        { type: 'separator' }
      )
    } else if (file.side === 'staged') {
      items.push(
        {
          label: 'Unstage File',
          action: () => this.props.onUnstageFile(file),
        },
        { type: 'separator' }
      )
    }

    items.push(
      {
        label: 'Show File History',
        action: () => requestHistorySearch(formatPathSearchQuery(file.path)),
      },
      {
        label: 'Blame / Annotate File',
        enabled: file.statusKind !== AppFileStatusKind.Untracked,
        action: () => requestFileBlame(file.path),
      },
      { type: 'separator' },
      {
        label: 'Copy Relative Path',
        action: () => writeClipboardText(file.path),
      },
      {
        label: 'Copy Full Path',
        action: () => writeClipboardText(fullPath),
      },
      { type: 'separator' },
      {
        label: 'Open in External Editor',
        enabled: file.statusKind !== AppFileStatusKind.Deleted,
        action: () => this.props.onOpenInExternalEditor(fullPath),
      },
      {
        label: 'Reveal in File Manager',
        action: () => revealInFileManager(this.props.repository, file.path),
      }
    )

    showContextualMenu(items)
  }

  private onCommittedFileContextMenu(
    file: CommittedFileChange,
    commitSha: string | null,
    e: React.MouseEvent
  ) {
    e.preventDefault()
    const fullPath = Path.join(this.props.repository.path, file.path)
    const items: IMenuItem[] = [
      {
        label: 'Show File History',
        action: () => requestHistorySearch(formatPathSearchQuery(file.path)),
      },
      {
        label: 'Blame / Annotate File',
        action: () => requestFileBlame(file.path, commitSha ?? undefined),
      },
      { type: 'separator' },
      {
        label: 'Copy Relative Path',
        action: () => writeClipboardText(file.path),
      },
      {
        label: 'Copy Full Path',
        action: () => writeClipboardText(fullPath),
      },
      { type: 'separator' },
      {
        label: 'Open in External Editor',
        enabled: file.status.kind !== AppFileStatusKind.Deleted,
        action: () => this.props.onOpenInExternalEditor(fullPath),
      },
      {
        label: 'Reveal in File Manager',
        action: () => revealInFileManager(this.props.repository, file.path),
      },
    ]

    if (commitSha && this.props.repository.gitHubRepository !== null) {
      items.push(
        { type: 'separator' },
        {
          label: 'View on GitHub',
          action: () => this.props.onViewCommitOnGitHub(commitSha, file.path),
        }
      )
    }

    showContextualMenu(items)
  }

  private renderWipFileRow(file: IGraphWorkspaceWipFile): JSX.Element {
    const { baseName, dirName } = splitDisplayPath(file.path)
    const isSelected = this.props.selectedWipFileId === file.id

    return (
      <div
        key={file.id}
        className={classNames('gw-file-row', { 'is-selected': isSelected })}
        title={file.path}
        onClick={() => this.props.onSelectWipFile(file)}
        onContextMenu={e => this.onWipFileContextMenu(file, e)}
      >
        {renderStatusBadge(file.statusKind)}
        <span className="gw-file-path">
          <span className="gw-file-name">{baseName}</span>
          {dirName && <span className="gw-file-dir">{dirName}</span>}
        </span>
        <span className="gw-file-hover-actions">
          {file.side === 'unstaged' && !file.isConflicted && (
            <>
              <button
                type="button"
                className="gw-inline-btn gw-inline-discard"
                title="Discard changes"
                onClick={e => {
                  e.stopPropagation()
                  this.props.onDiscardFile(file)
                }}
              >
                <Octicon symbol={octicons.undo} />
              </button>
              <button
                type="button"
                className="gw-inline-btn gw-inline-stage"
                title="Stage file"
                onClick={e => {
                  e.stopPropagation()
                  this.props.onStageFile(file)
                }}
              >
                Stage
              </button>
            </>
          )}
          {file.side === 'staged' && (
            <button
              type="button"
              className="gw-inline-btn gw-inline-unstage"
              title="Unstage file"
              onClick={e => {
                e.stopPropagation()
                this.props.onUnstageFile(file)
              }}
            >
              Unstage
            </button>
          )}
        </span>
      </div>
    )
  }

  private renderWipMode(): JSX.Element {
    const { wipStatus, isCommitting, commitError } = this.props
    const stagedCount = wipStatus.staged.length
    const unstagedCount = wipStatus.unstaged.length
    const conflictedCount = wipStatus.conflicted.length

    const commitLabel = isCommitting
      ? 'Committing…'
      : this.state.amend
      ? 'Amend last commit'
      : stagedCount === 1
      ? 'Commit changes to 1 file'
      : `Commit changes to ${stagedCount} files`

    return (
      <div className="gw-inspector-body gw-wip-inspector">
        <div className="gw-inspector-header">
          <span className="gw-inspector-title">Uncommitted Changes</span>
          <span className="gw-section-count">{wipStatus.totalUniqueFiles}</span>
          {wipStatus.totalUniqueFiles > 0 && (
            <button
              type="button"
              className="gw-icon-btn"
              title="Stash all uncommitted changes"
              onClick={this.props.onCreateStash}
            >
              <Octicon symbol={octicons.archive} />
            </button>
          )}
        </div>

        <div className="gw-wip-lists">
          {conflictedCount > 0 && (
            <div className="gw-wip-section gw-conflicted-section">
              <div className="gw-wip-section-header">
                <span className="gw-wip-section-title">
                  Conflicted Files ({conflictedCount})
                </span>
              </div>
              <div className="gw-wip-file-list">
                {wipStatus.conflicted.map(f => this.renderWipFileRow(f))}
              </div>
            </div>
          )}

          <div className="gw-wip-section">
            <div className="gw-wip-section-header">
              <span className="gw-wip-section-title">
                Unstaged Files ({unstagedCount})
              </span>
              {unstagedCount > 0 && (
                <button
                  type="button"
                  className="gw-action-pill gw-stage-btn"
                  onClick={this.props.onStageAll}
                >
                  Stage all changes
                </button>
              )}
            </div>
            <div className="gw-wip-file-list">
              {unstagedCount === 0 ? (
                <div className="gw-list-empty">No unstaged files</div>
              ) : (
                wipStatus.unstaged.map(f => this.renderWipFileRow(f))
              )}
            </div>
          </div>

          <div className="gw-wip-section">
            <div className="gw-wip-section-header">
              <span className="gw-wip-section-title">
                Staged Files ({stagedCount})
              </span>
              {stagedCount > 0 && (
                <button
                  type="button"
                  className="gw-action-pill gw-unstage-btn"
                  onClick={this.props.onUnstageAll}
                >
                  Unstage all changes
                </button>
              )}
            </div>
            <div className="gw-wip-file-list">
              {stagedCount === 0 ? (
                <div className="gw-list-empty">No staged files</div>
              ) : (
                wipStatus.staged.map(f => this.renderWipFileRow(f))
              )}
            </div>
          </div>
        </div>

        <div className="gw-commit-box">
          <div className="gw-commit-box-header">
            <span className="gw-commit-box-title">Commit Message</span>
            <label className="gw-amend-toggle">
              <input
                type="checkbox"
                checked={this.state.amend}
                onChange={this.onToggleAmend}
              />
              <span>Amend</span>
            </label>
          </div>

          <div className="gw-summary-wrap">
            <input
              type="text"
              className="gw-commit-summary-input"
              placeholder="Summary (required)"
              value={this.state.summary}
              onChange={e => this.setState({ summary: e.target.value })}
              onKeyDown={this.onCommitKeyDown}
            />
            {this.state.summary.length > 50 && (
              <span
                className={classNames('gw-summary-counter', {
                  'is-over': this.state.summary.length > 72,
                })}
              >
                {72 - this.state.summary.length}
              </span>
            )}
          </div>

          <textarea
            className="gw-commit-desc-input"
            placeholder="Description"
            rows={3}
            value={this.state.description}
            onChange={e => this.setState({ description: e.target.value })}
            onKeyDown={this.onCommitKeyDown}
          />

          {commitError && (
            <div className="gw-commit-error" title={commitError}>
              {commitError}
            </div>
          )}

          <button
            type="button"
            className="gw-commit-submit-btn"
            disabled={!this.canCommit()}
            onClick={this.handleCommit}
          >
            {commitLabel}
          </button>
        </div>
      </div>
    )
  }

  private renderCommitMode(
    commit: Commit,
    refs: ReadonlyArray<IGraphRefBadge>,
    changeset: IChangesetData | null,
    loading: boolean
  ): JSX.Element {
    const query = this.state.fileFilter.trim().toLowerCase()
    const files = (changeset?.files ?? []).filter(
      f => query.length === 0 || f.path.toLowerCase().includes(query)
    )

    return (
      <div className="gw-inspector-body gw-commit-inspector">
        <div className="gw-commit-meta">
          <div className="gw-commit-meta-top">
            <button
              type="button"
              className="gw-sha-pill"
              title="Click to copy full SHA"
              onClick={() => writeClipboardText(commit.sha)}
            >
              <Octicon symbol={octicons.gitCommit} />
              <span>{commit.shortSha}</span>
            </button>
            {commit.parentSHAs.length > 0 && (
              <span className="gw-parent-shas">
                {commit.parentSHAs.length > 1 ? 'Parents:' : 'Parent:'}{' '}
                {commit.parentSHAs.map(p => (
                  <button
                    key={p}
                    type="button"
                    className="gw-parent-link"
                    onClick={() => this.props.onJumpToSha(p)}
                    title={`Jump to ${p}`}
                  >
                    {p.substring(0, 7)}
                  </button>
                ))}
              </span>
            )}
          </div>

          {refs.length > 0 && (
            <div className="gw-meta-refs">
              {refs.map(r => (
                <span
                  key={r.fullRef}
                  className={classNames('gw-ref-pill', `is-${r.kind}`, {
                    'is-head': r.isHead,
                  })}
                  title={r.name}
                >
                  {r.kind === 'local' && (
                    <Octicon symbol={octicons.deviceDesktop} />
                  )}
                  {r.kind === 'remote' && <Octicon symbol={octicons.cloud} />}
                  {r.kind === 'tag' && <Octicon symbol={octicons.tag} />}
                  <span className="gw-ref-pill-text">{r.name}</span>
                </span>
              ))}
            </div>
          )}

          <div className="gw-meta-summary">{commit.summary}</div>
          {commit.body.trim().length > 0 && (
            <pre className="gw-meta-body">{commit.body.trim()}</pre>
          )}

          <div className="gw-meta-author">
            <span className="gw-meta-author-name">{commit.author.name}</span>
            <span className="gw-meta-author-date">
              {commit.author.date.toLocaleString()}
            </span>
          </div>
        </div>

        <div className="gw-inspector-files-header">
          <span className="gw-wip-section-title">
            {changeset ? `${changeset.files.length} changed files` : 'Files'}
          </span>
          {changeset && (
            <span className="gw-diff-stats">
              <span className="gw-stat-add">+{changeset.linesAdded}</span>
              <span className="gw-stat-del">-{changeset.linesDeleted}</span>
            </span>
          )}
        </div>

        {(changeset?.files.length ?? 0) > 8 && (
          <div className="gw-panel-filter gw-files-filter">
            <Octicon className="gw-filter-icon" symbol={octicons.search} />
            <input
              type="text"
              className="gw-filter-input"
              placeholder="Filter files…"
              value={this.state.fileFilter}
              onChange={e => this.setState({ fileFilter: e.target.value })}
            />
          </div>
        )}

        <div className="gw-commit-file-list">
          {loading ? (
            <div className="gw-list-empty">Loading files…</div>
          ) : files.length === 0 ? (
            <div className="gw-list-empty">No changed files</div>
          ) : (
            files.map(file => {
              const { baseName, dirName } = splitDisplayPath(file.path)
              const isSelected = this.props.selectedCommitFilePath === file.path
              return (
                <div
                  key={file.id}
                  className={classNames('gw-file-row', {
                    'is-selected': isSelected,
                  })}
                  title={file.path}
                  onClick={() => this.props.onSelectCommitFile(file)}
                  onContextMenu={e =>
                    this.onCommittedFileContextMenu(file, commit.sha, e)
                  }
                >
                  {renderStatusBadge(file.status.kind)}
                  <span className="gw-file-path">
                    <span className="gw-file-name">{baseName}</span>
                    {dirName && <span className="gw-file-dir">{dirName}</span>}
                  </span>
                </div>
              )
            })
          )}
        </div>
      </div>
    )
  }

  private renderStashMode(
    stash: IStashRef,
    changeset: IChangesetData | null,
    loading: boolean
  ): JSX.Element {
    const files = changeset?.files ?? []
    return (
      <div className="gw-inspector-body gw-commit-inspector">
        <div className="gw-commit-meta">
          <div className="gw-commit-meta-top">
            <span className="gw-diff-context-pill is-stash">{stash.ref}</span>
            <span className="gw-meta-author-date">{stash.relativeTime}</span>
          </div>
          <div className="gw-meta-summary">{stash.message}</div>
          <div className="gw-stash-actions">
            <button
              type="button"
              className="gw-action-pill gw-stage-btn"
              onClick={() => this.props.onStashAction(stash, 'apply')}
            >
              Apply
            </button>
            <button
              type="button"
              className="gw-action-pill"
              onClick={() => this.props.onStashAction(stash, 'pop')}
            >
              Pop
            </button>
            <button
              type="button"
              className="gw-action-pill gw-danger-btn"
              onClick={() => this.props.onStashAction(stash, 'drop')}
            >
              Drop
            </button>
          </div>
        </div>

        <div className="gw-inspector-files-header">
          <span className="gw-wip-section-title">
            Stashed Files ({files.length})
          </span>
        </div>

        <div className="gw-commit-file-list">
          {loading ? (
            <div className="gw-list-empty">Loading stashed files…</div>
          ) : files.length === 0 ? (
            <div className="gw-list-empty">No files in stash</div>
          ) : (
            files.map(file => {
              const { baseName, dirName } = splitDisplayPath(file.path)
              const isSelected = this.props.selectedCommitFilePath === file.path
              return (
                <div
                  key={file.id}
                  className={classNames('gw-file-row', {
                    'is-selected': isSelected,
                  })}
                  title={file.path}
                  onClick={() => this.props.onSelectStashFile(file)}
                  onContextMenu={e =>
                    this.onCommittedFileContextMenu(file, null, e)
                  }
                >
                  {renderStatusBadge(file.status.kind)}
                  <span className="gw-file-path">
                    <span className="gw-file-name">{baseName}</span>
                    {dirName && <span className="gw-file-dir">{dirName}</span>}
                  </span>
                </div>
              )
            })
          )}
        </div>
      </div>
    )
  }

  public render(): JSX.Element {
    const { mode, width } = this.props
    return (
      <div className="gw-right-panel" style={{ width }}>
        <div
          className="gw-resize-handle gw-resize-handle-left"
          onMouseDown={this.onResizeStart}
        />
        {mode.kind === 'wip' && this.renderWipMode()}
        {mode.kind === 'commit' &&
          this.renderCommitMode(
            mode.commit,
            mode.refs,
            mode.changeset,
            mode.loading
          )}
        {mode.kind === 'stash' &&
          this.renderStashMode(mode.stash, mode.changeset, mode.loading)}
      </div>
    )
  }
}

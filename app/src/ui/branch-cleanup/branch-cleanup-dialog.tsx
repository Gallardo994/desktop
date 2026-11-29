import * as React from 'react'
import classNames from 'classnames'
import {
  deleteLocalBranches,
  getStaleBranches,
  IStaleBranch,
} from '../../lib/git/branch-cleanup'
import { subscribeBranchCleanup } from '../../lib/fork-actions'

interface IBranchCleanupOverlayProps {
  readonly repositoryPath: string | null
  readonly repositoryName: string | null
  readonly onRefreshRepository?: () => void
}

interface IBranchCleanupOverlayState {
  readonly isOpen: boolean
  readonly loading: boolean
  readonly deleting: boolean
  readonly error: string | null
  readonly branches: ReadonlyArray<IStaleBranch>
  readonly selected: ReadonlySet<string>
}

export class BranchCleanupOverlay extends React.Component<
  IBranchCleanupOverlayProps,
  IBranchCleanupOverlayState
> {
  private unsubscribe: (() => void) | null = null

  public constructor(props: IBranchCleanupOverlayProps) {
    super(props)
    this.state = {
      isOpen: false,
      loading: false,
      deleting: false,
      error: null,
      branches: [],
      selected: new Set<string>(),
    }
  }

  public componentDidMount(): void {
    this.unsubscribe = subscribeBranchCleanup(this.open)
    window.addEventListener('keydown', this.onKeyDown)
  }

  public componentWillUnmount(): void {
    this.unsubscribe?.()
    window.removeEventListener('keydown', this.onKeyDown)
  }

  private onKeyDown = (e: KeyboardEvent): void => {
    if (this.state.isOpen && e.key === 'Escape') {
      e.preventDefault()
      this.close()
    }
  }

  private open = async (): Promise<void> => {
    const repoPath = this.props.repositoryPath
    if (!repoPath) {
      return
    }

    this.setState({
      isOpen: true,
      loading: true,
      deleting: false,
      error: null,
      branches: [],
      selected: new Set<string>(),
    })

    try {
      const branches = await getStaleBranches(repoPath)
      const defaultSelected = new Set(
        branches.filter(b => b.reason === 'gone').map(b => b.name)
      )
      this.setState({
        branches,
        selected: defaultSelected,
        loading: false,
      })
    } catch (err) {
      this.setState({
        loading: false,
        error: err instanceof Error ? err.message : String(err),
      })
    }
  }

  private close = (): void => {
    this.setState({ isOpen: false, error: null })
  }

  private toggleBranch = (name: string): void => {
    this.setState(prev => {
      const next = new Set(prev.selected)
      if (next.has(name)) {
        next.delete(name)
      } else {
        next.add(name)
      }
      return { selected: next }
    })
  }

  private selectAll = (): void => {
    this.setState(prev => ({
      selected: new Set(prev.branches.map(b => b.name)),
    }))
  }

  private selectGone = (): void => {
    this.setState(prev => ({
      selected: new Set(
        prev.branches.filter(b => b.reason === 'gone').map(b => b.name)
      ),
    }))
  }

  private selectNone = (): void => {
    this.setState({ selected: new Set<string>() })
  }

  private onDeleteSelected = async (): Promise<void> => {
    const repoPath = this.props.repositoryPath
    const toDelete = Array.from(this.state.selected)
    if (!repoPath || toDelete.length === 0 || this.state.deleting) {
      return
    }

    this.setState({ deleting: true, error: null })
    try {
      await deleteLocalBranches(repoPath, toDelete)
      this.props.onRefreshRepository?.()
      this.close()
    } catch (err) {
      this.setState({
        deleting: false,
        error: err instanceof Error ? err.message : String(err),
      })
    }
  }

  public render() {
    const { isOpen, loading, deleting, error, branches, selected } = this.state
    if (!isOpen) {
      return null
    }

    return (
      <div className="fork-modal-overlay" onMouseDown={this.close}>
        <div
          className="fork-modal branch-cleanup-modal"
          onMouseDown={e => e.stopPropagation()}
        >
          <div className="fork-modal-header">
            <div className="fork-modal-title">
              <strong>Clean Up Stale Branches</strong>
              {this.props.repositoryName && ` — ${this.props.repositoryName}`}
            </div>
            <div className="fork-modal-controls">
              <button
                type="button"
                className="header-action-button"
                onClick={this.selectGone}
              >
                [gone]
              </button>
              <button
                type="button"
                className="header-action-button"
                onClick={this.selectAll}
              >
                All
              </button>
              <button
                type="button"
                className="header-action-button"
                onClick={this.selectNone}
              >
                None
              </button>
              <button
                type="button"
                className="header-action-button"
                onClick={this.close}
              >
                Close
              </button>
            </div>
          </div>

          {error && <div className="stashes-error">{error}</div>}

          <div className="branch-cleanup-body">
            {loading && (
              <div className="stashes-empty">Scanning local branches…</div>
            )}
            {!loading && branches.length === 0 && (
              <div className="stashes-empty">
                No [gone] or merged branches to clean up.
              </div>
            )}
            {!loading &&
              branches.map(branch => (
                <label key={branch.name} className="branch-cleanup-row">
                  <input
                    type="checkbox"
                    checked={selected.has(branch.name)}
                    disabled={deleting}
                    onChange={() => this.toggleBranch(branch.name)}
                  />
                  <span
                    className={classNames(
                      'branch-cleanup-badge',
                      branch.reason
                    )}
                  >
                    {branch.reason === 'gone' ? '[gone]' : 'merged'}
                  </span>
                  <span className="branch-cleanup-name" title={branch.name}>
                    {branch.name}
                  </span>
                  <span className="branch-cleanup-time">
                    {branch.lastCommitRelative}
                  </span>
                </label>
              ))}
          </div>

          <div className="fork-modal-footer">
            <span className="branch-cleanup-summary">
              {selected.size} of {branches.length} selected
            </span>
            <button
              type="button"
              className="header-action-button danger"
              disabled={selected.size === 0 || deleting}
              onClick={this.onDeleteSelected}
            >
              {deleting
                ? 'Deleting…'
                : `Delete ${selected.size} ${
                    selected.size === 1 ? 'branch' : 'branches'
                  }`}
            </button>
          </div>
        </div>
      </div>
    )
  }
}

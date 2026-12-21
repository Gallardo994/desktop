import * as React from 'react'
import classNames from 'classnames'
import { Repository } from '../../models/repository'
import { CloningRepository } from '../../models/cloning-repository'
import { Branch } from '../../models/branch'
import { TipState } from '../../models/tip'
import { Dispatcher } from '../dispatcher'
import { BottomTerminalTab } from '../bottom-terminal/bottom-terminal-panel'
import { writeClipboardText } from '../main-process-proxy'
import { FetchType } from '../../models/fetch'
import { PopupType } from '../../models/popup'
import { RepositorySectionTab } from '../../lib/app-state'
import {
  applyPatchFromFile,
  copyWorkingTreePatch,
  saveWorkingTreePatch,
} from '../../lib/git/patch-actions'
import {
  getGraphWorkspaceLayout,
  getHistoryFilesFloating,
  getHistoryFilesPosition,
  getSkipTrashOnDiscard,
  getUseGitStagingArea,
  requestBranchCleanup,
  requestCherryPickBySha,
  setGraphWorkspaceLayout,
  setHistoryFilesFloating,
  setHistoryFilesPosition,
  setSkipTrashOnDiscard,
  setUseGitStagingArea,
} from '../../lib/fork-actions'
import {
  getSidebarFloating,
  toggleSidebarFloating,
} from '../../lib/floating-sidebar'

export interface IQuickActionItem {
  readonly id: string
  readonly category: 'Action' | 'Repository' | 'Branch'
  readonly label: string
  readonly detail?: string
  readonly run: () => void
}

interface IQuickActionsPaletteProps {
  readonly repositories: ReadonlyArray<Repository | CloningRepository>
  readonly currentRepository: Repository | null
  readonly branches: ReadonlyArray<Branch>
  readonly currentBranchName: string | null
  readonly dispatcher: Dispatcher
  readonly onToggleTerminal: () => void
  readonly onOpenBottomTab: (tab: BottomTerminalTab) => void
  readonly onOpenInExternalEditor: () => void
  readonly onRevealRepository: () => void
  readonly extraActions?: ReadonlyArray<IQuickActionItem>
}

interface IQuickActionsPaletteState {
  readonly isOpen: boolean
  readonly query: string
  readonly selectedIndex: number
}

const DOUBLE_TAP_MS = 380

function matchesQuery(item: IQuickActionItem, needle: string): boolean {
  if (needle.length === 0) {
    return true
  }
  const haystack = `${item.category} ${item.label} ${item.detail ?? ''}`.toLowerCase()
  const terms = needle.split(/\s+/).filter(Boolean)
  return terms.every(t => haystack.includes(t))
}

export class QuickActionsPalette extends React.Component<
  IQuickActionsPaletteProps,
  IQuickActionsPaletteState
> {
  private inputRef = React.createRef<HTMLInputElement>()
  private listRef = React.createRef<HTMLDivElement>()
  private shiftDownAlone = false
  private lastShiftTapAt = 0

  public constructor(props: IQuickActionsPaletteProps) {
    super(props)
    this.state = {
      isOpen: false,
      query: '',
      selectedIndex: 0,
    }
  }

  public componentDidMount(): void {
    window.addEventListener('keydown', this.onWindowKeyDown, true)
    window.addEventListener('keyup', this.onWindowKeyUp, true)
    window.addEventListener('blur', this.resetShiftTap)
  }

  public componentWillUnmount(): void {
    window.removeEventListener('keydown', this.onWindowKeyDown, true)
    window.removeEventListener('keyup', this.onWindowKeyUp, true)
    window.removeEventListener('blur', this.resetShiftTap)
  }

  public open = (): void => {
    this.setState({ isOpen: true, query: '', selectedIndex: 0 }, () => {
      this.inputRef.current?.focus()
    })
  }

  public close = (): void => {
    this.setState({ isOpen: false, query: '', selectedIndex: 0 })
  }

  private resetShiftTap = (): void => {
    this.shiftDownAlone = false
    this.lastShiftTapAt = 0
  }

  private onWindowKeyDown = (e: KeyboardEvent): void => {
    if (e.key === 'Shift') {
      if (!e.repeat) {
        this.shiftDownAlone = !e.ctrlKey && !e.altKey && !e.metaKey
      }
      return
    }

    this.shiftDownAlone = false
    this.lastShiftTapAt = 0

    if (this.state.isOpen && e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      this.close()
    }
  }

  private onWindowKeyUp = (e: KeyboardEvent): void => {
    if (e.key !== 'Shift') {
      return
    }

    if (this.shiftDownAlone) {
      const now = Date.now()
      if (now - this.lastShiftTapAt <= DOUBLE_TAP_MS) {
        this.lastShiftTapAt = 0
        this.shiftDownAlone = false
        if (this.state.isOpen) {
          this.close()
        } else {
          this.open()
        }
        return
      }
      this.lastShiftTapAt = now
    }
    this.shiftDownAlone = false
  }

  private buildItems(): ReadonlyArray<IQuickActionItem> {
    const {
      repositories,
      currentRepository,
      branches,
      currentBranchName,
      dispatcher,
      onToggleTerminal,
      onOpenBottomTab,
      onOpenInExternalEditor,
      onRevealRepository,
      extraActions,
    } = this.props

    const items: IQuickActionItem[] = []

    if (currentRepository) {
      items.push(
        {
          id: 'action:fetch',
          category: 'Action',
          label: 'Fetch origin',
          detail: currentRepository.name,
          run: () =>
            dispatcher.fetch(currentRepository, FetchType.UserInitiatedTask),
        },
        {
          id: 'action:pull',
          category: 'Action',
          label: 'Pull origin',
          detail: currentBranchName ?? currentRepository.name,
          run: () => dispatcher.pull(currentRepository),
        },
        {
          id: 'action:push',
          category: 'Action',
          label: 'Push origin',
          detail: currentBranchName ?? currentRepository.name,
          run: () => dispatcher.push(currentRepository),
        },
        {
          id: 'action:force-push-with-lease',
          category: 'Action',
          label: 'Force push with lease',
          detail: currentBranchName ?? currentRepository.name,
          run: () => dispatcher.performForcePush(currentRepository),
        },
        {
          id: 'action:force-push',
          category: 'Action',
          label: 'Force push',
          detail: currentBranchName ?? currentRepository.name,
          run: () => dispatcher.performForcePush(currentRepository, true),
        },
        {
          id: 'action:refresh',
          category: 'Action',
          label: 'Refresh repository',
          detail: currentRepository.name,
          run: () => dispatcher.refreshRepository(currentRepository),
        },
        {
          id: 'action:create-branch',
          category: 'Action',
          label: 'Create new branch…',
          run: () =>
            dispatcher.showPopup({
              type: PopupType.CreateBranch,
              repository: currentRepository,
            }),
        },
        {
          id: 'action:changes-tab',
          category: 'Action',
          label: 'Go to Changes',
          run: () =>
            dispatcher.changeRepositorySection(
              currentRepository,
              RepositorySectionTab.Changes
            ),
        },
        {
          id: 'action:history-tab',
          category: 'Action',
          label: 'Go to History',
          run: () =>
            dispatcher.changeRepositorySection(
              currentRepository,
              RepositorySectionTab.History
            ),
        },
        {
          id: 'action:open-editor',
          category: 'Action',
          label: 'Open in External Editor',
          run: onOpenInExternalEditor,
        },
        {
          id: 'action:reveal-finder',
          category: 'Action',
          label: 'Show in Finder',
          run: onRevealRepository,
        },
        {
          id: 'action:copy-working-patch',
          category: 'Action',
          label: 'Copy working tree diff as patch',
          run: () =>
            copyWorkingTreePatch(currentRepository.path).catch(err =>
              dispatcher.postError(err)
            ),
        },
        {
          id: 'action:save-working-patch',
          category: 'Action',
          label: 'Save working tree diff as .patch…',
          run: () =>
            saveWorkingTreePatch(
              currentRepository.path,
              currentRepository.name
            ).catch(err => dispatcher.postError(err)),
        },
        {
          id: 'action:apply-patch',
          category: 'Action',
          label: 'Apply .patch file…',
          run: () =>
            applyPatchFromFile(currentRepository.path)
              .then(applied => {
                if (applied) {
                  dispatcher.refreshRepository(currentRepository)
                }
              })
              .catch(err => dispatcher.postError(err)),
        },
        {
          id: 'action:cherry-pick-by-sha',
          category: 'Action',
          label: 'Cherry-pick commit by SHA…',
          detail: currentBranchName ? `into ${currentBranchName}` : undefined,
          run: requestCherryPickBySha,
        },
        {
          id: 'action:branch-cleanup',
          category: 'Action',
          label: 'Clean up stale / [gone] branches…',
          run: requestBranchCleanup,
        }
      )

      if (currentBranchName) {
        items.push({
          id: 'action:copy-branch',
          category: 'Action',
          label: 'Copy current branch name',
          detail: currentBranchName,
          run: () => writeClipboardText(currentBranchName),
        })
      }
    }

    items.push(
      {
        id: 'action:toggle-terminal',
        category: 'Action',
        label: 'Toggle bottom drawer',
        detail: 'Ctrl+`',
        run: onToggleTerminal,
      },
      {
        id: 'action:tab-terminal',
        category: 'Action',
        label: 'Open Terminal tab',
        run: () => onOpenBottomTab('terminal'),
      },
      {
        id: 'action:tab-commands',
        category: 'Action',
        label: 'Open Git Commands log',
        run: () => onOpenBottomTab('commands'),
      },
      {
        id: 'action:tab-stashes',
        category: 'Action',
        label: 'Open Stashes manager',
        run: () => onOpenBottomTab('stashes'),
      },
      {
        id: 'action:tab-reflog',
        category: 'Action',
        label: 'Open Reflog viewer',
        run: () => onOpenBottomTab('reflog'),
      },
      {
        id: 'action:toggle-skip-trash',
        category: 'Action',
        label: getSkipTrashOnDiscard()
          ? 'Disable Skip Trash on Discard'
          : 'Enable Skip Trash on Discard',
        detail: getSkipTrashOnDiscard()
          ? 'Currently skipping Trash'
          : 'Currently moving to Trash',
        run: () => setSkipTrashOnDiscard(!getSkipTrashOnDiscard()),
      },
      {
        id: 'action:toggle-graph-workspace-layout',
        category: 'Action',
        label: getGraphWorkspaceLayout()
          ? 'Switch to Classic Layout'
          : 'Switch to 3-Column Graph Workspace Layout',
        detail: getGraphWorkspaceLayout()
          ? 'Currently using 3-column refs + graph + staging layout'
          : 'Currently using classic layout (default)',
        run: () => setGraphWorkspaceLayout(!getGraphWorkspaceLayout()),
      },
      {
        id: 'action:toggle-git-staging',
        category: 'Action',
        label: getUseGitStagingArea()
          ? 'Disable Git Staging Area for Changes'
          : 'Enable Git Staging Area for Changes',
        detail: getUseGitStagingArea()
          ? 'Checkboxes sync with Git index'
          : 'Checkboxes are visual-only (default)',
        run: () => setUseGitStagingArea(!getUseGitStagingArea()),
      },
      {
        id: 'action:toggle-history-files-floating',
        category: 'Action',
        label: getHistoryFilesFloating()
          ? 'Switch History File List to Fixed Mode'
          : 'Switch History File List to Floating Mode',
        detail: getHistoryFilesFloating()
          ? 'Currently floating icon rail (expands on hover)'
          : 'Currently pinned side panel',
        run: () => setHistoryFilesFloating(!getHistoryFilesFloating()),
      },
      {
        id: 'action:toggle-history-files-position',
        category: 'Action',
        label:
          getHistoryFilesPosition() === 'right'
            ? 'Move History File List to Left'
            : 'Move History File List to Right',
        detail:
          getHistoryFilesPosition() === 'right'
            ? 'Currently docked on the right side of the diff'
            : 'Currently docked on the left side of the diff (default)',
        run: () =>
          setHistoryFilesPosition(
            getHistoryFilesPosition() === 'right' ? 'left' : 'right'
          ),
      },
      {
        id: 'action:toggle-sidebar-floating',
        category: 'Action',
        label: getSidebarFloating()
          ? 'Switch Left Sidebar to Fixed Mode'
          : 'Switch Left Sidebar to Floating Mode',
        detail: getSidebarFloating()
          ? 'Currently floating icon rail (expands on hover)'
          : 'Currently pinned left sidebar',
        run: () => toggleSidebarFloating(),
      }
    )

    if (extraActions) {
      items.push(...extraActions)
    }

    if (currentRepository) {
      for (const branch of branches) {
        if (branch.name === currentBranchName) {
          continue
        }
        items.push({
          id: `branch:${branch.name}`,
          category: 'Branch',
          label: `Checkout ${branch.name}`,
          detail: branch.upstream ?? undefined,
          run: () => dispatcher.checkoutBranch(currentRepository, branch),
        })
      }
    }

    for (const repo of repositories) {
      if (repo instanceof Repository) {
        if (currentRepository && repo.id === currentRepository.id) {
          continue
        }
        items.push({
          id: `repo:${repo.id}`,
          category: 'Repository',
          label: `Switch to ${repo.name}`,
          detail: repo.path,
          run: () => dispatcher.selectRepository(repo),
        })
      }
    }

    return items
  }

  private onInputKeyDown = (
    e: React.KeyboardEvent<HTMLInputElement>,
    filtered: ReadonlyArray<IQuickActionItem>
  ): void => {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      if (filtered.length > 0) {
        this.setState(prev => ({
          selectedIndex: (prev.selectedIndex + 1) % filtered.length,
        }))
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      if (filtered.length > 0) {
        this.setState(prev => ({
          selectedIndex:
            (prev.selectedIndex - 1 + filtered.length) % filtered.length,
        }))
      }
    } else if (e.key === 'Enter') {
      e.preventDefault()
      const item = filtered[this.state.selectedIndex]
      if (item) {
        this.executeItem(item)
      }
    } else if (e.key === 'Escape') {
      e.preventDefault()
      this.close()
    }
  }

  private executeItem = (item: IQuickActionItem): void => {
    this.close()
    item.run()
  }

  public render() {
    if (!this.state.isOpen) {
      return null
    }

    const trimmedQuery = this.state.query.trim()
    const actionsOnly = trimmedQuery.startsWith('>')
    const needle = (
      actionsOnly ? trimmedQuery.slice(1).trim() : trimmedQuery
    ).toLowerCase()
    const filtered = this.buildItems()
      .filter(
        item =>
          (!actionsOnly || item.category === 'Action') &&
          matchesQuery(item, needle)
      )
      .slice(0, 60)

    const clampedIndex = Math.min(
      this.state.selectedIndex,
      Math.max(0, filtered.length - 1)
    )

    return (
      <div className="quick-actions-overlay" onMouseDown={this.close}>
        <div
          className="quick-actions-modal"
          onMouseDown={e => e.stopPropagation()}
        >
          <div className="quick-actions-input-row">
            <input
              ref={this.inputRef}
              type="text"
              className="quick-actions-input"
              placeholder="Quick Actions… (action, branch, repo — prefix > for actions only)"
              value={this.state.query}
              onChange={e =>
                this.setState({ query: e.target.value, selectedIndex: 0 })
              }
              onKeyDown={e => this.onInputKeyDown(e, filtered)}
            />
            <span className="quick-actions-hint">⇧⇧</span>
          </div>

          <div className="quick-actions-list" ref={this.listRef}>
            {filtered.length === 0 ? (
              <div className="quick-actions-empty">No matching actions</div>
            ) : (
              filtered.map((item, idx) => (
                <div
                  key={item.id}
                  className={classNames('quick-actions-item', {
                    selected: idx === clampedIndex,
                  })}
                  onMouseEnter={() => this.setState({ selectedIndex: idx })}
                  onClick={() => this.executeItem(item)}
                >
                  <span
                    className={classNames(
                      'quick-actions-badge',
                      item.category.toLowerCase()
                    )}
                  >
                    {item.category}
                  </span>
                  <span className="quick-actions-label">{item.label}</span>
                  {item.detail && (
                    <span className="quick-actions-detail" title={item.detail}>
                      {item.detail}
                    </span>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    )
  }
}

export function getBranchNameFromTip(tip: {
  readonly kind: TipState
  readonly branch?: Branch
}): string | null {
  return tip.kind === TipState.Valid && tip.branch ? tip.branch.name : null
}

import * as React from 'react'
import { isAssistedCommitRepositoryLocked } from '../../models/assisted-commit-run'
import { isRepositoryAffectedByAssistedCommit } from '../../lib/git/repository-operation'
import { Dispatcher } from '../dispatcher'
import * as octicons from '../octicons/octicons.generated'
import { Octicon, OcticonSymbol, syncClockwise } from '../octicons'
import {
  isRepositoryWithGitHubRepository,
  Repository,
} from '../../models/repository'
import { Resizable } from '../resizable'
import { TipState } from '../../models/tip'
import { ToolbarDropdown, DropdownState } from './dropdown'
import {
  FoldoutType,
  IConstrainedValue,
  IRepositoryState,
  isRebaseConflictState,
} from '../../lib/app-state'
import { BranchesContainer, PullRequestBadge } from '../branches'
import { assertNever } from '../../lib/fatal-error'
import { BranchesTab } from '../../models/branches-tab'
import { PullRequest } from '../../models/pull-request'
import classNames from 'classnames'
import { dragAndDropManager } from '../../lib/drag-and-drop-manager'
import { DragType } from '../../models/drag-drop'
import { CICheckRunPopover } from '../check-runs/ci-check-run-popover'
import { TooltipDirection, TooltipTarget } from '../lib/tooltip'
import { TooltippedContent } from '../lib/tooltipped-content'
import { IMenuItem } from '../../lib/menu-item'
import {
  clearRecordedBaseBranch,
  getBaseBranchStatusResult,
  IBaseBranchStatus,
  setNoRecordedBaseBranch,
  setRecordedBaseBranch,
} from '../../lib/git/base-branch-status'
import { BranchType, Branch } from '../../models/branch'
import { PopupType } from '../../models/popup'
import { generateBranchContextMenuItems } from '../branches/branch-list-item-context-menu'
import { showContextualMenu } from '../../lib/menu-item'
import { Emoji } from '../../lib/emoji'

interface IBranchDropdownProps {
  readonly dispatcher: Dispatcher

  /** The currently selected repository. */
  readonly repository: Repository

  /** The current repository state as derived from AppState */
  readonly repositoryState: IRepositoryState

  /** The width of the resizable branch dropdown button, as derived from AppState. */
  readonly branchDropdownWidth: IConstrainedValue

  /** Whether or not the branch dropdown is currently open */
  readonly isOpen: boolean

  /**
   * An event handler for when the drop down is opened, or closed, by a pointer
   * event or by pressing the space or enter key while focused.
   *
   * @param state    - The new state of the drop down
   */
  readonly onDropDownStateChanged: (state: DropdownState) => void

  /** The currently selected tab. */
  readonly selectedTab: BranchesTab

  /** The open pull requests in the repository. */
  readonly pullRequests: ReadonlyArray<PullRequest>

  /** The pull request associated with the current branch. */
  readonly currentPullRequest: PullRequest | null

  /** Are we currently loading pull requests? */
  readonly isLoadingPullRequests: boolean

  /** Whether this component should show its onboarding tutorial nudge arrow */
  readonly shouldNudge: boolean

  readonly showCIStatusPopover: boolean

  /** Map from the emoji shortcut (e.g., :+1:) to the image's local path. */
  readonly emoji: Map<string, Emoji>

  /** Whether the dropdown will trap focus or not. Defaults to true.
   *
   * Example of usage: If a dropdown is open and then a dialog subsequently, the
   * focus trap logic will stop propagation of the focus event to the dialog.
   * Thus, we want to disable this when dialogs are open since they will be
   * using the dialog focus management.
   */
  readonly enableFocusTrap: boolean

  readonly underlineLinks: boolean
}

interface IBranchDropdownState {
  readonly baseBranchStatus: IBaseBranchStatus | null
  readonly isBaseBranchNone: boolean
}

/**
 * A drop down for selecting the currently checked out branch.
 */
export class BranchDropdown extends React.Component<
  IBranchDropdownProps,
  IBranchDropdownState
> {
  private badgeRef: HTMLElement | null = null
  private isMountedFlag = false
  private baseStatusRequestId = 0
  private lastBaseStatusKey: string | null = null

  public constructor(props: IBranchDropdownProps) {
    super(props)
    this.state = { baseBranchStatus: null, isBaseBranchNone: false }
  }

  public componentDidMount() {
    this.isMountedFlag = true
    this.refreshBaseBranchStatus()
  }

  public componentDidUpdate() {
    this.refreshBaseBranchStatus()
  }

  public componentWillUnmount() {
    this.isMountedFlag = false
  }

  private getBaseStatusKey(): string | null {
    const { repository, repositoryState, currentPullRequest } = this.props
    const { tip, defaultBranch, allBranches } = repositoryState.branchesState
    if (tip.kind !== TipState.Valid) {
      return null
    }
    const branchTips = allBranches
      .map(b => `${b.name}:${b.tip.sha}`)
      .join('|')
    return [
      repository.path,
      tip.branch.name,
      tip.branch.tip.sha,
      defaultBranch?.name ?? '',
      defaultBranch?.tip.sha ?? '',
      currentPullRequest?.base.ref ?? '',
      branchTips,
    ].join('\0')
  }

  private refreshBaseBranchStatus(force = false) {
    const key = this.getBaseStatusKey()
    if (!force && key === this.lastBaseStatusKey) {
      return
    }
    this.lastBaseStatusKey = key

    const requestId = ++this.baseStatusRequestId
    const { repository, repositoryState, currentPullRequest } = this.props
    const { tip, defaultBranch } = repositoryState.branchesState

    if (tip.kind !== TipState.Valid || key === null) {
      if (this.state.baseBranchStatus !== null || this.state.isBaseBranchNone) {
        this.setState({ baseBranchStatus: null, isBaseBranchNone: false })
      }
      return
    }

    getBaseBranchStatusResult(
      repository,
      tip.branch,
      defaultBranch,
      currentPullRequest
    )
      .then(({ status, isNone }) => {
        if (this.isMountedFlag && this.baseStatusRequestId === requestId) {
          this.setState({ baseBranchStatus: status, isBaseBranchNone: isNone })
        }
      })
      .catch(() => {
        if (this.isMountedFlag && this.baseStatusRequestId === requestId) {
          this.setState({ baseBranchStatus: null, isBaseBranchNone: false })
        }
      })
  }

  private renderBranchFoldout = (): JSX.Element | null => {
    const repositoryState = this.props.repositoryState
    if (
      isAssistedCommitRepositoryLocked(
        repositoryState.changesState.assistedCommit
      ) ||
      isRepositoryAffectedByAssistedCommit(this.props.repository.path)
    ) {
      return null
    }
    const branchesState = repositoryState.branchesState

    const tip = repositoryState.branchesState.tip
    const currentBranch = tip.kind === TipState.Valid ? tip.branch : null
    return (
      <BranchesContainer
        allBranches={branchesState.allBranches}
        recentBranches={branchesState.recentBranches}
        currentBranch={currentBranch}
        defaultBranch={branchesState.defaultBranch}
        dispatcher={this.props.dispatcher}
        repository={this.props.repository}
        selectedTab={this.props.selectedTab}
        pullRequests={this.props.pullRequests}
        currentPullRequest={this.props.currentPullRequest}
        isLoadingPullRequests={this.props.isLoadingPullRequests}
        emoji={this.props.emoji}
        onDeleteBranch={this.onDeleteBranch}
        onRenameBranch={this.onRenameBranch}
        onCheckoutInNewWorktree={this.onCheckoutInNewWorktree}
        onCheckoutPRInNewWorktree={this.onCheckoutPRInNewWorktree}
        underlineLinks={this.props.underlineLinks}
      />
    )
  }

  private onDropDownStateChanged = (state: DropdownState) => {
    // Don't allow opening the drop down when checkout is in progress
    if (
      state === 'open' &&
      (this.props.repositoryState.checkoutProgress ||
        isAssistedCommitRepositoryLocked(
          this.props.repositoryState.changesState.assistedCommit
        ) ||
        isRepositoryAffectedByAssistedCommit(this.props.repository.path))
    ) {
      return
    }

    if (this.props.showCIStatusPopover) {
      this.closePopover()
    }

    this.props.onDropDownStateChanged(state)
  }

  public render() {
    const { repositoryState, enableFocusTrap } = this.props
    const { branchesState, checkoutProgress, changesState } = repositoryState
    const { tip } = branchesState
    const { conflictState } = changesState

    const tipKind = tip.kind

    let icon: OcticonSymbol = octicons.gitBranch
    let iconClassName: string | undefined = undefined
    let title: string
    let description: string | JSX.Element = __DARWIN__
      ? 'Current Branch'
      : 'Current branch'
    let canOpen = true
    let disabled =
      isAssistedCommitRepositoryLocked(changesState.assistedCommit) ||
      isRepositoryAffectedByAssistedCommit(this.props.repository.path)
    let tooltip: string

    if (this.props.currentPullRequest) {
      icon = octicons.gitPullRequest
    }

    if (tip.kind === TipState.Unknown) {
      // TODO: this is bad and I feel bad
      return null
    } else if (tip.kind === TipState.Unborn) {
      title = tip.ref
      tooltip = `Current branch is ${tip.ref}`
      canOpen = branchesState.allBranches.some(
        b => !b.isDesktopForkRemoteBranch
      )
    } else if (tip.kind === TipState.Detached) {
      title = `On ${tip.currentSha.substring(0, 7)}`
      tooltip = 'Currently on a detached HEAD'
      icon = octicons.gitCommit
      description = 'Detached HEAD'
    } else if (tip.kind === TipState.Valid) {
      title = tooltip = tip.branch.name
      if (this.state.baseBranchStatus !== null) {
        description = (
          <span className="branch-description-with-base">
            <span>{__DARWIN__ ? 'Current Branch' : 'Current branch'}</span>
            <span className="base-branch-origin-label">
              {` · from ${this.state.baseBranchStatus.baseRefName}`}
            </span>
          </span>
        )
      }
    } else {
      return assertNever(tip, `Unknown tip state: ${tipKind}`)
    }

    let progressValue: number | undefined = undefined

    if (checkoutProgress) {
      title = checkoutProgress.target
      description = checkoutProgress.description

      if (checkoutProgress.value > 0) {
        const friendlyProgress = Math.round(checkoutProgress.value * 100)
        description = `${description} (${friendlyProgress}%)`
      }

      tooltip = `Checking out ${checkoutProgress.target}`
      progressValue = checkoutProgress.value
      icon = syncClockwise
      iconClassName = 'spin'
      canOpen = false
    } else if (conflictState !== null && isRebaseConflictState(conflictState)) {
      title = conflictState.targetBranch
      description = 'Rebasing branch'
      icon = octicons.gitBranch
      canOpen = false
      disabled = true
      tooltip = `Rebasing ${conflictState.targetBranch}`
    }

    const isOpen = this.props.isOpen
    const currentState: DropdownState =
      isOpen && canOpen && !disabled ? 'open' : 'closed'
    const buttonClassName = classNames('branch-toolbar-button', 'nudge-arrow', {
      'nudge-arrow-up': this.props.shouldNudge,
    })

    // Properties to override the default foldout style for the branch dropdown.
    // The min width of the foldout is different from `branchDropdownWidth.min`
    // because the branches list foldout min width we want set to 365px instead.
    const foldoutStyleOverrides: React.CSSProperties = {
      width: this.props.branchDropdownWidth.value,
      maxWidth: this.props.branchDropdownWidth.max,
      minWidth: 365,
    }

    return (
      <>
        <Resizable
          width={this.props.branchDropdownWidth.value}
          onReset={this.onReset}
          onResize={this.onResize}
          maximumWidth={this.props.branchDropdownWidth.max}
          minimumWidth={this.props.branchDropdownWidth.min}
          description="Current branch dropdown button"
        >
          <ToolbarDropdown
            className="branch-button"
            icon={icon}
            iconClassName={iconClassName}
            title={title}
            description={description}
            foldoutStyleOverrides={foldoutStyleOverrides}
            onContextMenu={this.onBranchToolbarButtonContextMenu}
            tooltip={isOpen ? undefined : tooltip}
            onDropdownStateChanged={this.onDropDownStateChanged}
            dropdownContentRenderer={this.renderBranchFoldout}
            dropdownState={currentState}
            disabled={disabled}
            showDisclosureArrow={canOpen}
            progressValue={progressValue}
            buttonClassName={buttonClassName}
            onMouseEnter={this.onMouseEnter}
            onlyShowTooltipWhenOverflowed={true}
            isOverflowed={isDescriptionOverflowed}
            enableFocusTrap={enableFocusTrap}
          >
            {this.renderBaseBranchStatus()}
            {this.renderPullRequestInfo()}
          </ToolbarDropdown>
          {this.props.showCIStatusPopover && this.renderPopover()}
        </Resizable>
      </>
    )
  }

  private onResize = (width: number) => {
    this.props.dispatcher.setBranchDropdownWidth(width)
  }

  private onReset = () => {
    this.props.dispatcher.resetBranchDropdownWidth()
  }

  /**
   * Method to capture when the mouse is over the branch dropdown button.
   *
   * We currently only use this in conjunction with dragging cherry picks so
   * that we can open the branch menu when dragging a commit over it.
   */
  private onMouseEnter = (): void => {
    if (dragAndDropManager.isDragOfTypeInProgress(DragType.Commit)) {
      dragAndDropManager.emitEnterDragZone('branch-button')
      this.props.dispatcher.showFoldout({ type: FoldoutType.Branch })
    }
  }

  private onBranchToolbarButtonContextMenu = (
    event: React.MouseEvent<HTMLButtonElement>
  ): void => {
    event.preventDefault()

    const { tip } = this.props.repositoryState.branchesState

    if (tip.kind !== TipState.Valid) {
      return
    }

    const { branch } = tip

    const items = generateBranchContextMenuItems({
      branch,
      onRenameBranch: this.onRenameBranch,
      onViewBranchOnGitHub:
        isRepositoryWithGitHubRepository(this.props.repository) &&
        tip.branch.upstreamRemoteName
          ? this.onViewBranchOnGitHub
          : undefined,
      onViewPullRequestOnGitHub: this.props.currentPullRequest
        ? this.onViewPullRequestOnGithub
        : undefined,
      onDeleteBranch: this.onDeleteBranch,
    })

    const baseBranchSubmenu = this.buildBaseBranchMenuItems(branch)
    if (baseBranchSubmenu.length > 0) {
      const currentBase = this.state.baseBranchStatus?.baseRefName
      const baseBranchLabel = currentBase
        ? `Base Branch (${currentBase})`
        : this.state.isBaseBranchNone
        ? 'Base Branch (None)'
        : 'Set Base Branch'
      items.push(
        { type: 'separator' },
        {
          label: baseBranchLabel,
          submenu: baseBranchSubmenu,
        }
      )
    }

    showContextualMenu(items)
  }

  private buildBaseBranchMenuItems(currentBranch: Branch): IMenuItem[] {
    const { repository, repositoryState } = this.props
    const { allBranches, defaultBranch } = repositoryState.branchesState
    const { baseBranchStatus: status, isBaseBranchNone } = this.state

    const seen = new Set<string>()
    const candidateNames: string[] = []

    const addCandidate = (name: string) => {
      if (
        !name ||
        name === currentBranch.name ||
        name === currentBranch.upstreamWithoutRemote ||
        seen.has(name)
      ) {
        return
      }
      seen.add(name)
      candidateNames.push(name)
    }

    if (defaultBranch !== null) {
      addCandidate(defaultBranch.nameWithoutRemote)
    }

    for (const branch of allBranches) {
      if (branch.isDesktopForkRemoteBranch) {
        continue
      }
      addCandidate(branch.nameWithoutRemote)
      if (candidateNames.length >= 25) {
        break
      }
    }

    if (candidateNames.length === 0 && !isBaseBranchNone) {
      return []
    }

    const submenu: IMenuItem[] = [
      {
        label:
          status && !status.isRecorded
            ? `Auto-detect (${status.baseRefName})`
            : 'Auto-detect',
        type: 'checkbox',
        checked: !isBaseBranchNone && !status?.isRecorded,
        action: () => {
          void clearRecordedBaseBranch(repository, currentBranch.name).then(
            () => this.refreshBaseBranchStatus(true)
          )
        },
      },
      {
        label: 'None',
        type: 'checkbox',
        checked: isBaseBranchNone,
        action: () => {
          void setNoRecordedBaseBranch(repository, currentBranch.name).then(
            () => this.refreshBaseBranchStatus(true)
          )
        },
      },
    ]

    if (candidateNames.length > 0) {
      submenu.push({ type: 'separator' })
    }

    for (const name of candidateNames) {
      submenu.push({
        label: name,
        type: 'checkbox',
        checked: Boolean(status?.isRecorded && status.baseBranchName === name),
        action: () => {
          void setRecordedBaseBranch(repository, currentBranch.name, name).then(
            () => this.refreshBaseBranchStatus(true)
          )
        },
      })
    }

    return submenu
  }

  private getBranchWithName(branchName: string): Branch | undefined {
    return this.props.repositoryState.branchesState.allBranches.find(
      branch => branch.name === branchName
    )
  }

  private onRenameBranch = (branchName: string) => {
    const branch = this.getBranchWithName(branchName)

    if (branch === undefined) {
      return
    }

    this.props.dispatcher.showPopup({
      type: PopupType.RenameBranch,
      repository: this.props.repository,
      branch,
    })
  }

  private onViewBranchOnGitHub = () => {
    const tip = this.props.repositoryState.branchesState.tip
    const gitHubRepository = this.props.repository.gitHubRepository

    if (tip.kind !== TipState.Valid) {
      return
    }

    if (!gitHubRepository || gitHubRepository.htmlURL === null) {
      return
    }

    if (!tip.branch.upstreamWithoutRemote) {
      return
    }

    const url = `${gitHubRepository.htmlURL}/tree/${encodeURIComponent(
      tip.branch.upstreamWithoutRemote
    )}`

    this.props.dispatcher.openInBrowser(url)
  }

  private onViewPullRequestOnGithub = () => {
    const pr = this.props.currentPullRequest

    if (pr === null) {
      return
    }

    this.props.dispatcher.showPullRequestByPR(pr)
  }

  private onDeleteBranch = async (branchName: string) => {
    const branch = this.getBranchWithName(branchName)
    const { dispatcher, repository } = this.props

    if (branch === undefined) {
      return
    }

    if (branch.type === BranchType.Remote) {
      dispatcher.showPopup({
        type: PopupType.DeleteRemoteBranch,
        repository,
        branch,
      })
      return
    }

    const aheadBehind = await dispatcher.getBranchAheadBehind(
      repository,
      branch
    )
    dispatcher.showPopup({
      type: PopupType.DeleteBranch,
      repository,
      branch,
      existsOnRemote: aheadBehind !== null,
    })
  }

  private onCheckoutInNewWorktree = (branch: Branch) => {
    this.props.dispatcher.closeFoldout(FoldoutType.Branch)
    this.props.dispatcher.showPopup({
      type: PopupType.AddWorktree,
      repository: this.props.repository,
      initialBranchName: branch.name,
      initialWorktreeName: `${this.props.repository.name}-${branch.nameWithoutRemote}`,
    })
  }

  private onCheckoutPRInNewWorktree = (pullRequest: PullRequest) => {
    this.props.dispatcher.closeFoldout(FoldoutType.Branch)
    this.props.dispatcher.showPopup({
      type: PopupType.AddWorktree,
      repository: this.props.repository,
      initialBranchName: pullRequest.head.ref,
      initialWorktreeName: `${this.props.repository.name}-${pullRequest.pullRequestNumber}`,
    })
  }

  private onBadgeClick = () => {
    this.props.dispatcher.closeFoldout(FoldoutType.Branch)

    if (this.props.showCIStatusPopover) {
      this.closePopover()
      return
    }

    this.openPopover()
  }

  private openPopover = () => {
    this.props.dispatcher.setShowCIStatusPopover(true)
  }

  private closePopover = (event?: MouseEvent) => {
    if (event === undefined) {
      this.props.dispatcher.setShowCIStatusPopover(false)
      return
    }

    const { target } = event
    const prBadgeElem = document.getElementById('pr-badge')
    const rerunDialog = document.getElementById('rerun-check-runs')
    if (
      target !== null &&
      target instanceof Node &&
      ((prBadgeElem !== null && prBadgeElem.contains(target)) ||
        (rerunDialog !== null && rerunDialog.contains(target)))
    ) {
      return
    }

    this.props.dispatcher.setShowCIStatusPopover(false)
  }

  private renderPopover() {
    const pr = this.props.currentPullRequest
    const { tip } = this.props.repositoryState.branchesState
    // This is used for retrieving the PR's action check runs (if exist). For
    // forked repo PRs, we must use the upstreamWithoutRemote as we make are own
    // temporary branch in Desktop for these that doesn't exist remotely (and
    // thus doesn't exist in action's world). The upstreamWIthoutRemote will
    // match a non forked PR. It _should_ only be null for a local branch..
    // which _should_ not happen in this context. But, worst case, the user
    // simply won't be able to retreive action steps and will get check run list
    // items that are given for non-action checks.
    const currentBranchName =
      tip.kind === TipState.Valid
        ? tip.branch.upstreamWithoutRemote ?? tip.branch.name
        : ''

    if (pr === null) {
      return null
    }

    return (
      <CICheckRunPopover
        prNumber={pr.pullRequestNumber}
        dispatcher={this.props.dispatcher}
        repository={pr.base.gitHubRepository}
        localRepository={this.props.repository}
        branchName={currentBranchName}
        anchor={this.badgeRef}
        closePopover={this.closePopover}
      />
    )
  }

  private onBadgeRef = (ref: HTMLButtonElement | null) => {
    this.badgeRef = ref
  }

  private renderBaseBranchStatus() {
    const { checkoutProgress, changesState } = this.props.repositoryState
    if (
      checkoutProgress ||
      (changesState.conflictState !== null &&
        isRebaseConflictState(changesState.conflictState))
    ) {
      return null
    }

    const status = this.state.baseBranchStatus
    if (status === null) {
      return null
    }

    const { behind, ahead, baseRefName, conflictCount, conflictedFiles } =
      status
    const isUpToDate = behind === 0
    const hasConflicts = behind > 0 && conflictCount > 0
    const maxListed = 8
    const shownFiles = conflictedFiles.slice(0, maxListed)
    const extraCount = conflictedFiles.length - shownFiles.length

    const tooltip = (
      <div className="base-branch-status-tooltip">
        <div className="base-branch-tooltip-summary">
          {isUpToDate ? (
            <>
              Up to date with <strong>{baseRefName}</strong>
              {ahead > 0 &&
                ` (${ahead} ${ahead === 1 ? 'commit' : 'commits'} ahead)`}
            </>
          ) : (
            <>
              {behind} {behind === 1 ? 'commit' : 'commits'} behind{' '}
              <strong>{baseRefName}</strong>
            </>
          )}
        </div>
        {hasConflicts ? (
          <div className="base-branch-tooltip-conflicts">
            <div className="base-branch-tooltip-conflict-heading">
              Potential merge {conflictCount === 1 ? 'conflict' : 'conflicts'}{' '}
              in {conflictCount} {conflictCount === 1 ? 'file' : 'files'}:
            </div>
            <ul>
              {shownFiles.map(file => (
                <li key={file}>{file}</li>
              ))}
              {extraCount > 0 && <li>…and {extraCount} more</li>}
            </ul>
          </div>
        ) : !isUpToDate ? (
          <div className="base-branch-tooltip-clean">
            No merge conflicts detected
          </div>
        ) : null}
        <div className="base-branch-tooltip-hint">
          Right-click to change base branch
        </div>
      </div>
    )

    return (
      <TooltippedContent
        tooltip={tooltip}
        direction={TooltipDirection.SOUTH}
        className={classNames('base-branch-status-pill', {
          'up-to-date': isUpToDate,
          'has-conflicts': hasConflicts,
        })}
        tooltipClassName="base-branch-status-tooltip-container"
      >
        {isUpToDate ? (
          <span className="base-branch-up-to-date">
            <Octicon symbol={octicons.check} />
          </span>
        ) : (
          <>
            <span className="base-branch-behind">
              <Octicon symbol={octicons.arrowDown} />
              <span>{behind}</span>
            </span>
            {hasConflicts && (
              <span className="base-branch-conflict">
                <Octicon symbol={octicons.alert} />
                <span>{conflictCount}</span>
              </span>
            )}
          </>
        )}
      </TooltippedContent>
    )
  }

  private renderPullRequestInfo() {
    const pr = this.props.currentPullRequest

    if (pr === null) {
      return null
    }

    return (
      <PullRequestBadge
        number={pr.pullRequestNumber}
        dispatcher={this.props.dispatcher}
        repository={pr.base.gitHubRepository}
        localRepository={this.props.repository}
        onBadgeRef={this.onBadgeRef}
        onBadgeClick={this.onBadgeClick}
        showCIStatusPopover={this.props.showCIStatusPopover}
      />
    )
  }
}

const isDescriptionOverflowed = (target: TooltipTarget) => {
  const elem = target.querySelector('.title') ?? target
  return elem.scrollWidth > elem.clientWidth
}

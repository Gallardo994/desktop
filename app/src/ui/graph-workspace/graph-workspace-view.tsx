import * as React from 'react'
import { Repository } from '../../models/repository'
import { Commit, CommitOneLine } from '../../models/commit'
import { TipState } from '../../models/tip'
import { BranchType } from '../../models/branch'
import { ImageDiffType } from '../../models/diff'
import { CommittedFileChange } from '../../models/status'
import { PopupType } from '../../models/popup'
import { IRepositoryState } from '../../lib/app-state'
import { Dispatcher } from '../dispatcher'
import { IChangesetData, getChangedFiles } from '../../lib/git/log'
import { getCommitDiff } from '../../lib/git/diff'
import { createCommit } from '../../lib/git/commit'
import {
  computeCommitGraph,
  ICommitGraphRow,
} from '../../lib/git/commit-graph'
import {
  applyOrPopStash,
  checkoutRefByName,
  createStashFromWip,
  discardWipUnstagedFile,
  getAllBranchesGraph,
  getAllRefsSummary,
  getGraphWorkspaceWipFileDiff,
  getGraphWorkspaceWipStatus,
  getStashFileDiff,
  getStashFilesSummary,
  IGraphWorkspaceCommitEntry,
  IGraphWorkspaceRefTreeData,
  IGraphWorkspaceWipFile,
  IGraphWorkspaceWipStatus,
  ILocalBranchRef,
  IRemoteBranchRef,
  IStashRef,
  ITagRef,
  mergeRefIntoCurrent,
  rebaseCurrentOntoRef,
  stageAllWipFiles,
  stageWipFile,
  unstageAllWipFiles,
  unstageWipFile,
} from '../../lib/git/graph-workspace'
import { LeftRefsPanel } from './left-refs-panel'
import { ActiveCenterDiff, CenterGraphPane } from './center-graph-pane'
import { InspectorMode, RightInspectorPanel } from './right-inspector-panel'

const LEFT_WIDTH_KEY = 'graph-workspace-left-width'
const RIGHT_WIDTH_KEY = 'graph-workspace-right-width'
const INITIAL_COMMIT_LIMIT = 400
const LOAD_MORE_STEP = 400

function readStoredWidth(
  key: string,
  fallback: number,
  min: number,
  max: number
): number {
  try {
    const raw = localStorage.getItem(key)
    if (raw !== null) {
      const n = Number(raw)
      if (Number.isFinite(n)) {
        return Math.max(min, Math.min(max, Math.round(n)))
      }
    }
  } catch {
    return fallback
  }
  return fallback
}

function writeStoredWidth(key: string, width: number): void {
  try {
    localStorage.setItem(key, String(Math.round(width)))
  } catch {
    // ignore storage errors
  }
}

export interface IGraphWorkspaceViewProps {
  readonly repository: Repository
  readonly state: IRepositoryState
  readonly dispatcher: Dispatcher
  readonly imageDiffType: ImageDiffType
  readonly hideWhitespaceInDiff: boolean
  readonly showSideBySideDiff: boolean
  readonly preferAbsoluteDates: boolean
  readonly skipCommitHooks: boolean
  readonly signOffCommits: boolean
  readonly allowEmptyCommit: boolean
  readonly isShowingModal: boolean
  readonly isShowingFoldout: boolean
  readonly onOpenInExternalEditor: (fullPath: string) => void
  readonly onViewCommitOnGitHub: (SHA: string, filePath?: string) => void
  readonly onOpenSubmodule: (fullPath: string) => void
  readonly onChangeImageDiffType: (type: ImageDiffType) => void
  readonly onCherryPick: (
    repository: Repository,
    commits: ReadonlyArray<CommitOneLine>
  ) => void
  readonly onRevertCommit: (commit: Commit) => void
}

type SelectionState =
  | { readonly kind: 'wip' }
  | { readonly kind: 'commit'; readonly commit: Commit }
  | { readonly kind: 'stash'; readonly stash: IStashRef }

interface IGraphWorkspaceViewState {
  readonly leftWidth: number
  readonly rightWidth: number
  readonly commitLimit: number
  readonly loadingGraph: boolean
  readonly entries: ReadonlyArray<IGraphWorkspaceCommitEntry>
  readonly graphRows: ReadonlyArray<ICommitGraphRow>
  readonly refTree: IGraphWorkspaceRefTreeData | null
  readonly wipStatus: IGraphWorkspaceWipStatus
  readonly selection: SelectionState
  readonly commitChangeset: IChangesetData | null
  readonly loadingChangeset: boolean
  readonly activeDiff: ActiveCenterDiff | null
  readonly scrollToShaToken: { readonly sha: string; readonly seq: number } | null
  readonly isCommitting: boolean
  readonly commitError: string | null
}

const EMPTY_WIP: IGraphWorkspaceWipStatus = {
  unstaged: [],
  staged: [],
  conflicted: [],
  totalUniqueFiles: 0,
}

export class GraphWorkspaceView extends React.Component<
  IGraphWorkspaceViewProps,
  IGraphWorkspaceViewState
> {
  private unmounted = false
  private refreshSeq = 0
  private changesetSeq = 0
  private diffSeq = 0
  private scrollSeq = 0

  public constructor(props: IGraphWorkspaceViewProps) {
    super(props)
    this.state = {
      leftWidth: readStoredWidth(LEFT_WIDTH_KEY, 230, 170, 420),
      rightWidth: readStoredWidth(RIGHT_WIDTH_KEY, 340, 260, 560),
      commitLimit: INITIAL_COMMIT_LIMIT,
      loadingGraph: true,
      entries: [],
      graphRows: [],
      refTree: null,
      wipStatus: EMPTY_WIP,
      selection: { kind: 'wip' },
      commitChangeset: null,
      loadingChangeset: false,
      activeDiff: null,
      scrollToShaToken: null,
      isCommitting: false,
      commitError: null,
    }
  }

  public componentDidMount(): void {
    window.addEventListener('keydown', this.onKeyDown)
    this.reloadAll(true)
  }

  public componentWillUnmount(): void {
    this.unmounted = true
    window.removeEventListener('keydown', this.onKeyDown)
  }

  private getStateRefreshSignature(props: IGraphWorkspaceViewProps): string {
    const tip = props.state.branchesState.tip
    const tipKey =
      tip.kind === TipState.Valid
        ? `${tip.branch.name}:${tip.branch.tip.sha}`
        : tip.kind === TipState.Detached
        ? `detached:${tip.currentSha}`
        : tip.kind
    const filesKey = props.state.changesState.workingDirectory.files
      .map(f => `${f.path}:${f.status.kind}:${f.selection.getSelectionType()}`)
      .join('|')
    const branchCount = props.state.branchesState.allBranches.length
    const ab = props.state.aheadBehind
      ? `${props.state.aheadBehind.ahead}/${props.state.aheadBehind.behind}`
      : ''
    return `${props.repository.id}::${tipKey}::${branchCount}::${ab}::${filesKey}`
  }

  public componentDidUpdate(prevProps: IGraphWorkspaceViewProps): void {
    if (prevProps.repository.id !== this.props.repository.id) {
      this.setState(
        {
          commitLimit: INITIAL_COMMIT_LIMIT,
          loadingGraph: true,
          entries: [],
          graphRows: [],
          refTree: null,
          wipStatus: EMPTY_WIP,
          selection: { kind: 'wip' },
          commitChangeset: null,
          activeDiff: null,
          commitError: null,
        },
        () => this.reloadAll(true)
      )
      return
    }

    if (
      this.getStateRefreshSignature(prevProps) !==
      this.getStateRefreshSignature(this.props)
    ) {
      this.reloadAll(false)
    }

    if (
      prevProps.hideWhitespaceInDiff !== this.props.hideWhitespaceInDiff &&
      this.state.activeDiff !== null
    ) {
      this.reloadActiveDiff()
    }
  }

  private onKeyDown = (e: KeyboardEvent) => {
    if (
      e.key === 'Escape' &&
      this.state.activeDiff !== null &&
      !this.props.isShowingModal &&
      !this.props.isShowingFoldout
    ) {
      e.preventDefault()
      this.setState({ activeDiff: null })
    }
  }

  private reloadAll = async (resetSelectionIfNeeded: boolean): Promise<void> => {
    const seq = ++this.refreshSeq
    const repo = this.props.repository
    const limit = this.state.commitLimit

    try {
      const [entries, refTree, wipStatus] = await Promise.all([
        getAllBranchesGraph(repo, limit),
        getAllRefsSummary(repo),
        getGraphWorkspaceWipStatus(repo),
      ])

      if (this.unmounted || seq !== this.refreshSeq) {
        return
      }

      const shas = entries.map(e => e.commit.sha)
      const lookup = new Map<string, Commit>()
      for (const e of entries) {
        lookup.set(e.commit.sha, e.commit)
      }
      const graphRows = computeCommitGraph(shas, lookup, 16)

      const hasWip =
        wipStatus.unstaged.length > 0 ||
        wipStatus.staged.length > 0 ||
        wipStatus.conflicted.length > 0

      let nextSelection = this.state.selection
      if (resetSelectionIfNeeded) {
        if (hasWip) {
          nextSelection = { kind: 'wip' }
        } else if (entries.length > 0) {
          const headEntry =
            entries.find(e => e.commit.sha === refTree.headSha) ?? entries[0]
          nextSelection = { kind: 'commit', commit: headEntry.commit }
        } else {
          nextSelection = { kind: 'wip' }
        }
      } else if (nextSelection.kind === 'wip' && !hasWip && entries.length > 0) {
        const headEntry =
          entries.find(e => e.commit.sha === refTree.headSha) ?? entries[0]
        nextSelection = { kind: 'commit', commit: headEntry.commit }
      } else if (nextSelection.kind === 'commit') {
        const targetSha = nextSelection.commit.sha
        const updated = entries.find(e => e.commit.sha === targetSha)
        if (updated) {
          nextSelection = { kind: 'commit', commit: updated.commit }
        }
      } else if (nextSelection.kind === 'stash') {
        const targetStashRef = nextSelection.stash.ref
        const updated = refTree.stashes.find(s => s.ref === targetStashRef)
        if (!updated) {
          nextSelection = hasWip
            ? { kind: 'wip' }
            : entries.length > 0
            ? { kind: 'commit', commit: entries[0].commit }
            : { kind: 'wip' }
        }
      }

      const selectionChanged =
        nextSelection.kind !== this.state.selection.kind ||
        (nextSelection.kind === 'commit' &&
          this.state.selection.kind === 'commit' &&
          nextSelection.commit.sha !== this.state.selection.commit.sha)

      let nextActiveDiff = this.state.activeDiff
      if (nextActiveDiff && nextActiveDiff.kind === 'wip') {
        const targetWipId = nextActiveDiff.wipFile.id
        const allWip = [
          ...wipStatus.unstaged,
          ...wipStatus.staged,
          ...wipStatus.conflicted,
        ]
        const updatedFile = allWip.find(f => f.id === targetWipId)
        if (!updatedFile) {
          nextActiveDiff = null
        } else {
          nextActiveDiff = { ...nextActiveDiff, wipFile: updatedFile }
        }
      }

      this.setState(
        {
          loadingGraph: false,
          entries,
          graphRows,
          refTree,
          wipStatus,
          selection: nextSelection,
          activeDiff: nextActiveDiff,
        },
        () => {
          if (
            (resetSelectionIfNeeded || selectionChanged) &&
            nextSelection.kind === 'commit'
          ) {
            this.loadCommitChangeset(nextSelection.commit.sha)
          }
          if (nextActiveDiff && nextActiveDiff.kind === 'wip') {
            this.reloadActiveDiff()
          }
        }
      )
    } catch {
      if (!this.unmounted && seq === this.refreshSeq) {
        this.setState({ loadingGraph: false })
      }
    }
  }

  private async loadCommitChangeset(sha: string): Promise<void> {
    const seq = ++this.changesetSeq
    this.setState({ loadingChangeset: true, commitChangeset: null })
    try {
      const changeset = await getChangedFiles(this.props.repository, sha)
      if (!this.unmounted && seq === this.changesetSeq) {
        this.setState({ commitChangeset: changeset, loadingChangeset: false })
      }
    } catch {
      if (!this.unmounted && seq === this.changesetSeq) {
        this.setState({ commitChangeset: null, loadingChangeset: false })
      }
    }
  }

  private async loadStashChangeset(stashSha: string): Promise<void> {
    const seq = ++this.changesetSeq
    this.setState({ loadingChangeset: true, commitChangeset: null })
    try {
      const changeset = await getStashFilesSummary(
        this.props.repository,
        stashSha
      )
      if (!this.unmounted && seq === this.changesetSeq) {
        this.setState({ commitChangeset: changeset, loadingChangeset: false })
      }
    } catch {
      if (!this.unmounted && seq === this.changesetSeq) {
        this.setState({ commitChangeset: null, loadingChangeset: false })
      }
    }
  }

  private reloadActiveDiff(): void {
    const active = this.state.activeDiff
    if (!active) {
      return
    }
    if (active.kind === 'wip') {
      this.onSelectWipFile(active.wipFile)
    } else if (active.kind === 'commit') {
      this.onSelectCommitFile(active.file)
    } else if (active.kind === 'stash') {
      this.onSelectStashFile(active.file)
    }
  }

  private onSelectWip = () => {
    this.setState({
      selection: { kind: 'wip' },
      activeDiff: null,
      commitError: null,
    })
  }

  private onSelectCommit = (commit: Commit) => {
    this.setState({
      selection: { kind: 'commit', commit },
      activeDiff: null,
      commitError: null,
    })
    this.loadCommitChangeset(commit.sha)
  }

  private onSelectStash = (stash: IStashRef) => {
    this.setState({
      selection: { kind: 'stash', stash },
      activeDiff: null,
      commitError: null,
    })
    this.loadStashChangeset(stash.sha)
  }

  private onJumpToSha = (sha: string) => {
    const match = this.state.entries.find(e => e.commit.sha === sha)
    this.setState({
      scrollToShaToken: { sha, seq: ++this.scrollSeq },
      activeDiff: null,
    })
    if (match) {
      this.onSelectCommit(match.commit)
    }
  }

  private onSelectWipFile = async (wipFile: IGraphWorkspaceWipFile) => {
    const seq = ++this.diffSeq
    this.setState({
      activeDiff: {
        kind: 'wip',
        wipFile,
        diff: null,
        loading: true,
      },
    })
    try {
      const diff = await getGraphWorkspaceWipFileDiff(
        this.props.repository,
        wipFile,
        this.props.hideWhitespaceInDiff
      )
      if (!this.unmounted && seq === this.diffSeq) {
        this.setState({
          activeDiff: {
            kind: 'wip',
            wipFile,
            diff,
            loading: false,
          },
        })
      }
    } catch {
      if (!this.unmounted && seq === this.diffSeq) {
        this.setState({
          activeDiff: {
            kind: 'wip',
            wipFile,
            diff: null,
            loading: false,
          },
        })
      }
    }
  }

  private onSelectCommitFile = async (file: CommittedFileChange) => {
    if (this.state.selection.kind !== 'commit') {
      return
    }
    const commit = this.state.selection.commit
    const seq = ++this.diffSeq
    this.setState({
      activeDiff: {
        kind: 'commit',
        commit,
        file,
        diff: null,
        loading: true,
      },
    })
    try {
      const diff = await getCommitDiff(
        this.props.repository,
        file,
        commit.sha,
        this.props.hideWhitespaceInDiff
      )
      if (!this.unmounted && seq === this.diffSeq) {
        this.setState({
          activeDiff: {
            kind: 'commit',
            commit,
            file,
            diff,
            loading: false,
          },
        })
      }
    } catch {
      if (!this.unmounted && seq === this.diffSeq) {
        this.setState({
          activeDiff: {
            kind: 'commit',
            commit,
            file,
            diff: null,
            loading: false,
          },
        })
      }
    }
  }

  private onSelectStashFile = async (file: CommittedFileChange) => {
    if (this.state.selection.kind !== 'stash') {
      return
    }
    const stash = this.state.selection.stash
    const seq = ++this.diffSeq
    this.setState({
      activeDiff: {
        kind: 'stash',
        stashRef: stash.ref,
        file,
        diff: null,
        loading: true,
      },
    })
    try {
      const diff = await getStashFileDiff(
        this.props.repository,
        stash.sha,
        file,
        this.props.hideWhitespaceInDiff
      )
      if (!this.unmounted && seq === this.diffSeq) {
        this.setState({
          activeDiff: {
            kind: 'stash',
            stashRef: stash.ref,
            file,
            diff,
            loading: false,
          },
        })
      }
    } catch {
      if (!this.unmounted && seq === this.diffSeq) {
        this.setState({
          activeDiff: {
            kind: 'stash',
            stashRef: stash.ref,
            file,
            diff: null,
            loading: false,
          },
        })
      }
    }
  }

  private async runWipMutation(op: () => Promise<void>): Promise<void> {
    try {
      await op()
      await this.reloadAll(false)
      this.props.dispatcher.refreshRepository(this.props.repository)
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      this.setState({ commitError: msg })
    }
  }

  private onStageWipFile = (file: IGraphWorkspaceWipFile) => {
    this.runWipMutation(() => stageWipFile(this.props.repository, file))
  }

  private onUnstageWipFile = (file: IGraphWorkspaceWipFile) => {
    this.runWipMutation(() => unstageWipFile(this.props.repository, file))
  }

  private onStageAll = () => {
    this.runWipMutation(() => stageAllWipFiles(this.props.repository))
  }

  private onUnstageAll = () => {
    this.runWipMutation(() => unstageAllWipFiles(this.props.repository))
  }

  private onDiscardWipFile = (file: IGraphWorkspaceWipFile) => {
    this.runWipMutation(() => discardWipUnstagedFile(this.props.repository, file))
  }

  private onCommit = async (
    summary: string,
    description: string,
    amend: boolean
  ): Promise<boolean> => {
    const message =
      description.length > 0 ? `${summary}\n\n${description}` : summary
    this.setState({ isCommitting: true, commitError: null })
    try {
      await createCommit(this.props.repository, message, [], {
        useIndexAsIs: true,
        amend,
        noVerify: this.props.skipCommitHooks,
        signOff: this.props.signOffCommits,
        allowEmpty: this.props.allowEmptyCommit,
      })
      if (!this.unmounted) {
        this.setState({ isCommitting: false, activeDiff: null })
      }
      await this.reloadAll(false)
      this.props.dispatcher.refreshRepository(this.props.repository)
      return true
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      if (!this.unmounted) {
        this.setState({ isCommitting: false, commitError: msg })
      }
      return false
    }
  }

  private onCheckoutLocalBranch = async (branchRef: ILocalBranchRef) => {
    const match = this.props.state.branchesState.allBranches.find(
      b => b.type === BranchType.Local && b.name === branchRef.name
    )
    if (match) {
      await this.props.dispatcher.checkoutBranch(this.props.repository, match)
    } else {
      await this.runWipMutation(() =>
        checkoutRefByName(this.props.repository, branchRef.name)
      )
    }
  }

  private onCheckoutRemoteBranch = async (branchRef: IRemoteBranchRef) => {
    const match = this.props.state.branchesState.allBranches.find(
      b => b.type === BranchType.Remote && b.name === branchRef.name
    )
    if (match) {
      await this.props.dispatcher.checkoutBranch(this.props.repository, match)
    } else {
      await this.runWipMutation(() =>
        checkoutRefByName(this.props.repository, branchRef.name)
      )
    }
  }

  private onMergeRef = (refName: string) => {
    this.runWipMutation(() => mergeRefIntoCurrent(this.props.repository, refName))
  }

  private onRebaseOntoRef = (refName: string) => {
    this.runWipMutation(() =>
      rebaseCurrentOntoRef(this.props.repository, refName)
    )
  }

  private onCreateBranchFromSha = (sha: string) => {
    const entry = this.state.entries.find(e => e.commit.sha === sha)
    this.props.dispatcher.showPopup({
      type: PopupType.CreateBranch,
      repository: this.props.repository,
      targetCommit: entry?.commit,
    })
  }

  private onCreateBranchAtCommit = (commit: CommitOneLine) => {
    this.props.dispatcher.showPopup({
      type: PopupType.CreateBranch,
      repository: this.props.repository,
      targetCommit: commit,
    })
  }

  private onCreateTagAtCommit = (sha: string) => {
    this.props.dispatcher.showCreateTagDialog(
      this.props.repository,
      sha,
      this.props.state.localTags
    )
  }

  private onDeleteLocalBranch = (branchRef: ILocalBranchRef) => {
    const match = this.props.state.branchesState.allBranches.find(
      b => b.type === BranchType.Local && b.name === branchRef.name
    )
    if (!match) {
      return
    }
    const existsOnRemote = branchRef.upstream !== null
    this.props.dispatcher.showPopup({
      type: PopupType.DeleteBranch,
      repository: this.props.repository,
      branch: match,
      existsOnRemote,
    })
  }

  private onDeleteRemoteBranch = (branchRef: IRemoteBranchRef) => {
    const match = this.props.state.branchesState.allBranches.find(
      b => b.type === BranchType.Remote && b.name === branchRef.name
    )
    if (!match) {
      return
    }
    this.props.dispatcher.showPopup({
      type: PopupType.DeleteRemoteBranch,
      repository: this.props.repository,
      branch: match,
    })
  }

  private onDeleteTag = (tag: ITagRef) => {
    this.props.dispatcher.showDeleteTagDialog(this.props.repository, tag.name)
  }

  private onStashAction = (
    stash: IStashRef,
    mode: 'apply' | 'pop' | 'drop'
  ) => {
    this.runWipMutation(() =>
      applyOrPopStash(this.props.repository, stash.ref, mode)
    )
  }

  private onCreateStash = () => {
    this.runWipMutation(() => createStashFromWip(this.props.repository))
  }

  private onLoadMoreCommits = () => {
    this.setState(
      prev => ({ commitLimit: prev.commitLimit + LOAD_MORE_STEP }),
      () => this.reloadAll(false)
    )
  }

  private onLeftResize = (leftWidth: number) => {
    writeStoredWidth(LEFT_WIDTH_KEY, leftWidth)
    this.setState({ leftWidth })
  }

  private onRightResize = (rightWidth: number) => {
    writeStoredWidth(RIGHT_WIDTH_KEY, rightWidth)
    this.setState({ rightWidth })
  }

  private onShowSideBySideDiffChanged = (showSideBySide: boolean) => {
    this.props.dispatcher.onShowSideBySideDiffChanged(showSideBySide)
  }

  private onHideWhitespaceInDiffChanged = (
    hideWhitespace: boolean
  ): Promise<void> => {
    return this.props.dispatcher.onHideWhitespaceInChangesDiffChanged(
      hideWhitespace,
      this.props.repository
    )
  }

  private onDiffOptionsOpened = () => {
    this.props.dispatcher.incrementMetric('diffOptionsViewedCount')
  }

  public render(): JSX.Element {
    const {
      leftWidth,
      rightWidth,
      entries,
      graphRows,
      refTree,
      wipStatus,
      selection,
      commitChangeset,
      loadingChangeset,
      activeDiff,
      scrollToShaToken,
      loadingGraph,
      isCommitting,
      commitError,
    } = this.state

    const headSha = refTree?.headSha ?? null
    const headCommit =
      headSha !== null
        ? entries.find(e => e.commit.sha === headSha)?.commit ?? null
        : null

    let inspectorMode: InspectorMode
    if (selection.kind === 'wip') {
      inspectorMode = { kind: 'wip' }
    } else if (selection.kind === 'commit') {
      const entry = entries.find(e => e.commit.sha === selection.commit.sha)
      inspectorMode = {
        kind: 'commit',
        commit: selection.commit,
        refs: entry?.refs ?? [],
        changeset: commitChangeset,
        loading: loadingChangeset,
      }
    } else {
      inspectorMode = {
        kind: 'stash',
        stash: selection.stash,
        changeset: commitChangeset,
        loading: loadingChangeset,
      }
    }

    const selectedWipFileId =
      activeDiff?.kind === 'wip' ? activeDiff.wipFile.id : null
    const selectedCommitFilePath =
      activeDiff?.kind === 'commit' || activeDiff?.kind === 'stash'
        ? activeDiff.file.path
        : null

    return (
      <div className="gw-repository-layout">
        <LeftRefsPanel
          refTree={refTree}
          width={leftWidth}
          activeCommitSha={
            selection.kind === 'commit' ? selection.commit.sha : null
          }
          activeStashRef={
            selection.kind === 'stash' ? selection.stash.ref : null
          }
          hasWipChanges={wipStatus.totalUniqueFiles > 0}
          onSelectSha={this.onJumpToSha}
          onSelectStash={this.onSelectStash}
          onCheckoutLocalBranch={this.onCheckoutLocalBranch}
          onCheckoutRemoteBranch={this.onCheckoutRemoteBranch}
          onMergeRef={this.onMergeRef}
          onRebaseOntoRef={this.onRebaseOntoRef}
          onCreateBranchFromSha={this.onCreateBranchFromSha}
          onDeleteLocalBranch={this.onDeleteLocalBranch}
          onDeleteRemoteBranch={this.onDeleteRemoteBranch}
          onDeleteTag={this.onDeleteTag}
          onStashAction={this.onStashAction}
          onCreateStash={this.onCreateStash}
          onOpenSubmodule={this.props.onOpenSubmodule}
          onResize={this.onLeftResize}
        />

        <CenterGraphPane
          repository={this.props.repository}
          entries={entries}
          graphRows={graphRows}
          wipStatus={wipStatus}
          headSha={headSha}
          selectedKind={selection.kind}
          selectedCommitSha={
            selection.kind === 'commit' ? selection.commit.sha : null
          }
          scrollToShaToken={scrollToShaToken}
          hasMoreCommits={entries.length >= this.state.commitLimit}
          loading={loadingGraph}
          activeDiff={activeDiff}
          showSideBySideDiff={this.props.showSideBySideDiff}
          hideWhitespaceInDiff={this.props.hideWhitespaceInDiff}
          imageDiffType={this.props.imageDiffType}
          preferAbsoluteDates={this.props.preferAbsoluteDates}
          onSelectWip={this.onSelectWip}
          onSelectCommit={this.onSelectCommit}
          onCloseDiff={() => this.setState({ activeDiff: null })}
          onStageWipFile={this.onStageWipFile}
          onUnstageWipFile={this.onUnstageWipFile}
          onLoadMoreCommits={this.onLoadMoreCommits}
          onRefresh={() => this.reloadAll(false)}
          onCheckoutCommit={commit =>
            this.props.dispatcher.checkoutCommit(this.props.repository, commit)
          }
          onCreateBranchAtCommit={this.onCreateBranchAtCommit}
          onCreateTagAtCommit={this.onCreateTagAtCommit}
          onCherryPickCommit={commit =>
            this.props.onCherryPick(this.props.repository, [commit])
          }
          onRevertCommit={this.props.onRevertCommit}
          onViewCommitOnGitHub={this.props.onViewCommitOnGitHub}
          onShowSideBySideDiffChanged={this.onShowSideBySideDiffChanged}
          onHideWhitespaceInDiffChanged={this.onHideWhitespaceInDiffChanged}
          onChangeImageDiffType={this.props.onChangeImageDiffType}
          onOpenSubmodule={this.props.onOpenSubmodule}
          onDiffOptionsOpened={this.onDiffOptionsOpened}
        />

        <RightInspectorPanel
          repository={this.props.repository}
          width={rightWidth}
          mode={inspectorMode}
          wipStatus={wipStatus}
          headCommit={headCommit}
          selectedWipFileId={selectedWipFileId}
          selectedCommitFilePath={selectedCommitFilePath}
          isCommitting={isCommitting}
          commitError={commitError}
          allowEmptyCommit={this.props.allowEmptyCommit}
          onSelectWipFile={this.onSelectWipFile}
          onStageFile={this.onStageWipFile}
          onUnstageFile={this.onUnstageWipFile}
          onStageAll={this.onStageAll}
          onUnstageAll={this.onUnstageAll}
          onDiscardFile={this.onDiscardWipFile}
          onCreateStash={this.onCreateStash}
          onCommit={this.onCommit}
          onSelectCommitFile={this.onSelectCommitFile}
          onSelectStashFile={this.onSelectStashFile}
          onJumpToSha={this.onJumpToSha}
          onStashAction={this.onStashAction}
          onOpenInExternalEditor={this.props.onOpenInExternalEditor}
          onViewCommitOnGitHub={this.props.onViewCommitOnGitHub}
          onResize={this.onRightResize}
        />
      </div>
    )
  }
}

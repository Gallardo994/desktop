import * as React from 'react'
import classNames from 'classnames'
import { Repository } from '../../models/repository'
import { Commit, CommitOneLine } from '../../models/commit'
import { IDiff, ImageDiffType } from '../../models/diff'
import {
  CommittedFileChange,
  WorkingDirectoryFileChange,
} from '../../models/status'
import {
  IGraphWorkspaceCommitEntry,
  IGraphWorkspaceWipFile,
  IGraphWorkspaceWipStatus,
  IGraphRefBadge,
} from '../../lib/git/graph-workspace'
import { ICommitGraphRow } from '../../lib/git/commit-graph'
import { IMenuItem, showContextualMenu } from '../../lib/menu-item'
import { writeClipboardText } from '../main-process-proxy'
import { requestResetToCommit } from '../../lib/fork-actions'
import { DiffHeader } from '../diff/diff-header'
import { SeamlessDiffSwitcher } from '../diff/seamless-diff-switcher'
import { Octicon } from '../octicons'
import * as octicons from '../octicons/octicons.generated'
import { List } from '../lib/list'

const GW_ROW_HEIGHT = 32
const GW_LANE_WIDTH = 14
const GW_MID_Y = GW_ROW_HEIGHT / 2

const LANE_COLORS = [
  '#58a6ff',
  '#3fb950',
  '#d2a8ff',
  '#f78166',
  '#e3b341',
  '#39c5cf',
  '#ff7b72',
  '#79c0ff',
]

function laneX(col: number): number {
  return col * GW_LANE_WIDTH + GW_LANE_WIDTH / 2 + 4
}

function laneColor(index: number): string {
  return LANE_COLORS[index % LANE_COLORS.length]
}

function formatCompactDate(date: Date, preferAbsolute: boolean): string {
  if (preferAbsolute) {
    return date.toLocaleString(undefined, {
      year: 'numeric',
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    })
  }
  const diffSec = Math.max(0, Math.floor((Date.now() - date.getTime()) / 1000))
  if (diffSec < 60) {
    return 'just now'
  }
  const diffMin = Math.floor(diffSec / 60)
  if (diffMin < 60) {
    return `${diffMin}m ago`
  }
  const diffHr = Math.floor(diffMin / 60)
  if (diffHr < 24) {
    return `${diffHr}h ago`
  }
  const diffDay = Math.floor(diffHr / 24)
  if (diffDay < 30) {
    return `${diffDay}d ago`
  }
  const diffMo = Math.floor(diffDay / 30)
  if (diffMo < 12) {
    return `${diffMo}mo ago`
  }
  return `${Math.floor(diffMo / 12)}y ago`
}

interface ICombinedRefPill {
  readonly key: string
  readonly kind: 'local' | 'remote' | 'combined' | 'tag'
  readonly label: string
  readonly isHead: boolean
  readonly tooltip: string
}

function buildRefPills(
  refs: ReadonlyArray<IGraphRefBadge>
): ReadonlyArray<ICombinedRefPill> {
  const locals = refs.filter(r => r.kind === 'local')
  const remotes = refs.filter(r => r.kind === 'remote')
  const tags = refs.filter(r => r.kind === 'tag')

  const matchedRemoteFullRefs = new Set<string>()
  const pills: ICombinedRefPill[] = []

  for (const local of locals) {
    const matchingRemote = remotes.find(
      r => r.shortName === local.name && !matchedRemoteFullRefs.has(r.fullRef)
    )
    if (matchingRemote) {
      matchedRemoteFullRefs.add(matchingRemote.fullRef)
      pills.push({
        key: `${local.fullRef}+${matchingRemote.fullRef}`,
        kind: 'combined',
        label: local.name,
        isHead: local.isHead,
        tooltip: `${local.name} & ${matchingRemote.name}`,
      })
    } else {
      pills.push({
        key: local.fullRef,
        kind: 'local',
        label: local.name,
        isHead: local.isHead,
        tooltip: local.name,
      })
    }
  }

  for (const remote of remotes) {
    if (matchedRemoteFullRefs.has(remote.fullRef)) {
      continue
    }
    pills.push({
      key: remote.fullRef,
      kind: 'remote',
      label: remote.name,
      isHead: false,
      tooltip: remote.name,
    })
  }

  for (const tag of tags) {
    pills.push({
      key: tag.fullRef,
      kind: 'tag',
      label: tag.name,
      isHead: false,
      tooltip: `Tag: ${tag.name}`,
    })
  }

  return pills
}

export type ActiveCenterDiff =
  | {
      readonly kind: 'wip'
      readonly wipFile: IGraphWorkspaceWipFile
      readonly diff: IDiff | null
      readonly loading: boolean
    }
  | {
      readonly kind: 'commit'
      readonly commit: Commit
      readonly file: CommittedFileChange
      readonly diff: IDiff | null
      readonly loading: boolean
    }
  | {
      readonly kind: 'stash'
      readonly stashRef: string
      readonly file: CommittedFileChange
      readonly diff: IDiff | null
      readonly loading: boolean
    }

export interface ICenterGraphPaneProps {
  readonly repository: Repository
  readonly entries: ReadonlyArray<IGraphWorkspaceCommitEntry>
  readonly graphRows: ReadonlyArray<ICommitGraphRow>
  readonly wipStatus: IGraphWorkspaceWipStatus
  readonly headSha: string | null
  readonly selectedKind: 'wip' | 'commit' | 'stash'
  readonly selectedCommitSha: string | null
  readonly scrollToShaToken: { readonly sha: string; readonly seq: number } | null
  readonly hasMoreCommits: boolean
  readonly loading: boolean
  readonly activeDiff: ActiveCenterDiff | null
  readonly showSideBySideDiff: boolean
  readonly hideWhitespaceInDiff: boolean
  readonly imageDiffType: ImageDiffType
  readonly preferAbsoluteDates: boolean
  readonly onSelectWip: () => void
  readonly onSelectCommit: (commit: Commit) => void
  readonly onCloseDiff: () => void
  readonly onStageWipFile: (file: IGraphWorkspaceWipFile) => void
  readonly onUnstageWipFile: (file: IGraphWorkspaceWipFile) => void
  readonly onLoadMoreCommits: () => void
  readonly onRefresh: () => void
  readonly onCheckoutCommit: (commit: CommitOneLine) => void
  readonly onCreateBranchAtCommit: (commit: CommitOneLine) => void
  readonly onCreateTagAtCommit: (sha: string) => void
  readonly onCherryPickCommit: (commit: CommitOneLine) => void
  readonly onRevertCommit: (commit: Commit) => void
  readonly onViewCommitOnGitHub: (sha: string) => void
  readonly onShowSideBySideDiffChanged: (showSideBySide: boolean) => void
  readonly onHideWhitespaceInDiffChanged: (
    hideWhitespace: boolean
  ) => Promise<void>
  readonly onChangeImageDiffType: (type: ImageDiffType) => void
  readonly onOpenSubmodule: (fullPath: string) => void
  readonly onDiffOptionsOpened: () => void
}

interface ICenterGraphPaneState {
  readonly filter: string
}

export class CenterGraphPane extends React.Component<
  ICenterGraphPaneProps,
  ICenterGraphPaneState
> {
  public constructor(props: ICenterGraphPaneProps) {
    super(props)
    this.state = {
      filter: '',
    }
  }

  private get hasWipRow(): boolean {
    const { wipStatus } = this.props
    return (
      wipStatus.unstaged.length > 0 ||
      wipStatus.staged.length > 0 ||
      wipStatus.conflicted.length > 0
    )
  }

  private getFilteredIndices(): ReadonlyArray<number> {
    const query = this.state.filter.trim().toLowerCase()
    if (query.length === 0) {
      return this.props.entries.map((_, idx) => idx)
    }
    const indices: number[] = []
    for (let i = 0; i < this.props.entries.length; i++) {
      const entry = this.props.entries[i]
      const c = entry.commit
      if (
        c.summary.toLowerCase().includes(query) ||
        c.sha.toLowerCase().startsWith(query) ||
        c.author.name.toLowerCase().includes(query) ||
        entry.refs.some(r => r.name.toLowerCase().includes(query))
      ) {
        indices.push(i)
      }
    }
    return indices
  }

  private getGraphColumnWidth(indices: ReadonlyArray<number>): number {
    let maxCols = 2
    for (const idx of indices) {
      const row = this.props.graphRows[idx]
      if (row && row.maxCols > maxCols) {
        maxCols = row.maxCols
      }
    }
    const cappedCols = Math.min(12, maxCols)
    return Math.max(40, cappedCols * GW_LANE_WIDTH + 10)
  }

  private onCommitContextMenu(
    entry: IGraphWorkspaceCommitEntry,
    e: React.MouseEvent
  ) {
    e.preventDefault()
    const { commit } = entry
    const items: IMenuItem[] = [
      {
        label: 'Checkout Commit',
        action: () => this.props.onCheckoutCommit(commit),
      },
      {
        label: 'Create Branch Here...',
        action: () => this.props.onCreateBranchAtCommit(commit),
      },
      {
        label: 'Create Tag Here...',
        action: () => this.props.onCreateTagAtCommit(commit.sha),
      },
      { type: 'separator' },
      {
        label: 'Cherry-pick Commit',
        action: () => this.props.onCherryPickCommit(commit),
      },
      {
        label: 'Revert Commit',
        action: () => this.props.onRevertCommit(commit),
      },
      {
        label: 'Reset Current Branch to Here...',
        action: () => requestResetToCommit(commit),
      },
      { type: 'separator' },
      {
        label: 'Copy SHA',
        action: () => writeClipboardText(commit.sha),
      },
      {
        label: 'Copy Commit Message',
        action: () =>
          writeClipboardText(
            commit.body ? `${commit.summary}\n\n${commit.body}` : commit.summary
          ),
      },
    ]

    if (this.props.repository.gitHubRepository !== null) {
      items.push(
        { type: 'separator' },
        {
          label: 'View on GitHub',
          action: () => this.props.onViewCommitOnGitHub(commit.sha),
        }
      )
    }

    showContextualMenu(items)
  }

  private renderWipGraphSvg(
    graphWidth: number,
    headCol: number,
    headColorIdx: number
  ): JSX.Element {
    const cx = laneX(headCol)
    const color = laneColor(headColorIdx)
    return (
      <svg
        className="gw-graph-svg"
        width={graphWidth}
        height={GW_ROW_HEIGHT}
        viewBox={`0 0 ${graphWidth} ${GW_ROW_HEIGHT}`}
      >
        <line
          x1={cx}
          y1={GW_MID_Y + 4}
          x2={cx}
          y2={GW_ROW_HEIGHT}
          stroke={color}
          strokeWidth={2}
          strokeDasharray="3 2"
        />
        <circle
          cx={cx}
          cy={GW_MID_Y}
          r={4.5}
          fill="var(--background-color)"
          stroke={color}
          strokeWidth={2}
          strokeDasharray="2 1.5"
        />
      </svg>
    )
  }

  private renderCommitGraphSvg(
    row: ICommitGraphRow,
    graphWidth: number,
    isHead: boolean,
    connectFromWip: boolean,
    wipPassThrough: { readonly col: number; readonly colorIdx: number } | null
  ): JSX.Element {
    const cx = laneX(row.nodeCol)
    const nodeColor = laneColor(row.nodeColor)

    return (
      <svg
        className="gw-graph-svg"
        width={graphWidth}
        height={GW_ROW_HEIGHT}
        viewBox={`0 0 ${graphWidth} ${GW_ROW_HEIGHT}`}
      >
        {wipPassThrough && (
          <line
            x1={laneX(wipPassThrough.col)}
            y1={0}
            x2={laneX(wipPassThrough.col)}
            y2={GW_ROW_HEIGHT}
            stroke={laneColor(wipPassThrough.colorIdx)}
            strokeWidth={2}
            strokeDasharray="3 2"
            opacity={0.75}
          />
        )}
        {connectFromWip && (
          <line
            x1={cx}
            y1={0}
            x2={cx}
            y2={GW_MID_Y - 4}
            stroke={nodeColor}
            strokeWidth={2}
            strokeDasharray="3 2"
          />
        )}
        {row.incoming.map((edge, idx) => {
          const x1 = laneX(edge.fromCol)
          const x2 = laneX(edge.toCol)
          const d =
            x1 === x2
              ? `M ${x1} 0 L ${x2} ${GW_MID_Y}`
              : `M ${x1} 0 C ${x1} ${GW_MID_Y * 0.65}, ${x2} ${GW_MID_Y * 0.35}, ${x2} ${GW_MID_Y}`
          return (
            <path
              key={`in-${idx}`}
              d={d}
              stroke={laneColor(edge.color)}
              strokeWidth={2}
              fill="none"
            />
          )
        })}
        {row.outgoing.map((edge, idx) => {
          const x1 = laneX(edge.fromCol)
          const x2 = laneX(edge.toCol)
          const d =
            x1 === x2
              ? `M ${x1} ${GW_MID_Y} L ${x2} ${GW_ROW_HEIGHT}`
              : `M ${x1} ${GW_MID_Y} C ${x1} ${GW_MID_Y + GW_MID_Y * 0.65}, ${x2} ${GW_MID_Y + GW_MID_Y * 0.35}, ${x2} ${GW_ROW_HEIGHT}`
          return (
            <path
              key={`out-${idx}`}
              d={d}
              stroke={laneColor(edge.color)}
              strokeWidth={2}
              fill="none"
            />
          )
        })}
        {isHead && (
          <circle
            cx={cx}
            cy={GW_MID_Y}
            r={6.5}
            fill="none"
            stroke={nodeColor}
            strokeWidth={1.5}
            opacity={0.7}
          />
        )}
        {row.isMerge ? (
          <circle
            cx={cx}
            cy={GW_MID_Y}
            r={4.2}
            fill="var(--background-color)"
            stroke={nodeColor}
            strokeWidth={2}
          />
        ) : (
          <circle cx={cx} cy={GW_MID_Y} r={3.6} fill={nodeColor} />
        )}
      </svg>
    )
  }

  private renderDiffOverlay(activeDiff: ActiveCenterDiff): JSX.Element {
    const file: WorkingDirectoryFileChange | CommittedFileChange =
      activeDiff.kind === 'wip' ? activeDiff.wipFile.fileChange : activeDiff.file

    let contextBadge: JSX.Element
    if (activeDiff.kind === 'wip') {
      contextBadge = (
        <span
          className={classNames(
            'gw-diff-context-pill',
            activeDiff.wipFile.side === 'staged' ? 'is-staged' : 'is-unstaged'
          )}
        >
          {activeDiff.wipFile.side === 'staged' ? 'Staged' : 'Unstaged'}
        </span>
      )
    } else if (activeDiff.kind === 'commit') {
      contextBadge = (
        <span className="gw-diff-context-pill is-commit">
          {activeDiff.commit.shortSha}
        </span>
      )
    } else {
      contextBadge = (
        <span className="gw-diff-context-pill is-stash">
          {activeDiff.stashRef}
        </span>
      )
    }

    return (
      <div className="gw-diff-overlay">
        <div className="gw-diff-topbar">
          <button
            type="button"
            className="gw-back-to-graph-btn"
            onClick={this.props.onCloseDiff}
            title="Return to Commit Graph (Esc)"
          >
            <Octicon symbol={octicons.arrowLeft} />
            <span>Graph</span>
          </button>
          {contextBadge}
          <span className="gw-diff-topbar-path" title={file.path}>
            {file.path}
          </span>
          <div className="gw-diff-topbar-actions">
            {activeDiff.kind === 'wip' &&
              activeDiff.wipFile.side === 'unstaged' &&
              !activeDiff.wipFile.isConflicted && (
                <button
                  type="button"
                  className="gw-action-pill gw-stage-btn"
                  onClick={() => this.props.onStageWipFile(activeDiff.wipFile)}
                >
                  Stage File
                </button>
              )}
            {activeDiff.kind === 'wip' &&
              activeDiff.wipFile.side === 'staged' && (
                <button
                  type="button"
                  className="gw-action-pill gw-unstage-btn"
                  onClick={() =>
                    this.props.onUnstageWipFile(activeDiff.wipFile)
                  }
                >
                  Unstage File
                </button>
              )}
            <button
              type="button"
              className="gw-icon-btn"
              onClick={this.props.onCloseDiff}
              title="Close diff (Esc)"
            >
              <Octicon symbol={octicons.x} />
            </button>
          </div>
        </div>
        <div className="diff-container gw-diff-body">
          <DiffHeader
            path={file.path}
            status={file.status}
            diff={activeDiff.diff}
            showSideBySideDiff={this.props.showSideBySideDiff}
            onShowSideBySideDiffChanged={this.props.onShowSideBySideDiffChanged}
            hideWhitespaceInDiff={this.props.hideWhitespaceInDiff}
            onHideWhitespaceInDiffChanged={
              this.props.onHideWhitespaceInDiffChanged
            }
            onDiffOptionsOpened={this.props.onDiffOptionsOpened}
          />
          {activeDiff.loading ? (
            <div className="panel blankslate gw-diff-loading">Loading diff…</div>
          ) : (
            <SeamlessDiffSwitcher
              repository={this.props.repository}
              imageDiffType={this.props.imageDiffType}
              file={file}
              diff={activeDiff.diff}
              readOnly={true}
              hideWhitespaceInDiff={this.props.hideWhitespaceInDiff}
              showDiffCheckMarks={false}
              showSideBySideDiff={this.props.showSideBySideDiff}
              onChangeImageDiffType={this.props.onChangeImageDiffType}
              onHideWhitespaceInDiffChanged={
                this.props.onHideWhitespaceInDiffChanged
              }
              onOpenSubmodule={this.props.onOpenSubmodule}
            />
          )}
        </div>
      </div>
    )
  }

  public render(): JSX.Element {
    if (this.props.activeDiff !== null) {
      return (
        <div className="gw-center-pane">
          {this.renderDiffOverlay(this.props.activeDiff)}
        </div>
      )
    }

    const { entries, graphRows, wipStatus, headSha } = this.props
    const query = this.state.filter.trim()
    const showWip = this.hasWipRow && query.length === 0
    const filteredIndices = this.getFilteredIndices()
    const graphWidth = this.getGraphColumnWidth(filteredIndices)

    const headEntryIndex =
      headSha !== null ? entries.findIndex(e => e.commit.sha === headSha) : -1
    const headRow = headEntryIndex >= 0 ? graphRows[headEntryIndex] : undefined
    const headCol = headRow ? headRow.nodeCol : 0
    const headColorIdx = headRow ? headRow.nodeColor : 0

    const totalRows =
      (showWip ? 1 : 0) +
      filteredIndices.length +
      (this.props.hasMoreCommits && query.length === 0 ? 1 : 0)

    let selectedListRow = -1
    if (this.props.selectedKind === 'wip' && showWip) {
      selectedListRow = 0
    } else if (
      this.props.selectedKind === 'commit' &&
      this.props.selectedCommitSha !== null
    ) {
      const pos = filteredIndices.findIndex(
        idx => entries[idx].commit.sha === this.props.selectedCommitSha
      )
      if (pos >= 0) {
        selectedListRow = (showWip ? 1 : 0) + pos
      }
    }

    let scrollToRow: number | undefined = undefined
    if (this.props.scrollToShaToken) {
      const targetPos = filteredIndices.findIndex(
        idx => entries[idx].commit.sha === this.props.scrollToShaToken?.sha
      )
      if (targetPos >= 0) {
        scrollToRow = (showWip ? 1 : 0) + targetPos
      }
    }

    const rowRenderer = (rowIdx: number): JSX.Element | null => {
      if (showWip && rowIdx === 0) {
        const parts: string[] = []
        if (wipStatus.unstaged.length > 0) {
          parts.push(`${wipStatus.unstaged.length} unstaged`)
        }
        if (wipStatus.staged.length > 0) {
          parts.push(`${wipStatus.staged.length} staged`)
        }
        if (wipStatus.conflicted.length > 0) {
          parts.push(`${wipStatus.conflicted.length} conflicted`)
        }

        return (
          <div
            className={classNames('gw-graph-row gw-wip-row', {
              'is-selected': this.props.selectedKind === 'wip',
            })}
            onClick={this.props.onSelectWip}
          >
            <div className="gw-col-graph" style={{ width: graphWidth }}>
              {this.renderWipGraphSvg(graphWidth, headCol, headColorIdx)}
            </div>
            <div className="gw-col-message">
              <span className="gw-wip-badge">WIP</span>
              <span className="gw-wip-summary">
                // WIP — {parts.join(', ')}
              </span>
            </div>
            <div className="gw-col-author" />
            <div className="gw-col-date" />
            <div className="gw-col-sha" />
          </div>
        )
      }

      const commitOffset = showWip ? rowIdx - 1 : rowIdx
      if (commitOffset >= filteredIndices.length) {
        return (
          <div className="gw-graph-row gw-load-more-row">
            <button
              type="button"
              className="gw-load-more-btn"
              onClick={this.props.onLoadMoreCommits}
            >
              Load more commits…
            </button>
          </div>
        )
      }

      const entryIdx = filteredIndices[commitOffset]
      const entry = entries[entryIdx]
      const graphRow = graphRows[entryIdx]
      const pills = buildRefPills(entry.refs)
      const isSelected =
        this.props.selectedKind === 'commit' &&
        this.props.selectedCommitSha === entry.commit.sha

      return (
        <div
          className={classNames('gw-graph-row', {
            'is-selected': isSelected,
            'is-head-commit': entry.isHead,
          })}
          onClick={() => this.props.onSelectCommit(entry.commit)}
          onContextMenu={e => this.onCommitContextMenu(entry, e)}
        >
          <div className="gw-col-graph" style={{ width: graphWidth }}>
            {graphRow &&
              this.renderCommitGraphSvg(
                graphRow,
                graphWidth,
                entry.isHead,
                showWip && entry.isHead && query.length === 0,
                showWip &&
                  query.length === 0 &&
                  headEntryIndex > 0 &&
                  entryIdx < headEntryIndex
                  ? { col: headCol, colorIdx: headColorIdx }
                  : null
              )}
          </div>
          <div className="gw-col-message">
            {pills.length > 0 && (
              <span className="gw-ref-pills">
                {pills.map(pill => (
                  <span
                    key={pill.key}
                    className={classNames('gw-ref-pill', `is-${pill.kind}`, {
                      'is-head': pill.isHead,
                    })}
                    title={pill.tooltip}
                  >
                    {pill.kind === 'combined' && (
                      <>
                        <Octicon symbol={octicons.deviceDesktop} />
                        <Octicon symbol={octicons.cloud} />
                      </>
                    )}
                    {pill.kind === 'local' && (
                      <Octicon symbol={octicons.deviceDesktop} />
                    )}
                    {pill.kind === 'remote' && (
                      <Octicon symbol={octicons.cloud} />
                    )}
                    {pill.kind === 'tag' && <Octicon symbol={octicons.tag} />}
                    <span className="gw-ref-pill-text">{pill.label}</span>
                  </span>
                ))}
              </span>
            )}
            <span className="gw-commit-summary" title={entry.commit.summary}>
              {entry.commit.summary}
            </span>
          </div>
          <div className="gw-col-author" title={entry.commit.author.name}>
            {entry.commit.author.name}
          </div>
          <div
            className="gw-col-date"
            title={entry.commit.author.date.toLocaleString()}
          >
            {formatCompactDate(
              entry.commit.author.date,
              this.props.preferAbsoluteDates
            )}
          </div>
          <div className="gw-col-sha">{entry.commit.shortSha}</div>
        </div>
      )
    }

    return (
      <div className="gw-center-pane">
        <div className="gw-graph-toolbar">
          <div className="gw-graph-search">
            <Octicon className="gw-filter-icon" symbol={octicons.search} />
            <input
              type="text"
              className="gw-filter-input"
              placeholder="Filter commits by message, author, SHA, or branch…"
              value={this.state.filter}
              onChange={e => this.setState({ filter: e.target.value })}
            />
            {this.state.filter.length > 0 && (
              <button
                type="button"
                className="gw-filter-clear"
                onClick={() => this.setState({ filter: '' })}
                title="Clear filter"
              >
                <Octicon symbol={octicons.x} />
              </button>
            )}
          </div>

          <div className="gw-graph-toolbar-actions">
            {this.hasWipRow && (
              <button
                type="button"
                className={classNames('gw-toolbar-chip', {
                  'is-active': this.props.selectedKind === 'wip',
                })}
                onClick={this.props.onSelectWip}
                title="Jump to Work In Progress"
              >
                WIP ({wipStatus.totalUniqueFiles})
              </button>
            )}
            {headSha && (
              <button
                type="button"
                className="gw-toolbar-chip"
                onClick={() => {
                  const headEntry = entries.find(e => e.commit.sha === headSha)
                  if (headEntry) {
                    this.props.onSelectCommit(headEntry.commit)
                  }
                }}
                title="Jump to HEAD commit"
              >
                HEAD
              </button>
            )}
            <button
              type="button"
              className="gw-icon-btn"
              onClick={this.props.onRefresh}
              title="Refresh commit graph"
            >
              <Octicon symbol={octicons.sync} />
            </button>
          </div>
        </div>

        <div className="gw-graph-col-headers">
          <div className="gw-col-graph" style={{ width: graphWidth }}>
            Graph
          </div>
          <div className="gw-col-message">Commit Message</div>
          <div className="gw-col-author">Author</div>
          <div className="gw-col-date">Date</div>
          <div className="gw-col-sha">SHA</div>
        </div>

        <div className="gw-graph-list-wrap">
          {this.props.loading && entries.length === 0 ? (
            <div className="gw-graph-empty">Loading commit graph…</div>
          ) : totalRows === 0 ? (
            <div className="gw-graph-empty">No commits found</div>
          ) : (
            <List
              rowCount={totalRows}
              rowHeight={GW_ROW_HEIGHT}
              rowRenderer={rowRenderer}
              selectedRows={selectedListRow >= 0 ? [selectedListRow] : []}
              scrollToRow={scrollToRow}
              invalidationProps={{
                entries,
                graphRows,
                wipStatus,
                selectedKind: this.props.selectedKind,
                selectedCommitSha: this.props.selectedCommitSha,
                filter: this.state.filter,
                scrollSeq: this.props.scrollToShaToken?.seq,
              }}
            />
          )}
        </div>
      </div>
    )
  }
}

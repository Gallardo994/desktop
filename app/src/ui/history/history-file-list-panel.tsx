import * as React from 'react'
import classNames from 'classnames'
import { IConstrainedValue } from '../../lib/app-state'
import { clamp } from '../../lib/clamp'
import {
  getFloatingCollapseDelayMs,
  getFloatingExpandDelayMs,
  getHistoryFilesFloating,
  setHistoryFilesFloating,
  subscribeHistoryFilesFloating,
} from '../../lib/fork-actions'
import { isLastPointerInsideRect } from '../../lib/floating-sidebar'
import { Octicon } from '../octicons'
import * as octicons from '../octicons/octicons.generated'
import { Resizable } from '../resizable'

const COLLAPSED_RAIL_WIDTH = 40

interface IHistoryFileListPanelProps {
  readonly commitSummaryWidth: IConstrainedValue
  readonly fileCount: number
  readonly onResize: (width: number) => void
  readonly onReset: () => void
  readonly lockExpanded?: boolean
  readonly children?: React.ReactNode
}

interface IHistoryFileListPanelState {
  readonly isFloating: boolean
  readonly isOverlayOpen: boolean
  readonly isResizing: boolean
}

export class HistoryFileListPanel extends React.Component<
  IHistoryFileListPanelProps,
  IHistoryFileListPanelState
> {
  private readonly drawerRef = React.createRef<HTMLDivElement>()
  private expandTimer: number | null = null
  private collapseTimer: number | null = null
  private isPointerInside = false
  private unsubscribeFloating: (() => void) | null = null
  private startX: number | null = null
  private startWidth: number | null = null

  public constructor(props: IHistoryFileListPanelProps) {
    super(props)
    this.state = {
      isFloating: getHistoryFilesFloating(),
      isOverlayOpen: false,
      isResizing: false,
    }
  }

  public componentDidMount(): void {
    this.unsubscribeFloating = subscribeHistoryFilesFloating(
      this.onFloatingModeChanged
    )
    window.addEventListener('mousedown', this.onWindowMouseDown, {
      capture: true,
      passive: true,
    })
  }

  public componentDidUpdate(prevProps: IHistoryFileListPanelProps): void {
    if (prevProps.lockExpanded && !this.props.lockExpanded) {
      this.isPointerInside = isLastPointerInsideRect(
        this.drawerRef.current?.getBoundingClientRect()
      )
      if (
        this.state.isFloating &&
        this.state.isOverlayOpen &&
        !this.isPointerInside &&
        !this.state.isResizing
      ) {
        this.scheduleCollapse()
      }
    }
  }

  public componentWillUnmount(): void {
    this.unsubscribeFloating?.()
    this.unsubscribeFloating = null
    window.removeEventListener('mousedown', this.onWindowMouseDown, true)
    this.clearTimers()
    this.stopGlobalResizeListeners()
  }

  private onWindowMouseDown = (e: MouseEvent): void => {
    if (
      !this.state.isFloating ||
      !this.state.isOverlayOpen ||
      this.state.isResizing ||
      this.props.lockExpanded
    ) {
      return
    }

    const rect = this.drawerRef.current?.getBoundingClientRect()
    if (
      rect != null &&
      e.clientX >= rect.left &&
      e.clientX <= rect.right &&
      e.clientY >= rect.top &&
      e.clientY <= rect.bottom
    ) {
      return
    }

    this.isPointerInside = false
    this.clearTimers()
    this.setState({ isOverlayOpen: false })
  }

  private onFloatingModeChanged = (isFloating: boolean): void => {
    this.clearTimers()
    this.stopGlobalResizeListeners()
    this.isPointerInside = false
    this.setState({
      isFloating,
      isOverlayOpen: false,
      isResizing: false,
    })
  }

  private onToggleFloatingMode = (
    e: React.MouseEvent<HTMLButtonElement>
  ): void => {
    e.stopPropagation()
    setHistoryFilesFloating(!this.state.isFloating)
  }

  private clearExpandTimer(): void {
    if (this.expandTimer !== null) {
      window.clearTimeout(this.expandTimer)
      this.expandTimer = null
    }
  }

  private clearCollapseTimer(): void {
    if (this.collapseTimer !== null) {
      window.clearTimeout(this.collapseTimer)
      this.collapseTimer = null
    }
  }

  private clearTimers(): void {
    this.clearExpandTimer()
    this.clearCollapseTimer()
  }

  private scheduleCollapse(): void {
    this.clearCollapseTimer()
    this.collapseTimer = window.setTimeout(() => {
      this.collapseTimer = null
      if (
        !this.isPointerInside &&
        !this.state.isResizing &&
        !this.props.lockExpanded
      ) {
        this.setState({ isOverlayOpen: false })
      }
    }, getFloatingCollapseDelayMs())
  }

  private onMouseEnter = (): void => {
    this.isPointerInside = true
    this.clearCollapseTimer()

    if (!this.state.isFloating || this.state.isOverlayOpen) {
      return
    }

    if (this.expandTimer === null) {
      this.expandTimer = window.setTimeout(() => {
        this.expandTimer = null
        if (this.isPointerInside && this.state.isFloating) {
          this.setState({ isOverlayOpen: true })
        }
      }, getFloatingExpandDelayMs())
    }
  }

  private onMouseLeave = (): void => {
    this.isPointerInside = false
    this.clearExpandTimer()

    if (
      !this.state.isFloating ||
      !this.state.isOverlayOpen ||
      this.state.isResizing ||
      this.props.lockExpanded
    ) {
      return
    }

    this.scheduleCollapse()
  }

  private onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>): void => {
    if (e.key === 'Escape' && this.state.isFloating && this.state.isOverlayOpen) {
      this.clearTimers()
      this.setState({ isOverlayOpen: false })
    }
  }

  private handleDragStart = (e: React.MouseEvent<HTMLButtonElement>): void => {
    this.startX = e.clientX
    this.startWidth = clamp(this.props.commitSummaryWidth)
    this.clearCollapseTimer()
    this.setState({ isResizing: true })

    document.addEventListener('mousemove', this.handleDragMove)
    document.addEventListener('mouseup', this.handleDragStop)
    e.preventDefault()
  }

  private handleDragMove = (e: MouseEvent): void => {
    if (this.startWidth === null || this.startX === null) {
      return
    }

    const { min, max } = this.props.commitSummaryWidth
    const newWidth = clamp(this.startWidth + (e.clientX - this.startX), min, max)
    this.props.onResize(newWidth)
    e.preventDefault()
  }

  private stopGlobalResizeListeners(): void {
    document.removeEventListener('mousemove', this.handleDragMove)
    document.removeEventListener('mouseup', this.handleDragStop)
  }

  private handleDragStop = (e: MouseEvent): void => {
    this.stopGlobalResizeListeners()
    this.startX = null
    this.startWidth = null

    const rect = this.drawerRef.current?.getBoundingClientRect()
    this.isPointerInside =
      rect != null &&
      e.clientX >= rect.left &&
      e.clientX <= rect.right &&
      e.clientY >= rect.top &&
      e.clientY <= rect.bottom

    this.setState({ isResizing: false }, () => {
      if (
        this.state.isFloating &&
        this.state.isOverlayOpen &&
        !this.isPointerInside &&
        !this.props.lockExpanded
      ) {
        this.scheduleCollapse()
      }
    })
    e.preventDefault()
  }

  private renderHeader(): JSX.Element | null {
    const { fileCount } = this.props
    const { isFloating, isOverlayOpen } = this.state

    if (fileCount === 0 && !isFloating) {
      return null
    }

    const filesPlural = fileCount === 1 ? 'file' : 'files'
    const isCollapsed = isFloating && !isOverlayOpen

    return (
      <div
        className={classNames('file-list-header history-file-list-header', {
          compact: isCollapsed,
        })}
        title={
          isCollapsed
            ? `${fileCount} changed ${filesPlural} — hover to expand`
            : undefined
        }
      >
        <span className="file-list-header-title">
          <span className="file-list-header-count">{fileCount}</span>
          <span className="file-list-header-suffix">
            {` changed ${filesPlural}`}
          </span>
        </span>
        <button
          type="button"
          tabIndex={isCollapsed ? -1 : 0}
          className={classNames('file-list-mode-toggle', {
            floating: isFloating,
          })}
          onClick={this.onToggleFloatingMode}
          title={
            isFloating
              ? 'Pin file list (switch to fixed mode)'
              : 'Unpin file list (switch to floating mode)'
          }
          aria-label={
            isFloating
              ? 'Switch History file list to fixed mode'
              : 'Switch History file list to floating mode'
          }
          aria-pressed={isFloating}
        >
          <Octicon symbol={isFloating ? octicons.pinSlash : octicons.pin} />
        </button>
      </div>
    )
  }

  public render(): JSX.Element {
    const { commitSummaryWidth, onResize, onReset, children } = this.props
    const { isFloating, isOverlayOpen, isResizing } = this.state

    if (!isFloating) {
      return (
        <Resizable
          width={commitSummaryWidth.value}
          minimumWidth={commitSummaryWidth.min}
          maximumWidth={commitSummaryWidth.max}
          onResize={onResize}
          onReset={onReset}
          description="Selected commit file list"
        >
          {this.renderHeader()}
          {children}
        </Resizable>
      )
    }

    const expandedWidth = clamp(commitSummaryWidth)
    const drawerWidth = isOverlayOpen ? expandedWidth : COLLAPSED_RAIL_WIDTH

    return (
      <div
        className={classNames('history-file-list-floating-slot', {
          expanded: isOverlayOpen,
          resizing: isResizing,
        })}
        style={{ width: COLLAPSED_RAIL_WIDTH }}
      >
        <div
          ref={this.drawerRef}
          className={classNames('history-file-list-floating-drawer', {
            expanded: isOverlayOpen,
            collapsed: !isOverlayOpen,
            resizing: isResizing,
          })}
          style={{ width: drawerWidth }}
          onMouseEnter={this.onMouseEnter}
          onMouseLeave={this.onMouseLeave}
          onKeyDown={this.onKeyDown}
        >
          {this.renderHeader()}
          {children}
          {isOverlayOpen && (
            <button
              type="button"
              tabIndex={-1}
              onMouseDown={this.handleDragStart}
              onDoubleClick={onReset}
              className="resize-handle"
              aria-label="Resize handle"
            />
          )}
        </div>
      </div>
    )
  }
}

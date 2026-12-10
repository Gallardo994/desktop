import * as React from 'react'
import classNames from 'classnames'
import { IConstrainedValue } from '../lib/app-state'
import { clamp } from '../lib/clamp'
import {
  collapseFloatingSidebarNow,
  expandFloatingSidebarNow,
  getFloatingSidebarState,
  IFloatingSidebarState,
  onFloatingSidebarPointerEnter,
  onFloatingSidebarPointerLeave,
  registerFloatingSidebarZone,
  setFloatingSidebarLock,
  setFloatingSidebarResizing,
  SIDEBAR_COLLAPSED_WIDTH,
  subscribeFloatingSidebar,
  toggleSidebarFloating,
} from '../lib/floating-sidebar'
import { Octicon } from './octicons'
import * as octicons from './octicons/octicons.generated'
import { Resizable } from './resizable'

function isEditableElement(el: EventTarget | null): boolean {
  if (!(el instanceof HTMLElement)) {
    return false
  }
  const tag = el.tagName
  return (
    tag === 'INPUT' ||
    tag === 'TEXTAREA' ||
    tag === 'SELECT' ||
    el.isContentEditable
  )
}

interface IFloatingToolbarSidebarSectionProps {
  readonly width: number
  readonly isFoldoutOpen: boolean
  readonly children?: React.ReactNode
}

export class FloatingToolbarSidebarSection extends React.Component<
  IFloatingToolbarSidebarSectionProps,
  IFloatingSidebarState
> {
  private readonly drawerRef = React.createRef<HTMLDivElement>()
  private unsubscribe: (() => void) | null = null
  private unregisterZone: (() => void) | null = null

  public constructor(props: IFloatingToolbarSidebarSectionProps) {
    super(props)
    this.state = getFloatingSidebarState()
  }

  public componentDidMount(): void {
    this.unsubscribe = subscribeFloatingSidebar(state => this.setState(state))
    this.unregisterZone = registerFloatingSidebarZone('toolbar', () =>
      this.drawerRef.current?.getBoundingClientRect()
    )
    if (this.props.isFoldoutOpen) {
      setFloatingSidebarLock('foldout', true)
      expandFloatingSidebarNow()
    }
  }

  public componentDidUpdate(
    prevProps: IFloatingToolbarSidebarSectionProps
  ): void {
    if (prevProps.isFoldoutOpen !== this.props.isFoldoutOpen) {
      setFloatingSidebarLock('foldout', this.props.isFoldoutOpen)
      if (this.props.isFoldoutOpen) {
        expandFloatingSidebarNow()
      }
    }
  }

  public componentWillUnmount(): void {
    this.unsubscribe?.()
    this.unsubscribe = null
    this.unregisterZone?.()
    this.unregisterZone = null
    setFloatingSidebarLock('foldout', false)
    onFloatingSidebarPointerLeave('toolbar')
  }

  private onMouseEnter = (): void => {
    onFloatingSidebarPointerEnter('toolbar')
  }

  private onMouseLeave = (): void => {
    onFloatingSidebarPointerLeave('toolbar')
  }

  public render(): JSX.Element {
    const { width, isFoldoutOpen, children } = this.props
    const { isFloating, isExpanded, isResizing } = this.state

    if (!isFloating) {
      return (
        <div className="sidebar-section" style={{ width }}>
          {children}
        </div>
      )
    }

    const drawerWidth =
      isExpanded || isFoldoutOpen ? width : SIDEBAR_COLLAPSED_WIDTH

    return (
      <div
        className={classNames('sidebar-section sidebar-section-floating-slot', {
          expanded: isExpanded || isFoldoutOpen,
          'foldout-open': isFoldoutOpen,
        })}
        style={{ width: SIDEBAR_COLLAPSED_WIDTH }}
      >
        <div
          ref={this.drawerRef}
          className={classNames('sidebar-section-floating-drawer', {
            expanded: isExpanded || isFoldoutOpen,
            collapsed: !isExpanded && !isFoldoutOpen,
            resizing: isResizing,
            'foldout-open': isFoldoutOpen,
          })}
          style={{ width: drawerWidth }}
          onMouseEnter={this.onMouseEnter}
          onMouseLeave={this.onMouseLeave}
        >
          {children}
        </div>
      </div>
    )
  }
}

interface IFloatingSidebarPanelProps {
  readonly sidebarWidth: IConstrainedValue
  readonly onResize: (width: number) => void
  readonly onReset: () => void
  readonly lockExpanded?: boolean
  readonly tabs: JSX.Element
  readonly children?: React.ReactNode
}

export class FloatingSidebarPanel extends React.Component<
  IFloatingSidebarPanelProps,
  IFloatingSidebarState
> {
  private readonly drawerRef = React.createRef<HTMLDivElement>()
  private unsubscribe: (() => void) | null = null
  private unregisterZone: (() => void) | null = null
  private startX: number | null = null
  private startWidth: number | null = null
  private blurRafId: number | null = null

  public constructor(props: IFloatingSidebarPanelProps) {
    super(props)
    this.state = getFloatingSidebarState()
  }

  public componentDidMount(): void {
    this.unsubscribe = subscribeFloatingSidebar(state => this.setState(state))
    this.unregisterZone = registerFloatingSidebarZone('sidebar', () =>
      this.drawerRef.current?.getBoundingClientRect()
    )
    if (this.props.lockExpanded) {
      setFloatingSidebarLock('compare-branch-list', true)
    }
  }

  public componentDidUpdate(prevProps: IFloatingSidebarPanelProps): void {
    if (prevProps.lockExpanded !== this.props.lockExpanded) {
      setFloatingSidebarLock(
        'compare-branch-list',
        Boolean(this.props.lockExpanded)
      )
    }
  }

  public componentWillUnmount(): void {
    this.unsubscribe?.()
    this.unsubscribe = null
    this.unregisterZone?.()
    this.unregisterZone = null
    this.stopGlobalResizeListeners()
    if (this.blurRafId !== null) {
      window.cancelAnimationFrame(this.blurRafId)
      this.blurRafId = null
    }
    setFloatingSidebarLock('compare-branch-list', false)
    setFloatingSidebarLock('input-focus', false)
    onFloatingSidebarPointerLeave('sidebar')
  }

  private onToggleFloatingMode = (
    e: React.MouseEvent<HTMLButtonElement>
  ): void => {
    e.stopPropagation()
    toggleSidebarFloating()
  }

  private onMouseEnter = (): void => {
    onFloatingSidebarPointerEnter('sidebar')
  }

  private onMouseLeave = (): void => {
    onFloatingSidebarPointerLeave('sidebar')
  }

  private onFocusCapture = (e: React.FocusEvent<HTMLDivElement>): void => {
    if (this.blurRafId !== null) {
      window.cancelAnimationFrame(this.blurRafId)
      this.blurRafId = null
    }
    if (isEditableElement(e.target)) {
      setFloatingSidebarLock('input-focus', true)
    }
  }

  private onBlurCapture = (): void => {
    if (this.blurRafId !== null) {
      window.cancelAnimationFrame(this.blurRafId)
    }
    this.blurRafId = window.requestAnimationFrame(() => {
      this.blurRafId = null
      const active = document.activeElement
      const stillEditingInside =
        this.drawerRef.current != null &&
        active != null &&
        this.drawerRef.current.contains(active) &&
        isEditableElement(active)
      setFloatingSidebarLock('input-focus', stillEditingInside)
    })
  }

  private onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>): void => {
    if (
      e.key === 'Escape' &&
      !e.defaultPrevented &&
      this.state.isFloating &&
      this.state.isExpanded &&
      !this.props.lockExpanded
    ) {
      if (
        document.activeElement instanceof HTMLElement &&
        this.drawerRef.current?.contains(document.activeElement) &&
        isEditableElement(document.activeElement)
      ) {
        document.activeElement.blur()
      }
      setFloatingSidebarLock('input-focus', false)
      collapseFloatingSidebarNow()
    }
  }

  private handleDragStart = (e: React.MouseEvent<HTMLButtonElement>): void => {
    this.startX = e.clientX
    this.startWidth = clamp(this.props.sidebarWidth)
    setFloatingSidebarResizing(true)

    document.addEventListener('mousemove', this.handleDragMove)
    document.addEventListener('mouseup', this.handleDragStop)
    e.preventDefault()
  }

  private handleDragMove = (e: MouseEvent): void => {
    if (this.startWidth === null || this.startX === null) {
      return
    }

    const { min, max } = this.props.sidebarWidth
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
    const pointerInside =
      rect != null &&
      e.clientX >= rect.left &&
      e.clientX <= rect.right &&
      e.clientY >= rect.top &&
      e.clientY <= rect.bottom

    setFloatingSidebarResizing(false, pointerInside)
    e.preventDefault()
  }

  private renderTabsRow(): JSX.Element {
    const { isFloating, isExpanded } = this.state
    return (
      <div className="sidebar-tabs-row">
        {this.props.tabs}
        <button
          type="button"
          tabIndex={isFloating && !isExpanded ? -1 : 0}
          className={classNames('file-list-mode-toggle sidebar-mode-toggle', {
            floating: isFloating,
          })}
          onClick={this.onToggleFloatingMode}
          title={
            isFloating
              ? 'Pin left sidebar (switch to fixed mode)'
              : 'Unpin left sidebar (switch to floating mode)'
          }
          aria-label={
            isFloating
              ? 'Switch left sidebar to fixed mode'
              : 'Switch left sidebar to floating mode'
          }
          aria-pressed={isFloating}
        >
          <Octicon symbol={isFloating ? octicons.pinSlash : octicons.pin} />
        </button>
      </div>
    )
  }

  public render(): JSX.Element {
    const { sidebarWidth, onResize, onReset, children } = this.props
    const { isFloating, isExpanded, isResizing } = this.state

    if (!isFloating) {
      return (
        <Resizable
          id="repository-sidebar"
          width={sidebarWidth.value}
          maximumWidth={sidebarWidth.max}
          minimumWidth={sidebarWidth.min}
          onReset={onReset}
          onResize={onResize}
          description="Repository sidebar"
        >
          {this.renderTabsRow()}
          {children}
        </Resizable>
      )
    }

    const expandedWidth = clamp(sidebarWidth)
    const drawerWidth = isExpanded ? expandedWidth : SIDEBAR_COLLAPSED_WIDTH

    return (
      <div
        className={classNames('repository-sidebar-floating-slot', {
          expanded: isExpanded,
          resizing: isResizing,
        })}
        style={{ width: SIDEBAR_COLLAPSED_WIDTH }}
      >
        <div
          id="repository-sidebar"
          ref={this.drawerRef}
          className={classNames('repository-sidebar-floating-drawer', {
            expanded: isExpanded,
            collapsed: !isExpanded,
            resizing: isResizing,
          })}
          style={{ width: drawerWidth }}
          onMouseEnter={this.onMouseEnter}
          onMouseLeave={this.onMouseLeave}
          onFocusCapture={this.onFocusCapture}
          onBlurCapture={this.onBlurCapture}
          onKeyDown={this.onKeyDown}
        >
          {this.renderTabsRow()}
          {children}
          {isExpanded && (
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

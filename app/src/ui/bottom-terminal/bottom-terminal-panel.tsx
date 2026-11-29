import * as React from 'react'
import * as Path from 'path'
import classNames from 'classnames'
import {
  formatGitCommand,
  gitCommandLogStore,
  IGitCommandLogEntry,
} from '../../lib/git/command-log'
import { ApplicationTheme } from '../lib/application-theme'
import { GitCommandLogView } from './git-command-log-view'
import { InteractiveTerminalView } from './interactive-terminal-view'
import { StashesView } from './stashes-view'
import { ReflogView } from './reflog-view'

export type BottomTerminalTab = 'commands' | 'terminal' | 'stashes' | 'reflog'

interface IBottomTerminalPanelProps {
  readonly repositoryPath: string | null
  readonly theme: ApplicationTheme
  readonly onRefreshRepository?: () => void
}

interface IBottomTerminalPanelState {
  readonly isOpen: boolean
  readonly activeTab: BottomTerminalTab
  readonly height: number
  readonly entries: ReadonlyArray<IGitCommandLogEntry>
  readonly hideBackground: boolean
  readonly mutationsOnly: boolean
  readonly filterText: string
  readonly reflogFilterText: string
  readonly mountedTerminalKeys: ReadonlyArray<string>
  readonly restartTokens: Readonly<Record<string, number>>
  readonly stashCount: number
}

const OPEN_STORAGE_KEY = 'bottom-terminal-open'
const HEIGHT_STORAGE_KEY = 'bottom-terminal-height'
const TAB_STORAGE_KEY = 'bottom-terminal-tab'
const HOME_KEY = '__home__'
const MIN_HEIGHT = 140
const MAX_HEIGHT = 600
const DEFAULT_HEIGHT = 250

function readStoredOpen(): boolean {
  return localStorage.getItem(OPEN_STORAGE_KEY) === 'true'
}

function readStoredHeight(): number {
  const raw = localStorage.getItem(HEIGHT_STORAGE_KEY)
  const parsed = raw ? parseInt(raw, 10) : NaN
  if (Number.isFinite(parsed) && parsed >= MIN_HEIGHT && parsed <= MAX_HEIGHT) {
    return parsed
  }
  return DEFAULT_HEIGHT
}

function readStoredTab(): BottomTerminalTab {
  const raw = localStorage.getItem(TAB_STORAGE_KEY)
  if (raw === 'terminal' || raw === 'stashes' || raw === 'reflog') {
    return raw
  }
  return 'commands'
}

function terminalKeyFor(repositoryPath: string | null): string {
  return repositoryPath ?? HOME_KEY
}

export class BottomTerminalPanel extends React.Component<
  IBottomTerminalPanelProps,
  IBottomTerminalPanelState
> {
  private unsubscribeLog: (() => void) | null = null
  private stashesViewRef = React.createRef<StashesView>()
  private reflogViewRef = React.createRef<ReflogView>()
  private dragging = false
  private dragStartY = 0
  private dragStartHeight = DEFAULT_HEIGHT

  public constructor(props: IBottomTerminalPanelProps) {
    super(props)
    const isOpen = readStoredOpen()
    const activeTab = readStoredTab()
    const initialKey = terminalKeyFor(props.repositoryPath)
    this.state = {
      isOpen,
      activeTab,
      height: readStoredHeight(),
      entries: gitCommandLogStore.getEntries(),
      hideBackground: true,
      mutationsOnly: false,
      filterText: '',
      reflogFilterText: '',
      mountedTerminalKeys:
        isOpen && activeTab === 'terminal' ? [initialKey] : [],
      restartTokens: {},
      stashCount: 0,
    }
  }

  public toggle = (): void => {
    this.setState(prev => {
      const nextOpen = !prev.isOpen
      localStorage.setItem(OPEN_STORAGE_KEY, String(nextOpen))
      if (!nextOpen) {
        this.stopDragging()
      }
      const key = terminalKeyFor(this.props.repositoryPath)
      const shouldMount = nextOpen && prev.activeTab === 'terminal'
      const mountedTerminalKeys =
        shouldMount && !prev.mountedTerminalKeys.includes(key)
          ? [...prev.mountedTerminalKeys, key]
          : prev.mountedTerminalKeys
      return {
        isOpen: nextOpen,
        mountedTerminalKeys,
      }
    })
  }

  public openTab = (tab: BottomTerminalTab): void => {
    localStorage.setItem(OPEN_STORAGE_KEY, 'true')
    localStorage.setItem(TAB_STORAGE_KEY, tab)
    const key = terminalKeyFor(this.props.repositoryPath)
    this.setState(prev => ({
      isOpen: true,
      activeTab: tab,
      mountedTerminalKeys:
        tab === 'terminal' && !prev.mountedTerminalKeys.includes(key)
          ? [...prev.mountedTerminalKeys, key]
          : prev.mountedTerminalKeys,
    }))
  }

  public componentDidMount(): void {
    this.unsubscribeLog = gitCommandLogStore.subscribe(entries => {
      this.setState({ entries })
    })
  }

  public componentDidUpdate(prevProps: IBottomTerminalPanelProps): void {
    if (
      prevProps.repositoryPath !== this.props.repositoryPath &&
      this.state.isOpen &&
      this.state.activeTab === 'terminal'
    ) {
      this.ensureTerminalMounted(terminalKeyFor(this.props.repositoryPath))
    }
  }

  public componentWillUnmount(): void {
    this.unsubscribeLog?.()
    this.stopDragging()
  }

  private ensureTerminalMounted(key: string): void {
    this.setState(prev => {
      if (prev.mountedTerminalKeys.includes(key)) {
        return null
      }
      return {
        mountedTerminalKeys: [...prev.mountedTerminalKeys, key],
      }
    })
  }

  private selectTab = (tab: BottomTerminalTab): void => {
    localStorage.setItem(TAB_STORAGE_KEY, tab)
    const key = terminalKeyFor(this.props.repositoryPath)
    this.setState(prev => ({
      activeTab: tab,
      mountedTerminalKeys:
        tab === 'terminal' && !prev.mountedTerminalKeys.includes(key)
          ? [...prev.mountedTerminalKeys, key]
          : prev.mountedTerminalKeys,
    }))
  }

  private onResizeMouseDown = (e: React.MouseEvent): void => {
    e.preventDefault()
    this.dragging = true
    this.dragStartY = e.clientY
    this.dragStartHeight = this.state.height
    window.addEventListener('mousemove', this.onResizeMouseMove)
    window.addEventListener('mouseup', this.onResizeMouseUp)
  }

  private onResizeMouseMove = (e: MouseEvent): void => {
    if (!this.dragging) {
      return
    }
    const delta = this.dragStartY - e.clientY
    const nextHeight = Math.max(
      MIN_HEIGHT,
      Math.min(MAX_HEIGHT, this.dragStartHeight + delta)
    )
    this.setState({ height: nextHeight })
  }

  private onResizeMouseUp = (): void => {
    if (!this.dragging) {
      return
    }
    localStorage.setItem(HEIGHT_STORAGE_KEY, String(this.state.height))
    this.stopDragging()
  }

  private stopDragging(): void {
    this.dragging = false
    window.removeEventListener('mousemove', this.onResizeMouseMove)
    window.removeEventListener('mouseup', this.onResizeMouseUp)
  }

  private onClearLog = (): void => {
    gitCommandLogStore.clear()
  }

  private onRestartTerminal = (): void => {
    const key = terminalKeyFor(this.props.repositoryPath)
    this.setState(prev => ({
      restartTokens: {
        ...prev.restartTokens,
        [key]: (prev.restartTokens[key] ?? 0) + 1,
      },
    }))
  }

  private onRefreshStashes = (): void => {
    this.stashesViewRef.current?.refresh()
  }

  private onRefreshReflog = (): void => {
    this.reflogViewRef.current?.refresh()
  }

  private onStashCountChanged = (stashCount: number): void => {
    this.setState({ stashCount })
  }

  private renderCollapsedBar() {
    const { entries, stashCount } = this.state
    const reversed = [...entries].reverse()
    const lastEntry =
      reversed.find(e => !e.isReadOnly && !e.isBackgroundTask) ??
      reversed.find(e => !e.isBackgroundTask) ??
      entries[entries.length - 1]

    return (
      <div
        id="bottom-terminal-bar"
        className="collapsed"
        onClick={this.toggle}
        title="Toggle Terminal, Git Commands & Stashes (Ctrl+`)"
      >
        <div className="bar-left">
          <span className="terminal-glyph">&gt;_</span>
          <span className="bar-title">Terminal</span>
          <span className="shortcut-hint">Ctrl+`</span>
          {stashCount > 0 && (
            <span className="bar-stash-badge">
              {stashCount} {stashCount === 1 ? 'stash' : 'stashes'}
            </span>
          )}
        </div>
        {lastEntry && (
          <div className="bar-last-command">
            <span className={classNames('status-dot', lastEntry.status)} />
            <span className="last-command-text">
              {formatGitCommand(lastEntry.args)}
            </span>
            {lastEntry.durationMs !== undefined && (
              <span className="last-command-duration">
                {lastEntry.durationMs}ms
              </span>
            )}
          </div>
        )}
        <div className="bar-right">
          <span className="expand-chevron">▴</span>
        </div>
      </div>
    )
  }

  public render() {
    const {
      isOpen,
      activeTab,
      height,
      entries,
      hideBackground,
      mutationsOnly,
      filterText,
      reflogFilterText,
      mountedTerminalKeys,
      restartTokens,
      stashCount,
    } = this.state
    const { repositoryPath, theme } = this.props
    const activeTerminalKey = terminalKeyFor(repositoryPath)
    const repoName = repositoryPath ? Path.basename(repositoryPath) : 'Home'

    return (
      <>
        {!isOpen && this.renderCollapsedBar()}
        <div
          id="bottom-terminal-panel"
          style={{
            height,
            display: isOpen ? 'flex' : 'none',
          }}
        >
          <div
            className="bottom-terminal-resize-handle"
            onMouseDown={this.onResizeMouseDown}
          />
          <div className="bottom-terminal-header">
            <div className="bottom-terminal-tabs">
              <button
                type="button"
                className={classNames('bottom-terminal-tab', {
                  active: activeTab === 'commands',
                })}
                onClick={() => this.selectTab('commands')}
              >
                Git Commands
                <span className="tab-count">{entries.length}</span>
              </button>
              <button
                type="button"
                className={classNames('bottom-terminal-tab', {
                  active: activeTab === 'terminal',
                })}
                onClick={() => this.selectTab('terminal')}
              >
                Terminal
                <span className="tab-repo-name">{repoName}</span>
                {mountedTerminalKeys.length > 1 && (
                  <span className="tab-count">
                    {mountedTerminalKeys.length}
                  </span>
                )}
              </button>
              <button
                type="button"
                className={classNames('bottom-terminal-tab', {
                  active: activeTab === 'stashes',
                })}
                onClick={() => this.selectTab('stashes')}
              >
                Stashes
                {stashCount > 0 && (
                  <span className="tab-count">{stashCount}</span>
                )}
              </button>
              <button
                type="button"
                className={classNames('bottom-terminal-tab', {
                  active: activeTab === 'reflog',
                })}
                onClick={() => this.selectTab('reflog')}
              >
                Reflog
              </button>
            </div>

            <div className="bottom-terminal-actions">
              {activeTab === 'commands' && (
                <>
                  <label className="header-checkbox">
                    <input
                      type="checkbox"
                      checked={hideBackground}
                      onChange={e =>
                        this.setState({ hideBackground: e.target.checked })
                      }
                    />
                    Hide background
                  </label>
                  <label className="header-checkbox">
                    <input
                      type="checkbox"
                      checked={mutationsOnly}
                      onChange={e =>
                        this.setState({ mutationsOnly: e.target.checked })
                      }
                    />
                    Mutations only
                  </label>
                  <input
                    type="text"
                    className="header-filter-input"
                    placeholder="Filter commands…"
                    value={filterText}
                    onChange={e =>
                      this.setState({ filterText: e.target.value })
                    }
                  />
                  <button
                    type="button"
                    className="header-action-button"
                    onClick={this.onClearLog}
                  >
                    Clear
                  </button>
                </>
              )}
              {activeTab === 'terminal' && (
                <>
                  {this.props.onRefreshRepository && (
                    <button
                      type="button"
                      className="header-action-button"
                      onClick={this.props.onRefreshRepository}
                      title="Refresh repository state in GitHub Desktop"
                    >
                      Refresh
                    </button>
                  )}
                  <button
                    type="button"
                    className="header-action-button"
                    onClick={this.onRestartTerminal}
                    title={`Restart shell in ${repoName}`}
                  >
                    Restart
                  </button>
                </>
              )}
              {activeTab === 'stashes' && (
                <button
                  type="button"
                  className="header-action-button"
                  onClick={this.onRefreshStashes}
                  title="Refresh stash list"
                >
                  Refresh
                </button>
              )}
              {activeTab === 'reflog' && (
                <>
                  <input
                    type="text"
                    className="header-filter-input"
                    placeholder="Filter reflog…"
                    value={reflogFilterText}
                    onChange={e =>
                      this.setState({ reflogFilterText: e.target.value })
                    }
                  />
                  <button
                    type="button"
                    className="header-action-button"
                    onClick={this.onRefreshReflog}
                    title="Refresh reflog"
                  >
                    Refresh
                  </button>
                </>
              )}
              <button
                type="button"
                className="header-action-button collapse-button"
                onClick={this.toggle}
                title="Hide Terminal (Ctrl+`)"
              >
                ▾
              </button>
            </div>
          </div>

          <div className="bottom-terminal-body">
            <div
              className="bottom-terminal-pane"
              style={{ display: activeTab === 'commands' ? 'flex' : 'none' }}
            >
              <GitCommandLogView
                entries={entries}
                hideBackground={hideBackground}
                mutationsOnly={mutationsOnly}
                filterText={filterText}
              />
            </div>

            {mountedTerminalKeys.map(termKey => {
              const isTerminalVisible =
                isOpen &&
                activeTab === 'terminal' &&
                termKey === activeTerminalKey
              return (
                <div
                  key={termKey}
                  className="bottom-terminal-pane terminal-pane"
                  style={{ display: isTerminalVisible ? 'flex' : 'none' }}
                >
                  <InteractiveTerminalView
                    sessionId={`term:${termKey}`}
                    cwd={termKey === HOME_KEY ? '' : termKey}
                    isVisible={isTerminalVisible}
                    theme={theme}
                    restartToken={restartTokens[termKey] ?? 0}
                    onCommandSubmitted={this.props.onRefreshRepository}
                  />
                </div>
              )
            })}

            <div
              className="bottom-terminal-pane"
              style={{ display: activeTab === 'stashes' ? 'flex' : 'none' }}
            >
              <StashesView
                ref={this.stashesViewRef}
                repositoryPath={repositoryPath}
                isVisible={isOpen && activeTab === 'stashes'}
                onRefreshRepository={this.props.onRefreshRepository}
                onCountChanged={this.onStashCountChanged}
              />
            </div>

            <div
              className="bottom-terminal-pane"
              style={{ display: activeTab === 'reflog' ? 'flex' : 'none' }}
            >
              <ReflogView
                ref={this.reflogViewRef}
                repositoryPath={repositoryPath}
                isVisible={isOpen && activeTab === 'reflog'}
                filterText={reflogFilterText}
                onRefreshRepository={this.props.onRefreshRepository}
              />
            </div>
          </div>
        </div>
      </>
    )
  }
}

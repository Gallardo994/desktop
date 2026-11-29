import * as React from 'react'
import { Terminal as XTermTerminal, ITheme } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { IpcRendererEvent } from 'electron'
import * as ipcRenderer from '../../lib/ipc-renderer'
import { getMonospaceFontFamily } from '../get-monospace-font-family'
import { ApplicationTheme } from '../lib/application-theme'

interface IInteractiveTerminalViewProps {
  readonly sessionId: string
  readonly cwd: string
  readonly isVisible: boolean
  readonly theme: ApplicationTheme
  readonly restartToken: number
  readonly onCommandSubmitted?: () => void
}

const DARK_THEME: ITheme = {
  background: '#0d1117',
  foreground: '#e6edf3',
  cursor: '#58a6ff',
  cursorAccent: '#0d1117',
  selectionBackground: 'rgba(88, 166, 255, 0.3)',
  black: '#484f58',
  red: '#ff7b72',
  green: '#3fb950',
  yellow: '#d29922',
  blue: '#58a6ff',
  magenta: '#bc8cff',
  cyan: '#39c5cf',
  white: '#b1bac4',
  brightBlack: '#6e7681',
  brightRed: '#ffa198',
  brightGreen: '#56d364',
  brightYellow: '#e3b341',
  brightBlue: '#79c0ff',
  brightMagenta: '#d2a8ff',
  brightCyan: '#56d4dd',
  brightWhite: '#f0f6fc',
}

const LIGHT_THEME: ITheme = {
  background: '#ffffff',
  foreground: '#24292f',
  cursor: '#0969da',
  cursorAccent: '#ffffff',
  selectionBackground: 'rgba(9, 105, 218, 0.2)',
  black: '#24292f',
  red: '#cf222e',
  green: '#116329',
  yellow: '#4d2d00',
  blue: '#0969da',
  magenta: '#8250df',
  cyan: '#1b7c83',
  white: '#6e7781',
  brightBlack: '#57606a',
  brightRed: '#a40e26',
  brightGreen: '#1a7f37',
  brightYellow: '#633c01',
  brightBlue: '#218bff',
  brightMagenta: '#a475f9',
  brightCyan: '#3192aa',
  brightWhite: '#8c959f',
}

export class InteractiveTerminalView extends React.Component<IInteractiveTerminalViewProps> {
  private containerRef = React.createRef<HTMLDivElement>()
  private terminal: XTermTerminal | null = null
  private fitAddon: FitAddon | null = null
  private resizeObserver: ResizeObserver | null = null
  private spawned = false
  private refreshTimer: number | null = null

  public componentDidMount(): void {
    this.initTerminal()
    ipcRenderer.on('terminal-data', this.onTerminalData)
    ipcRenderer.on('terminal-exit', this.onTerminalExit)

    if (this.props.isVisible) {
      this.ensureSpawned()
    }
  }

  public componentDidUpdate(prevProps: IInteractiveTerminalViewProps): void {
    if (prevProps.theme !== this.props.theme && this.terminal) {
      this.terminal.options.theme = this.getXtermTheme()
    }

    if (prevProps.restartToken !== this.props.restartToken) {
      this.restartShell()
      return
    }

    if (!prevProps.isVisible && this.props.isVisible) {
      if (!this.spawned) {
        this.ensureSpawned()
      } else {
        this.fitAndFocus()
      }
    }
  }

  public componentWillUnmount(): void {
    if (this.refreshTimer !== null) {
      window.clearTimeout(this.refreshTimer)
    }
    ipcRenderer.removeListener('terminal-data', this.onTerminalData)
    ipcRenderer.removeListener('terminal-exit', this.onTerminalExit)
    ipcRenderer.send('terminal-kill', this.props.sessionId)
    this.resizeObserver?.disconnect()
    this.terminal?.dispose()
  }

  private getXtermTheme(): ITheme {
    return this.props.theme === ApplicationTheme.Dark ? DARK_THEME : LIGHT_THEME
  }

  private initTerminal(): void {
    const container = this.containerRef.current
    if (!container) {
      return
    }

    const terminal = new XTermTerminal({
      fontFamily: getMonospaceFontFamily(),
      fontSize: 12,
      lineHeight: 1.25,
      cursorBlink: true,
      scrollback: 5000,
      theme: this.getXtermTheme(),
    })

    const fitAddon = new FitAddon()
    terminal.loadAddon(fitAddon)

    terminal.attachCustomKeyEventHandler((event: KeyboardEvent) => {
      if (event.ctrlKey && event.key === '`') {
        return false
      }
      return true
    })

    terminal.open(container)

    terminal.onData(data => {
      if (!this.spawned) {
        return
      }
      ipcRenderer.send('terminal-write', this.props.sessionId, data)
      if (data.includes('\r')) {
        this.scheduleRepoRefresh()
      }
    })

    terminal.onResize(({ cols, rows }) => {
      if (this.spawned) {
        ipcRenderer.send('terminal-resize', this.props.sessionId, cols, rows)
      }
    })

    this.resizeObserver = new ResizeObserver(() => {
      if (this.props.isVisible) {
        this.safeFit()
      }
    })
    this.resizeObserver.observe(container)

    this.terminal = terminal
    this.fitAddon = fitAddon
  }

  private scheduleRepoRefresh(): void {
    if (!this.props.onCommandSubmitted) {
      return
    }
    if (this.refreshTimer !== null) {
      window.clearTimeout(this.refreshTimer)
    }
    this.refreshTimer = window.setTimeout(() => {
      this.props.onCommandSubmitted?.()
    }, 650)
  }

  private safeFit(): void {
    try {
      this.fitAddon?.fit()
    } catch {
      return
    }
  }

  private fitAndFocus(): void {
    window.requestAnimationFrame(() => {
      this.safeFit()
      this.terminal?.focus()
    })
  }

  private async ensureSpawned(): Promise<void> {
    if (this.spawned || !this.terminal) {
      return
    }
    this.spawned = true
    this.safeFit()

    const cols = this.terminal.cols || 80
    const rows = this.terminal.rows || 14
    const result = await ipcRenderer.invoke(
      'terminal-spawn',
      this.props.sessionId,
      this.props.cwd,
      cols,
      rows
    )

    if (!result.ok) {
      this.spawned = false
      this.terminal.writeln(
        `\r\n\x1b[31mFailed to start shell: ${result.error ?? 'Unknown error'}\x1b[0m`
      )
      return
    }

    this.fitAndFocus()
  }

  private restartShell(): void {
    this.spawned = false
    ipcRenderer.send('terminal-kill', this.props.sessionId)
    this.terminal?.reset()
    this.ensureSpawned()
  }

  private onTerminalData = (
    _: IpcRendererEvent,
    sessionId: string,
    data: string
  ): void => {
    if (sessionId !== this.props.sessionId) {
      return
    }
    this.terminal?.write(data)
  }

  private onTerminalExit = (
    _: IpcRendererEvent,
    sessionId: string,
    exitCode: number
  ): void => {
    if (sessionId !== this.props.sessionId) {
      return
    }
    this.spawned = false
    this.terminal?.writeln(
      `\r\n\x1b[90m[Process exited with code ${exitCode}. Click Restart to start a new shell.]\x1b[0m`
    )
  }

  public render() {
    return (
      <div
        className="interactive-terminal-container"
        ref={this.containerRef}
      />
    )
  }
}

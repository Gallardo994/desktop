import * as os from 'os'
import * as fs from 'fs'
import * as path from 'path'
import { WebContents } from 'electron'
import * as pty from 'node-pty'
import * as ipcWebContents from './ipc-webcontents'

interface ITerminalSession {
  readonly ptyProcess: pty.IPty
  readonly webContents: WebContents
}

class TerminalManager {
  private sessions = new Map<string, ITerminalSession>()
  private spawnHelperChecked = false

  private ensureSpawnHelperExecutable(): void {
    if (this.spawnHelperChecked || process.platform !== 'darwin') {
      return
    }
    this.spawnHelperChecked = true

    try {
      const ptyEntry = require.resolve('node-pty')
      const ptyRoot = path.resolve(path.dirname(ptyEntry), '..')
      const helperPath = path.join(
        ptyRoot,
        'prebuilds',
        `darwin-${process.arch}`,
        'spawn-helper'
      )
      if (fs.existsSync(helperPath)) {
        const stat = fs.statSync(helperPath)
        if ((stat.mode & 0o111) === 0) {
          fs.chmodSync(helperPath, stat.mode | 0o755)
        }
      }
    } catch {
      return
    }
  }

  public spawn(
    sessionId: string,
    cwd: string,
    cols: number,
    rows: number,
    webContents: WebContents
  ): { ok: boolean; error?: string } {
    this.kill(sessionId)
    this.ensureSpawnHelperExecutable()

    const resolvedCwd = cwd && fs.existsSync(cwd) ? cwd : os.homedir()
    const isWindows = process.platform === 'win32'
    const shell = isWindows
      ? process.env.COMSPEC || 'powershell.exe'
      : process.env.SHELL || '/bin/zsh'
    const shellArgs = isWindows ? [] : ['-l']

    const env: Record<string, string> = {}
    for (const [k, v] of Object.entries(process.env)) {
      if (v !== undefined) {
        env[k] = v
      }
    }
    env.TERM = 'xterm-256color'
    env.COLORTERM = 'truecolor'

    try {
      const ptyProcess = pty.spawn(shell, shellArgs, {
        name: 'xterm-256color',
        cols: Math.max(2, cols || 80),
        rows: Math.max(2, rows || 24),
        cwd: resolvedCwd,
        env,
      })

      this.sessions.set(sessionId, { ptyProcess, webContents })

      ptyProcess.onData(data => {
        if (!webContents.isDestroyed()) {
          ipcWebContents.send(webContents, 'terminal-data', sessionId, data)
        }
      })

      ptyProcess.onExit(({ exitCode }) => {
        if (this.sessions.get(sessionId)?.ptyProcess === ptyProcess) {
          this.sessions.delete(sessionId)
        }
        if (!webContents.isDestroyed()) {
          ipcWebContents.send(webContents, 'terminal-exit', sessionId, exitCode)
        }
      })

      return { ok: true }
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e)
      return { ok: false, error: message }
    }
  }

  public write(sessionId: string, data: string): void {
    this.sessions.get(sessionId)?.ptyProcess.write(data)
  }

  public resize(sessionId: string, cols: number, rows: number): void {
    const session = this.sessions.get(sessionId)
    if (!session) {
      return
    }
    try {
      session.ptyProcess.resize(Math.max(2, cols), Math.max(2, rows))
    } catch {
      return
    }
  }

  public kill(sessionId: string): void {
    const session = this.sessions.get(sessionId)
    if (!session) {
      return
    }
    this.sessions.delete(sessionId)
    try {
      session.ptyProcess.kill()
    } catch {
      return
    }
  }

  public killAll(): void {
    for (const sessionId of Array.from(this.sessions.keys())) {
      this.kill(sessionId)
    }
  }
}

export const terminalManager = new TerminalManager()

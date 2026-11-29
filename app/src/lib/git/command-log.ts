export type GitCommandStatus = 'running' | 'success' | 'error'

export interface IGitCommandLogEntry {
  readonly id: number
  readonly timestamp: number
  readonly name: string
  readonly args: ReadonlyArray<string>
  readonly path: string
  readonly isReadOnly: boolean
  readonly isBackgroundTask: boolean
  readonly status: GitCommandStatus
  readonly exitCode?: number
  readonly durationMs?: number
  readonly output: string
}

type CommandLogListener = (entries: ReadonlyArray<IGitCommandLogEntry>) => void

const MAX_ENTRIES = 500
const MAX_OUTPUT_LENGTH = 16 * 1024

class GitCommandLogStore {
  private entries: IGitCommandLogEntry[] = []
  private nextId = 1
  private listeners = new Set<CommandLogListener>()

  public getEntries(): ReadonlyArray<IGitCommandLogEntry> {
    return this.entries
  }

  public subscribe(listener: CommandLogListener): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  public clear(): void {
    this.entries = []
    this.emit()
  }

  public recordStart(
    name: string,
    args: ReadonlyArray<string>,
    path: string,
    isReadOnly: boolean,
    isBackgroundTask: boolean
  ): number {
    const id = this.nextId++
    const entry: IGitCommandLogEntry = {
      id,
      timestamp: Date.now(),
      name,
      args: [...args],
      path,
      isReadOnly,
      isBackgroundTask,
      status: 'running',
      output: '',
    }

    this.entries = [...this.entries.slice(-(MAX_ENTRIES - 1)), entry]
    this.emit()
    return id
  }

  public recordFinish(
    id: number,
    status: 'success' | 'error',
    exitCode: number | undefined,
    durationMs: number,
    output: string
  ): void {
    const index = this.entries.findIndex(e => e.id === id)
    if (index === -1) {
      return
    }

    const trimmedOutput =
      output.length > MAX_OUTPUT_LENGTH
        ? output.slice(0, MAX_OUTPUT_LENGTH) + '\n… (output truncated)'
        : output

    const updated: IGitCommandLogEntry = {
      ...this.entries[index],
      status,
      exitCode,
      durationMs,
      output: trimmedOutput,
    }

    const next = this.entries.slice()
    next[index] = updated
    this.entries = next
    this.emit()
  }

  private emit(): void {
    const snapshot = this.entries
    for (const listener of this.listeners) {
      listener(snapshot)
    }
  }
}

export const gitCommandLogStore = new GitCommandLogStore()

export function formatGitCommand(args: ReadonlyArray<string>): string {
  const formattedArgs = args.map(arg => {
    if (arg.length === 0) {
      return "''"
    }
    if (/[\s"'\\$`!]/.test(arg)) {
      return `'${arg.replace(/'/g, "'\\''")}'`
    }
    return arg
  })
  return `git ${formattedArgs.join(' ')}`
}

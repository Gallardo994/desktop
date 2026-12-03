export interface IHistorySearchRequest {
  readonly query: string
}

type HistorySearchListener = (request: IHistorySearchRequest) => void

let pendingHistorySearch: IHistorySearchRequest | null = null
const historySearchListeners = new Set<HistorySearchListener>()

export function requestHistorySearch(query: string): void {
  const request: IHistorySearchRequest = { query }
  pendingHistorySearch = request
  for (const listener of historySearchListeners) {
    listener(request)
  }
}

export function consumePendingHistorySearch(): IHistorySearchRequest | null {
  const req = pendingHistorySearch
  pendingHistorySearch = null
  return req
}

export function subscribeHistorySearch(
  listener: HistorySearchListener
): () => void {
  historySearchListeners.add(listener)
  return () => {
    historySearchListeners.delete(listener)
  }
}

export function formatPathSearchQuery(filePath: string): string {
  const normalized = filePath.replace(/\\/g, '/')
  return /\s/.test(normalized) ? `path:"${normalized}"` : `path:${normalized}`
}

export interface IFileBlameRequest {
  readonly filePath: string
  readonly revision?: string
}

type FileBlameListener = (request: IFileBlameRequest) => void

const fileBlameListeners = new Set<FileBlameListener>()

export function requestFileBlame(filePath: string, revision?: string): void {
  const request: IFileBlameRequest = { filePath, revision }
  for (const listener of fileBlameListeners) {
    listener(request)
  }
}

export function subscribeFileBlame(listener: FileBlameListener): () => void {
  fileBlameListeners.add(listener)
  return () => {
    fileBlameListeners.delete(listener)
  }
}

type BranchCleanupListener = () => void

const branchCleanupListeners = new Set<BranchCleanupListener>()

export function requestBranchCleanup(): void {
  for (const listener of branchCleanupListeners) {
    listener()
  }
}

export function subscribeBranchCleanup(
  listener: BranchCleanupListener
): () => void {
  branchCleanupListeners.add(listener)
  return () => {
    branchCleanupListeners.delete(listener)
  }
}

type CherryPickByShaListener = () => void

const cherryPickByShaListeners = new Set<CherryPickByShaListener>()

export function requestCherryPickBySha(): void {
  for (const listener of cherryPickByShaListeners) {
    listener()
  }
}

export function subscribeCherryPickBySha(
  listener: CherryPickByShaListener
): () => void {
  cherryPickByShaListeners.add(listener)
  return () => {
    cherryPickByShaListeners.delete(listener)
  }
}

const SKIP_TRASH_ON_DISCARD_KEY = 'skip-trash-on-discard'

export function getSkipTrashOnDiscard(): boolean {
  try {
    return localStorage.getItem(SKIP_TRASH_ON_DISCARD_KEY) === 'true'
  } catch {
    return false
  }
}

export function setSkipTrashOnDiscard(skip: boolean): void {
  try {
    localStorage.setItem(SKIP_TRASH_ON_DISCARD_KEY, String(skip))
  } catch {
    return
  }
}

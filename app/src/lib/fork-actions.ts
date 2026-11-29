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

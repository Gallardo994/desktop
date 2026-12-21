import { Commit } from '../models/commit'
import { expandFloatingSidebarNow } from './floating-sidebar'

export interface IHistorySearchRequest {
  readonly query: string
}

type HistorySearchListener = (request: IHistorySearchRequest) => void

let pendingHistorySearch: IHistorySearchRequest | null = null
const historySearchListeners = new Set<HistorySearchListener>()

export function requestHistorySearch(query: string): void {
  expandFloatingSidebarNow()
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

type ResetToCommitListener = (commit: Commit) => void

const resetToCommitListeners = new Set<ResetToCommitListener>()

export function requestResetToCommit(commit: Commit): void {
  for (const listener of resetToCommitListeners) {
    listener(commit)
  }
}

export function subscribeResetToCommit(
  listener: ResetToCommitListener
): () => void {
  resetToCommitListeners.add(listener)
  return () => {
    resetToCommitListeners.delete(listener)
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

const USE_GIT_STAGING_AREA_KEY = 'use-git-staging-area'
let useGitStagingAreaFallback = false
type UseGitStagingAreaListener = (enabled: boolean) => void
const useGitStagingAreaListeners = new Set<UseGitStagingAreaListener>()

export function getUseGitStagingArea(): boolean {
  if (typeof localStorage === 'undefined') {
    return useGitStagingAreaFallback
  }
  try {
    return localStorage.getItem(USE_GIT_STAGING_AREA_KEY) === 'true'
  } catch {
    return useGitStagingAreaFallback
  }
}

export function setUseGitStagingArea(enabled: boolean): void {
  useGitStagingAreaFallback = enabled
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(USE_GIT_STAGING_AREA_KEY, String(enabled))
    } catch {
      // ignore storage errors
    }
  }
  for (const listener of useGitStagingAreaListeners) {
    listener(enabled)
  }
}

export function subscribeUseGitStagingArea(
  listener: UseGitStagingAreaListener
): () => void {
  useGitStagingAreaListeners.add(listener)
  return () => {
    useGitStagingAreaListeners.delete(listener)
  }
}

const HISTORY_FILES_FLOATING_KEY = 'history-files-floating-mode'
let historyFilesFloatingFallback = false
type HistoryFilesFloatingListener = (floating: boolean) => void
const historyFilesFloatingListeners = new Set<HistoryFilesFloatingListener>()

export function getHistoryFilesFloating(): boolean {
  if (typeof localStorage === 'undefined') {
    return historyFilesFloatingFallback
  }
  try {
    return localStorage.getItem(HISTORY_FILES_FLOATING_KEY) === 'true'
  } catch {
    return historyFilesFloatingFallback
  }
}

export function setHistoryFilesFloating(floating: boolean): void {
  historyFilesFloatingFallback = floating
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(HISTORY_FILES_FLOATING_KEY, String(floating))
    } catch {
      // ignore storage errors
    }
  }
  for (const listener of historyFilesFloatingListeners) {
    listener(floating)
  }
}

export function subscribeHistoryFilesFloating(
  listener: HistoryFilesFloatingListener
): () => void {
  historyFilesFloatingListeners.add(listener)
  return () => {
    historyFilesFloatingListeners.delete(listener)
  }
}

export type HistoryFilesPosition = 'left' | 'right'

const HISTORY_FILES_POSITION_KEY = 'history-files-position'
let historyFilesPositionFallback: HistoryFilesPosition = 'left'
type HistoryFilesPositionListener = (position: HistoryFilesPosition) => void
const historyFilesPositionListeners = new Set<HistoryFilesPositionListener>()

export function getHistoryFilesPosition(): HistoryFilesPosition {
  if (typeof localStorage === 'undefined') {
    return historyFilesPositionFallback
  }
  try {
    return localStorage.getItem(HISTORY_FILES_POSITION_KEY) === 'right'
      ? 'right'
      : 'left'
  } catch {
    return historyFilesPositionFallback
  }
}

export function setHistoryFilesPosition(position: HistoryFilesPosition): void {
  historyFilesPositionFallback = position
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(HISTORY_FILES_POSITION_KEY, position)
    } catch {
    }
  }
  for (const listener of historyFilesPositionListeners) {
    listener(position)
  }
}

export function subscribeHistoryFilesPosition(
  listener: HistoryFilesPositionListener
): () => void {
  historyFilesPositionListeners.add(listener)
  return () => {
    historyFilesPositionListeners.delete(listener)
  }
}

const FLOATING_EXPAND_DELAY_KEY = 'floating-pane-expand-delay-ms'
const FLOATING_COLLAPSE_DELAY_KEY = 'floating-pane-collapse-delay-ms'

export const DEFAULT_FLOATING_EXPAND_DELAY_MS = 60
export const DEFAULT_FLOATING_COLLAPSE_DELAY_MS = 350
export const MAX_FLOATING_DELAY_MS = 2000

let floatingExpandDelayFallback = DEFAULT_FLOATING_EXPAND_DELAY_MS
let floatingCollapseDelayFallback = DEFAULT_FLOATING_COLLAPSE_DELAY_MS

function clampDelayMs(ms: number, fallback: number): number {
  if (!Number.isFinite(ms)) {
    return fallback
  }
  return Math.max(0, Math.min(MAX_FLOATING_DELAY_MS, Math.round(ms)))
}

export function getFloatingExpandDelayMs(): number {
  if (typeof localStorage === 'undefined') {
    return floatingExpandDelayFallback
  }
  try {
    const raw = localStorage.getItem(FLOATING_EXPAND_DELAY_KEY)
    if (raw === null) {
      return DEFAULT_FLOATING_EXPAND_DELAY_MS
    }
    return clampDelayMs(Number(raw), DEFAULT_FLOATING_EXPAND_DELAY_MS)
  } catch {
    return floatingExpandDelayFallback
  }
}

export function setFloatingExpandDelayMs(ms: number): void {
  const clamped = clampDelayMs(ms, DEFAULT_FLOATING_EXPAND_DELAY_MS)
  floatingExpandDelayFallback = clamped
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(FLOATING_EXPAND_DELAY_KEY, String(clamped))
    } catch {
      // ignore storage errors
    }
  }
}

export function getFloatingCollapseDelayMs(): number {
  if (typeof localStorage === 'undefined') {
    return floatingCollapseDelayFallback
  }
  try {
    const raw = localStorage.getItem(FLOATING_COLLAPSE_DELAY_KEY)
    if (raw === null) {
      return DEFAULT_FLOATING_COLLAPSE_DELAY_MS
    }
    return clampDelayMs(Number(raw), DEFAULT_FLOATING_COLLAPSE_DELAY_MS)
  } catch {
    return floatingCollapseDelayFallback
  }
}

export function setFloatingCollapseDelayMs(ms: number): void {
  const clamped = clampDelayMs(ms, DEFAULT_FLOATING_COLLAPSE_DELAY_MS)
  floatingCollapseDelayFallback = clamped
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(FLOATING_COLLAPSE_DELAY_KEY, String(clamped))
    } catch {
      // ignore storage errors
    }
  }
}

const GRAPH_WORKSPACE_LAYOUT_KEY = 'graph-workspace-layout'
let graphWorkspaceLayoutFallback = false
type GraphWorkspaceLayoutListener = (enabled: boolean) => void
const graphWorkspaceLayoutListeners = new Set<GraphWorkspaceLayoutListener>()

export function getGraphWorkspaceLayout(): boolean {
  if (typeof localStorage === 'undefined') {
    return graphWorkspaceLayoutFallback
  }
  try {
    return localStorage.getItem(GRAPH_WORKSPACE_LAYOUT_KEY) === 'true'
  } catch {
    return graphWorkspaceLayoutFallback
  }
}

export function setGraphWorkspaceLayout(enabled: boolean): void {
  graphWorkspaceLayoutFallback = enabled
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(GRAPH_WORKSPACE_LAYOUT_KEY, String(enabled))
    } catch {
      // ignore storage errors
    }
  }
  for (const listener of graphWorkspaceLayoutListeners) {
    listener(enabled)
  }
}

export function subscribeGraphWorkspaceLayout(
  listener: GraphWorkspaceLayoutListener
): () => void {
  graphWorkspaceLayoutListeners.add(listener)
  return () => {
    graphWorkspaceLayoutListeners.delete(listener)
  }
}

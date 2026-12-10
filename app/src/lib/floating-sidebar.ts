import {
  getFloatingCollapseDelayMs,
  getFloatingExpandDelayMs,
} from './fork-actions'

const SIDEBAR_FLOATING_KEY = 'repository-sidebar-floating-mode'

export const SIDEBAR_COLLAPSED_WIDTH = 48

export type FloatingSidebarZone = 'toolbar' | 'sidebar'

export interface IFloatingSidebarState {
  readonly isFloating: boolean
  readonly isExpanded: boolean
  readonly isResizing: boolean
}

type FloatingSidebarListener = (state: IFloatingSidebarState) => void

let isFloatingState = readInitialFloating()
let isExpandedState = false
let isResizingState = false
let expandTimer: number | null = null
let collapseTimer: number | null = null
const activeZones = new Set<FloatingSidebarZone>()
const activeLocks = new Set<string>()
const zoneRectProviders = new Map<
  FloatingSidebarZone,
  () => DOMRect | undefined
>()
const listeners = new Set<FloatingSidebarListener>()

let lastPointerX: number | null = null
let lastPointerY: number | null = null
let pointerTrackingAttached = false
let collapseImmediatelyOnUnlock = false

function isInsideRegisteredZone(x: number, y: number): boolean {
  for (const getRect of zoneRectProviders.values()) {
    const rect = getRect()
    if (
      rect != null &&
      x >= rect.left &&
      x <= rect.right &&
      y >= rect.top &&
      y <= rect.bottom
    ) {
      return true
    }
  }
  return false
}

function isTargetInsideOpenFoldoutContent(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    target.closest('#foldout-container .foldout') !== null
  )
}

function attachPointerTracking(): void {
  if (pointerTrackingAttached || typeof window === 'undefined') {
    return
  }
  pointerTrackingAttached = true
  window.addEventListener(
    'mousemove',
    (e: MouseEvent) => {
      lastPointerX = e.clientX
      lastPointerY = e.clientY
    },
    { capture: true, passive: true }
  )
  window.addEventListener(
    'mousedown',
    (e: MouseEvent) => {
      lastPointerX = e.clientX
      lastPointerY = e.clientY

      if (!isFloatingState || !isExpandedState || isResizingState) {
        return
      }

      if (
        isInsideRegisteredZone(e.clientX, e.clientY) ||
        isTargetInsideOpenFoldoutContent(e.target)
      ) {
        collapseImmediatelyOnUnlock = false
        return
      }

      if (activeLocks.has('foldout')) {
        collapseImmediatelyOnUnlock = true
        return
      }

      if (activeLocks.has('context-menu')) {
        return
      }

      activeLocks.delete('input-focus')
      collapseFloatingSidebarNow()
    },
    { capture: true, passive: true }
  )
}

export function isLastPointerInsideRect(rect: DOMRect | undefined): boolean {
  if (rect == null || lastPointerX === null || lastPointerY === null) {
    return false
  }
  return (
    lastPointerX >= rect.left &&
    lastPointerX <= rect.right &&
    lastPointerY >= rect.top &&
    lastPointerY <= rect.bottom
  )
}

export function registerFloatingSidebarZone(
  zone: FloatingSidebarZone,
  getRect: () => DOMRect | undefined
): () => void {
  attachPointerTracking()
  zoneRectProviders.set(zone, getRect)
  return () => {
    if (zoneRectProviders.get(zone) === getRect) {
      zoneRectProviders.delete(zone)
    }
  }
}

function reconcileActiveZonesFromPointer(): void {
  if (lastPointerX === null || lastPointerY === null) {
    return
  }
  activeZones.clear()
  for (const [zone, getRect] of zoneRectProviders) {
    if (isLastPointerInsideRect(getRect())) {
      activeZones.add(zone)
    }
  }
}

function readInitialFloating(): boolean {
  if (typeof localStorage === 'undefined') {
    return false
  }
  try {
    return localStorage.getItem(SIDEBAR_FLOATING_KEY) === 'true'
  } catch {
    return false
  }
}

function getSnapshot(): IFloatingSidebarState {
  return {
    isFloating: isFloatingState,
    isExpanded: isExpandedState,
    isResizing: isResizingState,
  }
}

function emit(): void {
  const snapshot = getSnapshot()
  for (const listener of listeners) {
    listener(snapshot)
  }
}

function clearExpandTimer(): void {
  if (expandTimer !== null) {
    window.clearTimeout(expandTimer)
    expandTimer = null
  }
}

function clearCollapseTimer(): void {
  if (collapseTimer !== null) {
    window.clearTimeout(collapseTimer)
    collapseTimer = null
  }
}

function clearTimers(): void {
  clearExpandTimer()
  clearCollapseTimer()
}

function scheduleCollapse(): void {
  clearCollapseTimer()
  collapseTimer = window.setTimeout(() => {
    collapseTimer = null
    if (
      isFloatingState &&
      isExpandedState &&
      activeZones.size === 0 &&
      activeLocks.size === 0 &&
      !isResizingState
    ) {
      isExpandedState = false
      emit()
    }
  }, getFloatingCollapseDelayMs())
}

export function getSidebarFloating(): boolean {
  return isFloatingState
}

export function getFloatingSidebarState(): IFloatingSidebarState {
  return getSnapshot()
}

export function setSidebarFloating(floating: boolean): void {
  clearTimers()
  activeZones.clear()
  isFloatingState = floating
  isExpandedState = false
  isResizingState = false

  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(SIDEBAR_FLOATING_KEY, String(floating))
    } catch {
      // ignore storage errors
    }
  }
  emit()
}

export function toggleSidebarFloating(): void {
  setSidebarFloating(!isFloatingState)
}

export function subscribeFloatingSidebar(
  listener: FloatingSidebarListener
): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function onFloatingSidebarPointerEnter(zone: FloatingSidebarZone): void {
  activeZones.add(zone)
  clearCollapseTimer()

  if (!isFloatingState || isExpandedState) {
    return
  }

  if (expandTimer === null) {
    expandTimer = window.setTimeout(() => {
      expandTimer = null
      if (isFloatingState && activeZones.size > 0 && !isExpandedState) {
        isExpandedState = true
        emit()
      }
    }, getFloatingExpandDelayMs())
  }
}

export function onFloatingSidebarPointerLeave(zone: FloatingSidebarZone): void {
  activeZones.delete(zone)
  if (activeZones.size > 0) {
    return
  }

  clearExpandTimer()

  if (
    !isFloatingState ||
    !isExpandedState ||
    isResizingState ||
    activeLocks.size > 0
  ) {
    return
  }

  scheduleCollapse()
}

export function setFloatingSidebarLock(key: string, locked: boolean): void {
  if (locked) {
    activeLocks.add(key)
    clearCollapseTimer()
    return
  }

  if (!activeLocks.delete(key)) {
    return
  }

  reconcileActiveZonesFromPointer()

  if (
    isFloatingState &&
    isExpandedState &&
    activeZones.size === 0 &&
    activeLocks.size === 0 &&
    !isResizingState
  ) {
    if (collapseImmediatelyOnUnlock) {
      collapseImmediatelyOnUnlock = false
      collapseFloatingSidebarNow()
    } else {
      scheduleCollapse()
    }
    return
  }

  collapseImmediatelyOnUnlock = false
}

export function setFloatingSidebarResizing(
  resizing: boolean,
  pointerInsideAfterStop?: boolean
): void {
  if (resizing) {
    clearCollapseTimer()
    isResizingState = true
    emit()
    return
  }

  isResizingState = false
  if (pointerInsideAfterStop === true) {
    activeZones.add('sidebar')
  } else if (pointerInsideAfterStop === false) {
    activeZones.clear()
  }
  emit()

  if (
    isFloatingState &&
    isExpandedState &&
    activeZones.size === 0 &&
    activeLocks.size === 0
  ) {
    scheduleCollapse()
  }
}

export function expandFloatingSidebarNow(): void {
  if (!isFloatingState) {
    return
  }
  clearTimers()
  if (!isExpandedState) {
    isExpandedState = true
    emit()
  }
}

export function collapseFloatingSidebarNow(): void {
  if (!isFloatingState) {
    return
  }
  clearTimers()
  activeZones.clear()
  if (isExpandedState) {
    isExpandedState = false
    emit()
  }
}

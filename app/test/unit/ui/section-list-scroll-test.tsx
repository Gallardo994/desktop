import assert from 'node:assert'
import { afterEach, beforeEach, describe, it } from 'node:test'
import * as React from 'react'

import { List } from '../../../src/ui/lib/list/list'
import { SectionList } from '../../../src/ui/lib/list/section-list'
import { RowIndexPath } from '../../../src/ui/lib/list/list-row-index-path'
import { fireEvent, render, waitFor } from '../../helpers/ui/render'

const LIST_HEIGHT = 360
const LIST_WIDTH = 365
const ROW_HEIGHT = 29

/**
 * A ResizeObserver test double that reports a fixed size to the observed
 * element and invokes the callback synchronously, mirroring the pattern used
 * by the other react-virtualized backed component tests.
 */
class TestListResizeObserver implements ResizeObserver {
  public constructor(private readonly callback: ResizeObserverCallback) {}

  public observe(target: Element) {
    Object.defineProperty(target, 'offsetWidth', {
      configurable: true,
      value: LIST_WIDTH,
    })
    Object.defineProperty(target, 'offsetHeight', {
      configurable: true,
      value: LIST_HEIGHT,
    })

    const contentRect = {
      x: 0,
      y: 0,
      width: LIST_WIDTH,
      height: LIST_HEIGHT,
      top: 0,
      right: LIST_WIDTH,
      bottom: LIST_HEIGHT,
      left: 0,
      toJSON: () => ({}),
    }

    this.callback(
      [
        {
          target,
          contentRect,
          borderBoxSize: [],
          contentBoxSize: [],
          devicePixelContentBoxSize: [],
        },
      ],
      this
    )
  }

  public unobserve() {}

  public disconnect() {}
}

let hadGlobalResizeObserver = false
let originalGlobalResizeObserver: typeof ResizeObserver | undefined
let hadWindowResizeObserver = false
let originalWindowResizeObserver: typeof ResizeObserver | undefined

beforeEach(() => {
  hadGlobalResizeObserver = 'ResizeObserver' in globalThis
  originalGlobalResizeObserver = globalThis.ResizeObserver
  hadWindowResizeObserver =
    typeof window !== 'undefined' && 'ResizeObserver' in window
  originalWindowResizeObserver =
    typeof window !== 'undefined' ? window.ResizeObserver : undefined

  Object.assign(globalThis, { ResizeObserver: TestListResizeObserver })
  if (typeof window !== 'undefined') {
    Object.assign(window, { ResizeObserver: TestListResizeObserver })
  }
})

afterEach(() => {
  if (hadGlobalResizeObserver) {
    Object.assign(globalThis, { ResizeObserver: originalGlobalResizeObserver })
  } else {
    Reflect.deleteProperty(globalThis, 'ResizeObserver')
  }

  if (typeof window !== 'undefined') {
    if (hadWindowResizeObserver) {
      Object.assign(window, { ResizeObserver: originalWindowResizeObserver })
    } else {
      Reflect.deleteProperty(window, 'ResizeObserver')
    }
  }
})

function renderSectionList(
  rowCount: ReadonlyArray<number>,
  extraProps?: Partial<React.ComponentProps<typeof SectionList>>
) {
  return render(
    <SectionList
      rowCount={rowCount}
      rowHeight={ROW_HEIGHT}
      selectedRows={[]}
      rowRenderer={(indexPath: RowIndexPath) => (
        <div>{`row ${indexPath.section}-${indexPath.row}`}</div>
      )}
      {...extraProps}
    />
  )
}

describe('SectionList scrolling', () => {
  it('never makes per-section grids independently scrollable', async () => {
    // The first section is far taller than the visible list height, the rest
    // fit comfortably. This reproduces the repository list layout where one
    // group (e.g. a large organization) is taller than the foldout.
    const tallSectionRowCount = Math.ceil((LIST_HEIGHT / ROW_HEIGHT) * 3)
    const { container } = renderSectionList([tallSectionRowCount, 3, 3])

    // Wait for the deferred ResizeObserver driven measurement to flush and the
    // section grids to render.
    await waitFor(() => {
      assert.ok(
        container.querySelector('.ReactVirtualized__Grid[role="listbox"]') !==
          null,
        'expected at least one section grid to render'
      )
    })

    const sectionGrids = container.querySelectorAll<HTMLElement>(
      '.ReactVirtualized__Grid[role="listbox"]'
    )

    // Each per-section grid is a passive window driven by the parent's scroll
    // position. If any of them is independently scrollable it will capture the
    // mouse wheel instead of letting the outer scroll container handle it,
    // producing the "stuck/jerky" scrolling reported in #22387.
    for (const grid of sectionGrids) {
      assert.notStrictEqual(
        grid.style.overflowY,
        'auto',
        'a per-section grid was left independently scrollable (overflow-y: auto)'
      )
    }
  })

  it('renders all rows when setScrollTop exceeds the content height', async () => {
    const { container } = renderSectionList([9], { setScrollTop: 500 })

    await waitFor(() => {
      assert.ok(
        container.querySelector('.ReactVirtualized__Grid[role="listbox"]') !==
          null,
        'expected section grid to render'
      )
    })

    for (let i = 0; i < 9; i++) {
      assert.ok(
        container.textContent?.includes(`row 0-${i}`),
        `expected row 0-${i} to be rendered, got: ${container.textContent}`
      )
    }
  })

  it('renders all rows after shrinking from a scrolled list without a browser scroll event', async () => {
    const scrollPositions: number[] = []
    const { container, rerender } = renderSectionList([40], {
      onScroll: scrollTop => scrollPositions.push(scrollTop),
    })

    await waitFor(() => {
      assert.ok(
        container.querySelector('.ReactVirtualized__Grid[role="listbox"]') !==
          null,
        'expected section grid to render'
      )
    })

    const rootGrid = container.querySelector<HTMLElement>(
      '.ReactVirtualized__Grid[role="presentation"]'
    )
    assert.ok(rootGrid !== null, 'expected root grid to exist')

    rootGrid.scrollTop = 600
    fireEvent.scroll(rootGrid)

    rerender(
      <SectionList
        rowCount={[9]}
        rowHeight={ROW_HEIGHT}
        selectedRows={[]}
        rowRenderer={(indexPath: RowIndexPath) => (
          <div>{`row ${indexPath.section}-${indexPath.row}`}</div>
        )}
        onScroll={scrollTop => scrollPositions.push(scrollTop)}
      />
    )

    await waitFor(() => {
      for (let i = 0; i < 9; i++) {
        assert.ok(
          container.textContent?.includes(`row 0-${i}`),
          `expected row 0-${i} to be rendered after shrink, got: ${container.textContent}`
        )
      }
    })

    assert.strictEqual(
      scrollPositions.at(-1),
      0,
      'expected scrollTop to clamp back to 0'
    )
  })

  it('clamps scroll offset to the new bottom when shrinking a still-scrollable list', async () => {
    const { container, rerender } = renderSectionList([40])

    await waitFor(() => {
      assert.ok(
        container.querySelector('.ReactVirtualized__Grid[role="listbox"]') !==
          null,
        'expected section grid to render'
      )
    })

    const rootGrid = container.querySelector<HTMLElement>(
      '.ReactVirtualized__Grid[role="presentation"]'
    )
    assert.ok(rootGrid !== null, 'expected root grid to exist')

    rootGrid.scrollTop = 700
    fireEvent.scroll(rootGrid)

    rerender(
      <SectionList
        rowCount={[20]}
        rowHeight={ROW_HEIGHT}
        selectedRows={[]}
        rowRenderer={(indexPath: RowIndexPath) => (
          <div>{`row ${indexPath.section}-${indexPath.row}`}</div>
        )}
      />
    )

    await waitFor(() => {
      for (let i = 8; i < 20; i++) {
        assert.ok(
          container.textContent?.includes(`row 0-${i}`),
          `expected row 0-${i} to be rendered at clamped bottom, got: ${container.textContent}`
        )
      }
    })
  })

  it('preserves a valid in-bounds setScrollTop on mount', async () => {
    const { container } = renderSectionList([40], { setScrollTop: 500 })

    await waitFor(() => {
      assert.ok(
        container.textContent?.includes('row 0-20'),
        `expected scrolled row 0-20 to be rendered, got: ${container.textContent}`
      )
    })

    assert.ok(
      !container.textContent?.includes('row 0-0'),
      `expected top row 0-0 to be scrolled out of view, got: ${container.textContent}`
    )
  })

  it('renders all rows in List when setScrollTop or shrink exceeds content height', async () => {
    const { container, rerender } = render(
      <List
        rowCount={40}
        rowHeight={ROW_HEIGHT}
        selectedRows={[]}
        rowRenderer={(row: number) => <div>{`list-row-${row}`}</div>}
        setScrollTop={600}
      />
    )

    await waitFor(() => {
      assert.ok(
        container.textContent?.includes('list-row-22'),
        `expected list-row-22 to be rendered, got: ${container.textContent}`
      )
    })

    rerender(
      <List
        rowCount={9}
        rowHeight={ROW_HEIGHT}
        selectedRows={[]}
        rowRenderer={(row: number) => <div>{`list-row-${row}`}</div>}
      />
    )

    await waitFor(() => {
      for (let i = 0; i < 9; i++) {
        assert.ok(
          container.textContent?.includes(`list-row-${i}`),
          `expected list-row-${i} to be rendered after shrink, got: ${container.textContent}`
        )
      }
    })
  })
})

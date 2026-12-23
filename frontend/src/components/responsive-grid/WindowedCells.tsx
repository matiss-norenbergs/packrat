import { useCallback, useLayoutEffect, useRef } from "react"
import type { ComponentType, ReactElement, RefObject } from "react"
import { defaultRangeExtractor, useVirtualizer } from "@tanstack/react-virtual"
import type { Range } from "@tanstack/react-virtual"
import { withKeptRows } from "@/lib/windowing"
import type { ColumnPreset } from "./columns"
import type { GridElementProps } from "./ResponsiveGrid"
import { useColumnCount } from "./useColumnCount"

/** Rows mounted beyond the visible ones, on each side. */
const OVERSCAN_ROWS = 3
/** The scroll region's top padding (`py-1`), i.e. how far the grid starts below the region's scroll origin. */
const REGION_PADDING_TOP = 4

/**
 * Cards skip rendering off screen with `content-visibility: auto` and then report only their `contain-intrinsic-size`
 * (280px), so a row of overscan cards would be measured at the estimate and jump to its real height when it scrolls
 * into view. A windowed grid mounts only what is near the viewport, so the optimization has nothing left to save:
 * switch it off for the cards (the `[data-slot=card]` rule outweighs the card's own single-class utility).
 */
const WINDOWED_CONTAINER_CLASS = "relative w-full [&_[data-slot=card]]:[content-visibility:visible]"

interface WindowedCellsProps {
  /** The memoized cells; rows slice this array, so a cell whose row stays mounted is the same element and does not re-render. */
  cells: readonly ReactElement[]
  preset: ColumnPreset
  /** The scroll region (the element that owns `data-focus-region`). */
  region: HTMLElement | null
  resetKey?: string
  estimateRowHeight?: number
  gridClassName?: string
  gridComponent?: ComponentType<GridElementProps>
  /** Filled with a function giving the scrollTop of an item's row (for restoring a scroll position). */
  offsetOfItem?: RefObject<((index: number) => number | undefined) | null>
}

/**
 * The windowed form of the grid: the cells are chunked into rows of `columns` cells, only the rows near the viewport are
 * mounted, and each row is its own CSS grid (the preset's column rule) positioned absolutely inside a container as tall as
 * all the rows together. A row is as tall as its tallest cell, as in the plain grid. Heights are measured, the preset's
 * estimate stands in until a row has been.
 */
export function WindowedCells({ cells, preset, region, resetKey, estimateRowHeight, gridClassName, gridComponent: GridElement, offsetOfItem }: WindowedCellsProps) {
  const columns = useColumnCount(preset)
  const count = Math.ceil(cells.length / columns)
  const estimate = estimateRowHeight ?? preset.estimateRowHeight

  // The rows that must stay mounted wherever the user has scrolled (see `withKeptRows`).
  const rangeExtractor = useCallback(
    (range: Range) =>
      withKeptRows(defaultRangeExtractor(range), range.count, region, (el) => {
        const first = el.closest<HTMLElement>("[data-first-item]")?.dataset.firstItem
        return first == null ? -1 : Math.floor(Number(first) / columns)
      }),
    [region, columns],
  )

  // A row's real height follows the column width (the thumbnail is 16:9), so the preset's constant is only the first guess:
  // once rows have been measured, the mean of those stands in for the rows that have not, which keeps the total height (the
  // scrollbar) from drifting as the user scrolls into unmeasured rows.
  const measured = useRef({ heights: new Map<string, number>(), sum: 0, columns })
  if (measured.current.columns !== columns) measured.current = { heights: new Map(), sum: 0, columns }
  const measureRow = useCallback((el: Element, entry: ResizeObserverEntry | undefined) => {
    const height = Math.round(entry?.borderBoxSize?.[0]?.blockSize ?? el.getBoundingClientRect().height)
    const m = measured.current
    const key = (el as HTMLElement).dataset.firstItem ?? ""
    m.sum += height - (m.heights.get(key) ?? 0)
    m.heights.set(key, height)
    return height
  }, [])

  const virtualizer = useVirtualizer({
    count,
    getScrollElement: () => region,
    estimateSize: () => (measured.current.heights.size > 0 ? measured.current.sum / measured.current.heights.size : estimate),
    measureElement: measureRow,
    gap: preset.gap,
    overscan: OVERSCAN_ROWS,
    scrollMargin: REGION_PADDING_TOP,
    // A row is keyed by its first cell, so a refetch with the same items keeps every measurement and every mounted row.
    getItemKey: (index) => cells[index * columns]?.key ?? index,
    rangeExtractor,
    initialRect: { width: 1024, height: 800 },
  })

  useLayoutEffect(() => {
    if (!offsetOfItem) return
    offsetOfItem.current = (index) => virtualizer.getOffsetForIndex(Math.floor(index / columns), "start")?.[0]
    return () => {
      offsetOfItem.current = null
    }
  }, [offsetOfItem, virtualizer, columns])

  const virtualRows = virtualizer.getVirtualItems()

  // Keep the first visible item where it is when the column count changes (a breakpoint was crossed): its row index is
  // not the same any more, and the old pixel offset would land somewhere else. `anchor` is only updated while the count
  // is unchanged, so on the render that sees the new count it still holds the item from the old layout.
  const anchor = useRef({ columns, firstItem: 0 })
  if (anchor.current.columns === columns) anchor.current.firstItem = (virtualizer.range?.startIndex ?? 0) * columns
  useLayoutEffect(() => {
    if (anchor.current.columns === columns) return
    anchor.current.columns = columns
    virtualizer.scrollToIndex(Math.floor(anchor.current.firstItem / columns), { align: "start" })
  }, [columns, virtualizer])

  // The parent's `useScrollTopOnChange` moves the region to the top; this tells the virtualizer in the same commit, so it
  // does not render the old window first.
  const lastResetKey = useRef(resetKey)
  useLayoutEffect(() => {
    if (lastResetKey.current === resetKey) return
    lastResetKey.current = resetKey
    virtualizer.scrollToOffset(0)
  }, [resetKey, virtualizer])

  const rows = virtualRows.map((row) => {
    const first = row.index * columns
    return (
      <div
        key={row.key}
        ref={virtualizer.measureElement}
        data-index={row.index}
        data-first-item={first}
        className={preset.className}
        style={{ position: "absolute", top: 0, left: 0, width: "100%", transform: `translateY(${row.start - REGION_PADDING_TOP}px)` }}
      >
        {cells.slice(first, first + columns)}
      </div>
    )
  })

  const className = gridClassName ? `${WINDOWED_CONTAINER_CLASS} ${gridClassName}` : WINDOWED_CONTAINER_CLASS
  const style = { height: virtualizer.getTotalSize() }
  return GridElement ? (
    <GridElement className={className} style={style} windowed>
      {rows}
    </GridElement>
  ) : (
    <div className={className} style={style}>
      {rows}
    </div>
  )
}

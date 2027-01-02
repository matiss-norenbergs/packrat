import { useCallback, useLayoutEffect, useRef } from "react"
import type { ComponentType, ReactElement, RefObject } from "react"
import { defaultRangeExtractor, useVirtualizer } from "@tanstack/react-virtual"
import type { Range } from "@tanstack/react-virtual"
import { withKeptRows } from "@/lib/windowing"
import type { ColumnPreset } from "./columns"
import type { GridElementProps } from "./ResponsiveGrid"
import type { ItemRows } from "./useKeepPlace"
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
  /** Filled with where each row's items sit (for restoring a scroll position and keeping the place). */
  itemRows?: RefObject<ItemRows | null>
}

/**
 * The windowed form of the grid: the cells are chunked into rows of `columns` cells, only the rows near the viewport are
 * mounted, and each row is its own CSS grid (the preset's column rule) positioned absolutely inside a container as tall as
 * all the rows together. A row is as tall as its tallest cell, as in the plain grid. Heights are measured, the preset's
 * estimate stands in until a row has been.
 */
export function WindowedCells({ cells, preset, region, resetKey, estimateRowHeight, gridClassName, gridComponent: GridElement, itemRows }: WindowedCellsProps) {
  const columns = useColumnCount(preset)
  const count = Math.ceil(cells.length / columns)
  const columnWidth = region ? (region.clientWidth - preset.gap * (columns - 1)) / columns : 0
  const estimate = estimateRowHeight ?? (columnWidth > 0 ? preset.estimateRowHeightAt?.(columnWidth) : undefined) ?? preset.estimateRowHeight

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
    // The column count is part of the key: a row of another width is another height.
    getItemKey: (index) => `${columns}:${cells[index * columns]?.key ?? index}`,
    rangeExtractor,
    initialRect: { width: 1024, height: 800 },
  })

  useLayoutEffect(() => {
    if (!itemRows) return
    itemRows.current = {
      itemAt: (scrollTop) => {
        // The first row that ends below the top: a row above the gap at the top is already out of view.
        const row = virtualizer.getVirtualItemForOffset(scrollTop + preset.gap)
        return row && row.index * columns
      },
      offsetOf: (index) => virtualizer.getOffsetForIndex(Math.floor(index / columns), "start")?.[0],
      scrollToItem: (index) => virtualizer.scrollToIndex(Math.floor(index / columns), { align: "start" }),
    }
    return () => {
      itemRows.current = null
    }
  }, [itemRows, virtualizer, columns, preset])

  const virtualRows = virtualizer.getVirtualItems()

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

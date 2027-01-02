/** One step of a preset: from `minWidth` px of viewport width up, the grid has `columns` columns. */
export interface ColumnBreakpoint {
  minWidth: number
  columns: number
}

export interface ColumnPreset {
  /**
   * The Tailwind classes of the grid element (`grid`, the column rule and the gap). Written out literally, because
   * Tailwind only emits classes its scanner finds verbatim in the source.
   */
  className: string
  /** The same column rule as numbers, ascending by `minWidth` (Tailwind's `sm` = 640px, `lg` = 1024px; viewport-based). */
  breakpoints: readonly ColumnBreakpoint[]
  /** The gap in px, the same as the `gap-N` in `className`. */
  gap: number
  /** A guess at one row's height in px (without the gap) for the windowed grid, until the row has been measured. */
  estimateRowHeight: number
  /** A closer guess from the column width, used instead of `estimateRowHeight` once the region's width is known. */
  estimateRowHeightAt?: (columnWidth: number) => number
}

/**
 * The column rules a ResponsiveGrid can use. Each carries the class string (what the browser lays out today) and the
 * breakpoint table (what a JS column-count calculation needs, e.g. the windowed grid); `columns.test.ts` fails when the
 * two stop agreeing.
 */
export const COLUMN_PRESETS = {
  /** The Library grid and the Folders view at the default card size: 2 / 3 / 4 columns, 16px gap. */
  library: {
    className: "grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4",
    breakpoints: [
      { minWidth: 0, columns: 2 },
      { minWidth: 640, columns: 3 },
      { minWidth: 1024, columns: 4 },
    ],
    gap: 16,
    // LibraryCard's `contain-intrinsic-size: auto 280px`.
    estimateRowHeight: 280,
  },
  /** The Library's Showcase view: one card per row, 16px gap. The card centres itself and caps its own width. */
  showcase: {
    className: "grid grid-cols-1 gap-4",
    breakpoints: [{ minWidth: 0, columns: 1 }],
    gap: 16,
    // The wide layout's card height (the card's `@[900px]:h-[304px]`); the stacked layout is measured.
    estimateRowHeight: 304,
  },
  /** The thumbnail gallery's rule: 2 / 4 / 6 columns, 12px gap (the thumbnail gallery dialog). */
  gallery: {
    className: "grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-6",
    breakpoints: [
      { minWidth: 0, columns: 2 },
      { minWidth: 640, columns: 4 },
      { minWidth: 1024, columns: 6 },
    ],
    gap: 12,
    estimateRowHeight: 160,
  },
} as const satisfies Record<string, ColumnPreset>

export type ColumnPresetName = keyof typeof COLUMN_PRESETS

/** The column count at a viewport width, from a preset's breakpoint table (the last step whose `minWidth` fits). */
export function columnsAtWidth(preset: ColumnPreset, width: number): number {
  let columns = preset.breakpoints[0].columns
  for (const step of preset.breakpoints) if (width >= step.minWidth) columns = step.columns
  return columns
}

/** The Library's card size steps: negative is smaller cards (more columns), 0 is the default. */
export const CARD_SIZES = [-2, -1, 0, 1, 2] as const
export type CardSize = (typeof CARD_SIZES)[number]
export const DEFAULT_CARD_SIZE: CardSize = 0

// A card is a 16:9 thumbnail over about 100px of text.
const libraryRowHeightAt = (columnWidth: number) => Math.round((columnWidth * 9) / 16) + 100

/**
 * The Library's column rule at each card size. The default is `COLUMN_PRESETS.library`, untouched. The other steps also
 * switch at 360, 1280, 1536, 1920 and 2560px, so that phones and very wide windows get a difference between them.
 */
export const LIBRARY_PRESETS: Record<CardSize, ColumnPreset> = {
  [-2]: {
    className:
      "grid grid-cols-2 gap-4 min-[22.5rem]:grid-cols-3 sm:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 2xl:grid-cols-7 min-[120rem]:grid-cols-8 min-[160rem]:grid-cols-10",
    breakpoints: [
      { minWidth: 0, columns: 2 },
      { minWidth: 360, columns: 3 },
      { minWidth: 640, columns: 4 },
      { minWidth: 1024, columns: 5 },
      { minWidth: 1280, columns: 6 },
      { minWidth: 1536, columns: 7 },
      { minWidth: 1920, columns: 8 },
      { minWidth: 2560, columns: 10 },
    ],
    gap: 16,
    estimateRowHeight: 220,
    estimateRowHeightAt: libraryRowHeightAt,
  },
  [-1]: {
    className:
      "grid grid-cols-2 gap-4 min-[22.5rem]:grid-cols-3 sm:grid-cols-4 lg:grid-cols-5 2xl:grid-cols-6 min-[160rem]:grid-cols-7",
    breakpoints: [
      { minWidth: 0, columns: 2 },
      { minWidth: 360, columns: 3 },
      { minWidth: 640, columns: 4 },
      { minWidth: 1024, columns: 5 },
      { minWidth: 1536, columns: 6 },
      { minWidth: 2560, columns: 7 },
    ],
    gap: 16,
    estimateRowHeight: 240,
    estimateRowHeightAt: libraryRowHeightAt,
  },
  [0]: COLUMN_PRESETS.library,
  [1]: {
    className: "grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3",
    breakpoints: [
      { minWidth: 0, columns: 1 },
      { minWidth: 640, columns: 2 },
      { minWidth: 1024, columns: 3 },
    ],
    gap: 16,
    estimateRowHeight: 320,
    estimateRowHeightAt: libraryRowHeightAt,
  },
  [2]: {
    className: "grid grid-cols-1 gap-4 lg:grid-cols-2",
    breakpoints: [
      { minWidth: 0, columns: 1 },
      { minWidth: 1024, columns: 2 },
    ],
    gap: 16,
    estimateRowHeight: 400,
    estimateRowHeightAt: libraryRowHeightAt,
  },
}

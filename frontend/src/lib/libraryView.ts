/** The Library's four views (the `libraryView` setting). */
export type LibraryViewMode = "grid" | "folders" | "list" | "showcase"

/** The view a stored `libraryView` value means; a missing or unknown value is the grid. */
export function libraryViewOf(value: string | undefined): LibraryViewMode {
  return value === "folders" || value === "list" || value === "showcase" ? value : "grid"
}

/** The Showcase view always pages with this many items per page, whatever the Library's pagination setting says. */
export const SHOWCASE_PAGE_SIZE = 50

/** The Showcase card's mosaic is a 4x2 grid: this many cells, the last one being the "+N" cell when the set has more images. */
export const SHOWCASE_MOSAIC_CELLS = 8

/** The "+N" cell's N for a set of `total` images: all but the 7 pictures shown. 0 when everything fits in the 8 cells. */
export function moreCount(total: number): number {
  return total > SHOWCASE_MOSAIC_CELLS ? total - (SHOWCASE_MOSAIC_CELLS - 1) : 0
}

/** Where a scroll region was: the item at its top (a cell key or row id, never a title) and how far above or below the top it sat. */
export interface ScrollPosition {
  /** The raw scrollTop, used when the anchor item is gone. */
  top: number
  anchor?: { key: string; offset: number }
}

/** What a list that owns its scroll region needs to put the user back where they were. */
export interface ScrollMemory {
  /** The position to restore once the items have rendered, or null. */
  initial: ScrollPosition | null
  /** Called when the list goes away. */
  save: (position: ScrollPosition) => void
}

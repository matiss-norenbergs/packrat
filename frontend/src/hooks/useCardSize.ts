import { useSyncExternalStore } from "react"
import { CARD_SIZES, DEFAULT_CARD_SIZE, type CardSize } from "@/components/responsive-grid/columns"
import { readStorage, writeStorage } from "@/lib/safeStorage"

// The Library's card size (the floating dock's slider). A per-device preference like usePageTitles: localStorage only, so
// it is not tied to an account, and in the desktop app not to a saved server either. Anything that is not one of the steps
// (nothing stored, a bad value, unavailable storage) means the default.
export const CARD_SIZE_KEY = "packrat:card-size"

// Same-tab change notice; the storage event only fires in other tabs/windows.
const CHANGE_EVENT = "packrat:card-size-changed"

// Storage that refuses writes would leave the slider stuck, so the last choice is also held here.
let unsaved: CardSize | null = null

function read(): CardSize {
  const stored = readStorage(CARD_SIZE_KEY)
  return CARD_SIZES.find((size) => String(size) === stored) ?? unsaved ?? DEFAULT_CARD_SIZE
}

function subscribe(onChange: () => void) {
  window.addEventListener("storage", onChange)
  window.addEventListener(CHANGE_EVENT, onChange)
  return () => {
    window.removeEventListener("storage", onChange)
    window.removeEventListener(CHANGE_EVENT, onChange)
  }
}

export function setCardSize(size: CardSize) {
  writeStorage(CARD_SIZE_KEY, String(size))
  unsaved = readStorage(CARD_SIZE_KEY) === String(size) ? null : size
  window.dispatchEvent(new Event(CHANGE_EVENT))
}

export function useCardSize(): CardSize {
  return useSyncExternalStore(subscribe, read)
}

import { useSyncExternalStore } from "react"
import { readStorage, writeStorage } from "@/lib/safeStorage"

// Whether management pages show their titles (Settings → Appearance). A per-device preference: it lives in
// localStorage only, so it is not tied to an account, and in the desktop app not to a saved server either.
// Anything but a stored "false" (nothing stored, unreadable or unavailable storage) means shown.
export const PAGE_TITLES_KEY = "packrat:show-page-titles"

// Same-tab change notice; the storage event only fires in other tabs/windows.
const CHANGE_EVENT = "packrat:page-titles-changed"

const read = () => readStorage(PAGE_TITLES_KEY) !== "false"

function subscribe(onChange: () => void) {
  window.addEventListener("storage", onChange)
  window.addEventListener(CHANGE_EVENT, onChange)
  return () => {
    window.removeEventListener("storage", onChange)
    window.removeEventListener(CHANGE_EVENT, onChange)
  }
}

export function setShowPageTitles(show: boolean) {
  writeStorage(PAGE_TITLES_KEY, String(show))
  window.dispatchEvent(new Event(CHANGE_EVENT))
}

export function useShowPageTitles(): boolean {
  return useSyncExternalStore(subscribe, read)
}

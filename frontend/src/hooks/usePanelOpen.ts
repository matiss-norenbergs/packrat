import { usePersistedOpen } from "@/hooks/usePersistedOpen"

// The md breakpoint (Tailwind's 48rem): CollapsiblePanel is a docked column from here up and an overlay below it.
export const MD_QUERY = "(min-width: 48rem)"

/** True from the md breakpoint up; also where `matchMedia` is missing (the docked layout is the default). */
export const isMdUp = () => typeof window.matchMedia !== "function" || window.matchMedia(MD_QUERY).matches

/**
 * Open state of a CollapsiblePanel: starts open from md up and collapsed below it (an open panel there is an overlay
 * over the page, which a phone should not start with), unless the user chose otherwise, which is remembered under
 * `key` and wins on every screen size.
 */
export function usePanelOpen(key: string) {
  return usePersistedOpen(key, isMdUp)
}

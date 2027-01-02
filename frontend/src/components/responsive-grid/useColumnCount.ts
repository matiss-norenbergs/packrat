import { useCallback, useMemo, useSyncExternalStore } from "react"
import { columnsAtWidth } from "./columns"
import type { ColumnPreset } from "./columns"

// Tailwind 4 writes its breakpoints in rem (`sm` = 40rem, `lg` = 64rem), and a media query in rem is relative to the
// browser's default font size. The same unit here keeps the count equal to the CSS grid's, even for a user whose default
// font size is not 16px.
const query = (minWidth: number) => `(min-width: ${minWidth / 16}rem)`

function countNow(preset: ColumnPreset): number {
  if (typeof window.matchMedia !== "function") return columnsAtWidth(preset, window.innerWidth)
  let columns = preset.breakpoints[0].columns
  for (const step of preset.breakpoints) if (step.minWidth > 0 && window.matchMedia(query(step.minWidth)).matches) columns = step.columns
  return columns
}

/**
 * How many columns each preset's CSS grid shows right now, from `matchMedia` on each breakpoint (not `innerWidth`, which
 * counts the scrollbar and so differs from what a media query sees), re-read whenever one of them flips. Keep `presets`
 * stable (a constant or `useMemo`).
 */
export function useColumnCounts(presets: readonly ColumnPreset[]): number[] {
  const subscribe = useCallback(
    (onChange: () => void) => {
      if (typeof window.matchMedia !== "function") {
        window.addEventListener("resize", onChange)
        return () => window.removeEventListener("resize", onChange)
      }
      const widths = new Set(presets.flatMap((preset) => preset.breakpoints.map((step) => step.minWidth)))
      const mqls = [...widths].filter((width) => width > 0).map((width) => window.matchMedia(query(width)))
      for (const m of mqls) m.addEventListener("change", onChange)
      return () => {
        for (const m of mqls) m.removeEventListener("change", onChange)
      }
    },
    [presets],
  )
  // A string, so the snapshot only changes when a count does.
  const counts = useSyncExternalStore(
    subscribe,
    () => presets.map(countNow).join(","),
    () => presets.map((preset) => preset.breakpoints[0].columns).join(","),
  )
  return useMemo(() => counts.split(",").map(Number), [counts])
}

export function useColumnCount(preset: ColumnPreset): number {
  const presets = useMemo(() => [preset], [preset])
  return useColumnCounts(presets)[0] ?? preset.breakpoints[0].columns
}

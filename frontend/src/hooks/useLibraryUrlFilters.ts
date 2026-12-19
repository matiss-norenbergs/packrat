import { useMemo } from "react"
import { useSearchParams } from "react-router-dom"
import { parseLibraryUrlFilters, type LibraryUrlFilters } from "@/lib/libraryUrlFilters"

/** The Library filters in the URL, parsed once for grid, list, showcase and the toolbar. Stable while the URL is. */
export function useLibraryUrlFilters(): LibraryUrlFilters {
  const [searchParams] = useSearchParams()
  const text = searchParams.toString()
  return useMemo(() => parseLibraryUrlFilters(new URLSearchParams(text)), [text])
}

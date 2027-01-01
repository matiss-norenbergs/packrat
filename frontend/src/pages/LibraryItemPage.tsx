import { useEffect } from "react"
import { Link, useLocation, useParams } from "react-router-dom"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { isLibraryItemNotFound, useLibraryItem } from "@/hooks/useLibrary"
import { LibraryItemDetail } from "@/components/library/LibraryItemDetail"
import { RevealAllProvider, useRevealAll } from "@/components/library/RevealAllContext"

export function LibraryItemPage() {
  const { id } = useParams<{ id: string }>()
  const location = useLocation()
  // Only ever set by an in-app Link/navigate (LibraryCard's Play button, or
  // a sibling tile forwarding its own backTo) — a direct URL load never
  // carries router state, so this correctly falls back to the plain
  // library page in that case.
  const navState = location.state as { from?: string; fromKey?: string } | null
  const backTo = navState?.from || "/library"
  // Lets the Library put its scroll position back (see useLibraryReturn); absent when this page was opened another way.
  const fromKey = navState?.fromKey
  const backState = fromKey ? { restoreKey: fromKey } : undefined
  // Read the SHARED context here, above the page's own provider below (anything
  // rendered under that one only sees the nested state). Opening this page ends
  // reveal-all; mount-only, so strip navigation (same route, new id) doesn't redo it.
  const { hideAll } = useRevealAll()
  // eslint-disable-next-line react-hooks/exhaustive-deps -- mount-only: opening the page ends reveal-all once, strip navigation to another id must not redo it
  useEffect(() => hideAll(), [])
  const { data, isLoading, error } = useLibraryItem(Number(id))
  // A deleted item's refetch 404s while react-query still holds the last
  // good copy — don't keep rendering it.
  const item = isLibraryItemNotFound(error) ? undefined : data

  if (isLoading) {
    return (
      <div>
        <div className="-m-4 h-[calc(100dvh-3.5rem-var(--titlebar-height))] md:-m-6 md:h-app">
          <Skeleton className="h-full w-full rounded-none" />
        </div>
        <div className="space-y-2 pt-6">
          <Skeleton className="h-8 w-2/3" />
          <Skeleton className="h-4 w-1/3" />
        </div>
      </div>
    )
  }

  if (!item) {
    return (
      <div className="flex flex-col items-center gap-3 py-16 text-center">
        <p className="text-sm text-muted-foreground">This library item doesn't exist (it may have been deleted).</p>
        <Button asChild variant="outline">
          <Link to={backTo} state={backState}>
            Back to Library
          </Link>
        </Button>
      </div>
    )
  }

  // Ghost items have no file to play — this page is reachable only via a
  // direct URL (its own card never links here, see LibraryCard's Play
  // button), so land the same way as the "doesn't exist" case above rather
  // than trying to render a player.
  if (item.status === "ghost") {
    return (
      <div className="flex flex-col items-center gap-3 py-16 text-center">
        <p className="text-sm text-muted-foreground">
          This item has no downloaded file — use "Download now" from its actions menu.
        </p>
        <Button asChild variant="outline">
          <Link to={backTo} state={backState}>
            Back to Library
          </Link>
        </Button>
      </div>
    )
  }

  return (
    // Own provider (like Browse), no clearOnNavigate: always opens locked,
    // independent of the shared reveal-all, and has no re-hide control.
    <RevealAllProvider>
      <LibraryItemDetail
        item={item}
        backTo={backTo}
        fromKey={fromKey}
        basePath="/library"
        playerHeightClass="h-[calc(100dvh-3.5rem-var(--titlebar-height))] md:h-app"
      />
    </RevealAllProvider>
  )
}

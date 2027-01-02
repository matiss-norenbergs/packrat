import type { ReactNode } from "react"
import { InfoPopover } from "@/components/ui/info-popover"
import { useShowPageTitles } from "@/hooks/usePageTitles"
import { cn } from "@/lib/utils"

// The standard page title: one <h1> (text-lg, semibold) in a `flex items-center gap-2` row, `shrink-0` so only the
// page's content region scrolls (the list-page layout rule). Optional slots, left to right:
// - `info`: an 18 px InfoPopover ("md") right after the title, named "About <title>" (or `infoLabel`). It is a sibling
//   of the <h1>, never inside it, so the heading's accessible name stays exactly the title.
// - `badge`: a status badge next to the title (AI Enhancement's instance status).
// - `actions`: pushed to the right edge of the title row (Dashboard's settings popover).
// `children` render under the title row (AI Enhancement's active-item line).
//
// The header sits closer to the page's edge and content than the page's own spacing: 12px below instead of 24px.
// Pages space their parts with either `gap-6` (a margin adds to the gap) or `space-y-6` (a margin replaces it).
//
// With titles turned off (useShowPageTitles) the <h1> is visually hidden but stays for screen readers. The slots stay
// in a compact row, aligned right; with no slots the whole header takes no space (`sr-only` is out of flow, so it
// adds no gap either).
const present = (node: ReactNode) => node != null && node !== false && node !== ""

export function PageHeader({
  title,
  info,
  infoLabel,
  badge,
  actions,
  children,
}: {
  title: string
  info?: ReactNode
  infoLabel?: string
  badge?: ReactNode
  actions?: ReactNode
  children?: ReactNode
}) {
  const showTitle = useShowPageTitles()
  const empty = !showTitle && ![info, badge, actions, children].some(present)

  return (
    <div
      data-slot="page-header"
      className={cn(
        "shrink-0",
        empty ? "sr-only" : "-mt-1 md:-mt-2 [.gap-6>&]:-mb-3 [.space-y-6>&]:mb-3",
      )}
    >
      <div className={cn("flex items-center gap-2", !empty && "min-h-6", !showTitle && "justify-end")}>
        <h1 className={showTitle ? "text-lg leading-6 font-semibold" : "sr-only"}>{title}</h1>
        {info != null && (
          <InfoPopover label={infoLabel ?? `About ${title}`} size="md">
            {info}
          </InfoPopover>
        )}
        {badge}
        {actions != null && <div className={cn("flex shrink-0 items-center gap-2", showTitle && "ml-auto")}>{actions}</div>}
      </div>
      {children}
    </div>
  )
}

import type { ReactNode } from "react"
import { InfoPopover } from "@/components/ui/info-popover"

// The standard page title: one <h1> (text-2xl, semibold) in a `flex items-center gap-2` row, `shrink-0` so only the
// page's content region scrolls (the list-page layout rule). Optional slots, left to right:
// - `info`: an 18 px InfoPopover ("md") right after the title, named "About <title>" (or `infoLabel`). It is a sibling
//   of the <h1>, never inside it, so the heading's accessible name stays exactly the title.
// - `badge`: a status badge next to the title (AI Enhancement's instance status).
// - `actions`: pushed to the right edge of the title row (Dashboard's settings popover).
// `children` render under the title row (AI Enhancement's active-item line).
// With no slots it renders exactly like the bare `<h1 className="shrink-0 text-2xl font-semibold">` it replaces.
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
  return (
    <div data-slot="page-header" className="shrink-0">
      <div className="flex items-center gap-2">
        <h1 className="text-2xl font-semibold">{title}</h1>
        {info != null && (
          <InfoPopover label={infoLabel ?? `About ${title}`} size="md">
            {info}
          </InfoPopover>
        )}
        {badge}
        {actions != null && <div className="ml-auto flex shrink-0 items-center gap-2">{actions}</div>}
      </div>
      {children}
    </div>
  )
}

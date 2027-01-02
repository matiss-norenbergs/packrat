import type { ReactNode } from "react"
import { InfoPopover } from "@/components/ui/info-popover"

// The standard page title: an accent bar and one <h1> (text-lg, semibold) in a `flex items-center gap-2` row, `shrink-0`
// so only the page's content region scrolls (the list-page layout rule).
// The bar is decoration: 3x18 px in --primary (so it follows theme and accent), 9 px before the text, aria-hidden, and
// shorter than the 24 px title line, so it adds no height.
// Optional slots, after the title:
// - `info`: an 18 px InfoPopover ("md") right after the title, named "About <title>" (or `infoLabel`). It is a sibling
//   of the <h1>, never inside it, so the heading's accessible name stays exactly the title.
// - `badge`: a status badge next to the title (AI Enhancement's instance status).
// - `actions`: pushed to the right edge of the title row (Dashboard's settings popover).
// `children` render under the title row (AI Enhancement's active-item line).
// The inner wrapper's negative margins take back part of the page's padding and gap around the title, so pages need no
// change. They are on an inner element because on the root `space-y-*` pages would lose their gap to them.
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
      <div className="-mt-1 -mb-2 md:-my-2">
        <div className="flex items-center gap-2">
          <span aria-hidden="true" data-slot="page-header-bar" className="mr-px h-4.5 w-[3px] shrink-0 select-none rounded-[2px] bg-primary" />
          <h1 className="text-lg/6 font-semibold">{title}</h1>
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
    </div>
  )
}

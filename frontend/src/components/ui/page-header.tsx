import type { ReactNode } from "react"
import { NAV_PAGES } from "@/components/sidebar/navItems"
import { InfoPopover } from "@/components/ui/info-popover"

// The standard page title: the page's sidebar icon and one <h1> (text-lg, semibold) in a `flex items-center gap-2`
// row, `shrink-0` so only the page's content region scrolls (the list-page layout rule). The icon is the NAV_PAGES
// entry whose label is the title, so a title must match its sidebar label; it is hidden from screen readers. The
// accent glow behind the title is drawn by globals.css on <main> whenever a PageHeader is in it.
// The inner wrapper's negative margins tighten the space above and below without touching the pages' own gap /
// space-y: they are on a child because space-y sets margin-bottom on the root itself.
// Optional slots, left to right:
// - `info`: an 18 px InfoPopover ("md") right after the title, named "About <title>" (or `infoLabel`). It is a sibling
//   of the <h1>, never inside it, so the heading's accessible name stays exactly the title.
// - `badge`: a status badge next to the title (AI Enhancement's instance status).
// - `actions`: pushed to the right edge of the title row (Dashboard's settings popover).
// `children` render under the title row (AI Enhancement's active-item line). Text there sits on the glow, where
// `text-muted-foreground` is under 4.5:1 in light mode: use `text-foreground/75`.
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
  const Icon = NAV_PAGES.find((page) => page.label === title)?.icon
  return (
    <div data-slot="page-header" className="shrink-0">
      <div className="-mt-2 -mb-2 md:-mt-3">
        <div className="flex items-center gap-2">
          {Icon && <Icon aria-hidden="true" className="size-4.5 shrink-0 text-ring" />}
          <h1 className="text-lg leading-6 font-semibold">{title}</h1>
          {info != null && (
            <InfoPopover label={infoLabel ?? `About ${title}`} size="md">
              {info}
            </InfoPopover>
          )}
          {/* Opaque behind the badge's own translucent fill, so the glow never lowers its contrast. */}
          {badge != null && badge !== false && <span className="inline-flex rounded-4xl bg-background">{badge}</span>}
          {actions != null && <div className="ml-auto flex shrink-0 items-center gap-2">{actions}</div>}
        </div>
        {children}
      </div>
    </div>
  )
}

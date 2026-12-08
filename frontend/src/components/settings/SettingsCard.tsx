import type { ReactNode } from "react"
import type { LucideIcon } from "lucide-react"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { InfoPopover } from "@/components/ui/info-popover"

// A settings card's title row: icon, title, and an optional InfoPopover right after the title (the
// card's explanation, named "About <title>" unless `infoLabel` says otherwise). Exported for the
// cards that build their own Card (Account and Desktop sections) so every card title looks the same.
export function SettingsCardTitle({
  icon: Icon,
  title,
  info,
  infoLabel,
  children,
}: {
  icon: LucideIcon
  title: string
  info?: ReactNode
  infoLabel?: string
  children?: ReactNode
}) {
  return (
    <CardTitle className="flex items-center gap-2">
      <Icon className="h-4 w-4" />
      {title}
      {info != null && <InfoPopover label={infoLabel ?? `About ${title}`}>{info}</InfoPopover>}
      {children}
    </CardTitle>
  )
}

// Visual grouping for a Settings tab. Purely presentational: the tab keeps
// its own state and its single SaveRow. `description` is a visible line under
// the title (only for what must be read before using the card); `info` puts
// the card's explanation behind an info icon next to the title instead.
export function SettingsCard({
  icon,
  title,
  description,
  info,
  infoLabel,
  children,
}: {
  icon: LucideIcon
  title: string
  description?: ReactNode
  info?: ReactNode
  infoLabel?: string
  children: ReactNode
}) {
  return (
    <Card>
      <CardHeader>
        <SettingsCardTitle icon={icon} title={title} info={info} infoLabel={infoLabel} />
        {description && <CardDescription>{description}</CardDescription>}
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  )
}

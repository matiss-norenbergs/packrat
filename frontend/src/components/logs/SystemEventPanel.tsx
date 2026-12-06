import { useState } from "react"
import { Copy } from "lucide-react"
import { toast } from "sonner"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { TooltipIconButton } from "@/components/ui/tooltip-icon-button"
import { EventDetailsList } from "@/components/logs/EventDetailsList"
import { SYSTEM_EVENT_LEVEL_VARIANT } from "@/components/logs/systemEventLevel"
import type { SystemEvent } from "@/types/api"

async function copyToClipboard(text: string) {
  try {
    await navigator.clipboard.writeText(text)
    toast.success("Copied to clipboard")
  } catch {
    toast.error("Couldn't copy to the clipboard")
  }
}

interface SystemEventPanelProps {
  /** The one selected event, or null. */
  event: SystemEvent | null
  selectedCount: number
  /** Lets the page move focus to the panel after "View details". */
  regionRef?: React.Ref<HTMLDivElement>
}

export function SystemEventPanel({ event, selectedCount, regionRef }: SystemEventPanelProps) {
  return (
    <div ref={regionRef} role="region" aria-label="Event details" tabIndex={-1} className="min-w-0 space-y-4 outline-none">
      {event ? (
        // Keyed by event so the Raw JSON choice starts off for each event.
        <EventBody key={event.id} event={event} />
      ) : (
        <p className="text-sm text-muted-foreground">
          {selectedCount > 1 ? "Select a single event to see its details." : "Select an event to see its details."}
        </p>
      )}
    </div>
  )
}

function EventBody({ event }: { event: SystemEvent }) {
  const [raw, setRaw] = useState(false)
  const json = event.details != null ? JSON.stringify(event.details, null, 2) : null
  return (
    <>
      <div className="space-y-2">
        <h2 className="text-base font-semibold break-words">{event.message}</h2>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
          <Badge variant={SYSTEM_EVENT_LEVEL_VARIANT[event.level] ?? "secondary"} className="capitalize">{event.level}</Badge>
          <span>{new Date(event.createdAt).toLocaleString()}</span>
          <span className="capitalize">{event.category}</span>
        </div>
      </div>

      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-xs font-medium text-muted-foreground">Details</h3>
          {json != null && (
            <div className="flex items-center gap-1">
              <Button
                variant="outline"
                size="sm"
                className="h-6 px-2 text-xs pointer-coarse:h-11 pointer-coarse:px-3"
                aria-pressed={raw}
                onClick={() => setRaw((r) => !r)}
              >
                Raw JSON
              </Button>
              <TooltipIconButton
                label="Copy details"
                variant="ghost"
                size="icon"
                className="size-6 pointer-coarse:size-11"
                onClick={() => copyToClipboard(json)}
              >
                <Copy className="h-3.5 w-3.5" />
              </TooltipIconButton>
            </div>
          )}
        </div>
        {json != null && raw ? (
          <pre className="max-h-[60vh] min-w-0 overflow-auto rounded-md bg-muted p-3 font-mono text-xs">{json}</pre>
        ) : (
          <EventDetailsList details={event.details} />
        )}
      </div>
    </>
  )
}

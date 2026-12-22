import { toast } from "sonner"
import { cancelTiers } from "@/lib/api"
import { tierLabel } from "@/lib/tiers"
import type { TiersProgressPayload } from "@/types/ws"

/** One toast follows a whole lower-resolution run. */
export const TIERS_TOAST_ID = "tiers-progress"

const files = (n: number) => `${n} file${n === 1 ? "" : "s"}`

// The toast's button meets the 44 px touch target.
const actionButton = "pointer-coarse:!min-h-11 pointer-coarse:!min-w-11"

/**
 * Turns the run's socket events into that toast: the video being converted and its percentage, then the totals. It
 * shows counts and reasons only, never titles. Keep one tracker per socket.
 */
export function createTiersProgressToast() {
  const reasons = new Set<string>()
  const summary = (p: TiersProgressPayload, cancelled: boolean) => {
    const parts = [
      p.generated ? `${files(p.generated)} generated` : "",
      p.skipped ? `${p.skipped} skipped${reasons.size ? ` (${[...reasons].join(", ")})` : ""}` : "",
      p.failed ? `${p.failed} failed` : "",
    ].filter(Boolean)
    reasons.clear()
    const message = `Lower resolutions${cancelled ? " cancelled" : ""}${parts.length ? `: ${parts.join(", ")}` : ""}`
    // Sonner merges options into the toast with the same id, so the button and spinner lifetime are reset here.
    const options = { id: TIERS_TOAST_ID, action: undefined, duration: 6000 }
    if (p.failed) toast.error(message, options)
    else if (p.generated && !cancelled) toast.success(message, options)
    else toast.info(message, options)
  }
  return {
    handle(p: TiersProgressPayload) {
      if (p.status === "cancelled") return summary(p, true)
      if (p.status === "tier_done") return
      if (p.status === "item_done") {
        if (p.reason) reasons.add(p.reason)
        if (p.done >= p.total) summary(p, false)
        return
      }
      const parts = [
        p.total > 1 ? `${p.done + 1} of ${p.total}` : "",
        p.height ? `${tierLabel(p.height)} · ${p.percent}%` : "",
        p.generated ? `${p.generated} generated` : "",
        p.skipped ? `${p.skipped} skipped` : "",
        p.failed ? `${p.failed} failed` : "",
      ].filter(Boolean)
      toast.loading(`Generating lower resolutions… ${parts.join(" · ")}`, {
        id: TIERS_TOAST_ID,
        // An action, not sonner's cancel button: only an action stays open on preventDefault.
        action: {
          label: "Cancel",
          onClick: (event) => {
            // Stay up until the server says the run has ended.
            event.preventDefault()
            cancelTiers().catch((err: Error) => toast.error(`Failed to cancel: ${err.message}`))
          },
        },
        classNames: { actionButton },
      })
    },
    /** The socket dropped: the run's end may never arrive, so don't leave a spinner behind. */
    reset() {
      reasons.clear()
      toast.dismiss(TIERS_TOAST_ID)
    },
  }
}

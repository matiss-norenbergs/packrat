import { toast } from "sonner"
import type { WaveformProgressPayload } from "@/types/ws"

/** One toast follows a whole generation run. */
export const WAVEFORM_TOAST_ID = "waveform-progress"

/**
 * Turns the run's socket events into that toast. It shows counts and reasons only, never titles (an item may be
 * private). Keep one tracker per socket: it remembers why items of the current run were skipped.
 */
export function createWaveformProgressToast() {
  const reasons = new Set<string>()
  return {
    handle(p: WaveformProgressPayload) {
      if (p.status === "processing") {
        const message = p.total > 1 ? `Generating waveforms… ${p.done + 1} of ${p.total}` : "Generating waveform…"
        toast.loading(message, { id: WAVEFORM_TOAST_ID })
        return
      }
      if (p.status === "skipped" && p.reason) reasons.add(p.reason)
      if (p.done < p.total) return
      const parts = [
        p.generated ? `${p.generated} generated` : "",
        p.skipped ? `${p.skipped} skipped${reasons.size ? ` (${[...reasons].join(", ")})` : ""}` : "",
        p.failed ? `${p.failed} failed` : "",
      ].filter(Boolean)
      reasons.clear()
      const message = `Waveforms: ${parts.join(", ")}`
      if (p.failed) toast.error(message, { id: WAVEFORM_TOAST_ID })
      else if (p.generated) toast.success(message, { id: WAVEFORM_TOAST_ID })
      else toast.info(message, { id: WAVEFORM_TOAST_ID })
    },
    /** The socket dropped: the run's end may never arrive, so don't leave a spinner behind. */
    reset() {
      reasons.clear()
      toast.dismiss(WAVEFORM_TOAST_ID)
    },
  }
}

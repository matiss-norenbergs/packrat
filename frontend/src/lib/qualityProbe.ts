// The network half of "Auto" quality (the rules are in lib/autoQuality.ts).
import { PROBE_BYTES, PROBE_REUSE_MS, PROBE_TIMEOUT_MS } from "@/lib/autoQuality"
import { isDesktop } from "@/lib/server"

export interface Measurement {
  /** Bits per second; 0 when nothing arrived in time (a very slow link). */
  bps: number
  /** False when the probe ran out of time: good enough to start by, not to reuse. */
  complete: boolean
}

// The last good measurement, for this page load only and shared by every player in the tab.
let remembered: { bps: number; at: number } | null = null

export function rememberThroughput(bps: number, now: number) {
  remembered = { bps, at: now }
}

/** The remembered measurement while it is younger than PROBE_REUSE_MS, else null. */
export const recallThroughput = (now: number) => (remembered && now - remembered.at < PROBE_REUSE_MS ? remembered.bps : null)

export function forgetThroughput() {
  remembered = null
}

/**
 * Times fetching the first PROBE_BYTES of a media file, request time included. Null when the request failed or was
 * aborted by `signal`.
 */
export async function probeThroughput(url: string, signal: AbortSignal): Promise<Measurement | null> {
  const controller = new AbortController()
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, PROBE_TIMEOUT_MS)
  const abort = () => controller.abort()
  signal.addEventListener("abort", abort, { once: true })
  const started = performance.now()
  let received = 0
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      // A cached answer would measure the disk.
      cache: "no-store",
      // As the media element does: the session cookie on the web, the token in the URL on desktop.
      credentials: isDesktop() ? "omit" : "include",
      headers: { Range: `bytes=0-${PROBE_BYTES - 1}` },
    })
    const reader = res.ok ? res.body?.getReader() : undefined
    if (!reader) return null
    while (received < PROBE_BYTES) {
      const { done, value } = await reader.read()
      if (done) break
      received += value.byteLength
    }
    void reader.cancel().catch(() => {})
    if (received === 0) return null
  } catch {
    if (!timedOut || signal.aborted) return null
  } finally {
    clearTimeout(timer)
    signal.removeEventListener("abort", abort)
  }
  return { bps: (received * 8 * 1000) / Math.max(1, performance.now() - started), complete: !timedOut }
}

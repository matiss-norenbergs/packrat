import { useEffect, useRef, type RefObject } from "react"

const STORAGE_KEY = "packrat:player-volume"

// Volume changes on every slider drag, so it's saved client-side via
// localStorage on the native `volumechange` event rather than round-tripping
// to the backend settings table like a deliberate setting would.
//
// resyncKey lets a caller whose media element appears or is replaced while the
// caller stays mounted (MiniPlayerDock, LibraryItemDetail's private reveal and
// item-to-item navigation) force this effect to re-attach — otherwise the
// effect below would only run once, possibly before any element exists, and
// volume would never sync. A caller whose element lives as long as it does can
// omit it; the default `undefined` behaves like a mount-once effect.
//
// `externalRef` lets a caller that has to assign the element itself (a callback ref that also registers it
// elsewhere) own the ref object; without it the hook creates its own and returns it.
export function usePersistedVolume<T extends HTMLMediaElement>(resyncKey?: unknown, externalRef?: RefObject<T | null>) {
  const ownRef = useRef<T>(null)
  const ref = externalRef ?? ownRef

  useEffect(() => {
    const el = ref.current
    if (!el) return

    // Storage can be unavailable (blocked, private window) — then volume just isn't remembered.
    try {
      const saved = localStorage.getItem(STORAGE_KEY)
      if (saved) {
        const { volume, muted } = JSON.parse(saved)
        if (typeof volume === "number") el.volume = Math.min(1, Math.max(0, volume))
        if (typeof muted === "boolean") el.muted = muted
      }
    } catch {
      // corrupt/old value or no storage — ignore, keep the element's default
    }

    const onVolumeChange = () => {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify({ volume: el.volume, muted: el.muted }))
      } catch {
        // storage unavailable — not remembered
      }
    }
    el.addEventListener("volumechange", onVolumeChange)
    return () => el.removeEventListener("volumechange", onVolumeChange)
  }, [resyncKey, ref])

  return ref
}

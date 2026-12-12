import type { CSSProperties } from "react"
import { PLAYER_BAR_OPACITY, PLAYER_BAR_OPACITY_FULLSCREEN, PLAYER_BAR_OPACITY_GLASS, PLAYER_BAR_OPACITY_STATIC } from "./playerTheme"

// Diagnostic switches for the control bar, read once from the URL: ?playerFx=layer,noanim (comma-separated, unknown
// names ignored). They are a permanent tool for a machine where the bar or the picture under it misbehaves over a
// video (flicker, an unpainted bar, a picture that bounces); without a flag nothing changes: the bar is a solid scrim
// with no backdrop-filter (see playerTheme.ts for why).
//
//   blur        restore the old glass blur (reproduces both problems on the machine that had them)
//   layer       promote the bar to its own compositor layer (translateZ(0), will-change: opacity, isolation);
//               with blur it made the fullscreen flicker worse
//   noanim      in fullscreen: no opacity transition; hide with visibility:hidden instead of opacity 0
//   videolayer  put the host's <video> into normal compositing (.player-fx-videolayer video in globals.css),
//               which can stop Chromium using a hardware overlay for it
//
// The on-screen debug box (?playerDebug=1) can itself hide these problems; use ?playerDebug=log (console only).
export type PlayerFx = "blur" | "layer" | "noanim" | "videolayer"
const KNOWN: readonly PlayerFx[] = ["blur", "layer", "noanim", "videolayer"]

export function parsePlayerFx(search: string): ReadonlySet<PlayerFx> {
  const raw = new URLSearchParams(search).get("playerFx") ?? ""
  const out = new Set<PlayerFx>()
  for (const part of raw.split(",")) {
    const name = part.trim().toLowerCase()
    if ((KNOWN as readonly string[]).includes(name)) out.add(name as PlayerFx)
  }
  return out
}

export interface BarPaint {
  style: CSSProperties
  /** Whether the bar keeps its opacity fade (class-level: transition-opacity). */
  fade: boolean
  /** Whether the glass blur is applied. */
  blur: boolean
}

/**
 * How the bar is painted for a given state. `overlay` = floating over a video (as opposed to the static bar
 * under audio); `visible` = the bar is currently shown.
 */
export function barPaint({ overlay, fullscreen, visible, fx }: { overlay: boolean; fullscreen: boolean; visible: boolean; fx: ReadonlySet<PlayerFx> }): BarPaint {
  const blur = fx.has("blur")
  const alpha = !overlay ? PLAYER_BAR_OPACITY_STATIC : blur ? PLAYER_BAR_OPACITY_GLASS : fullscreen ? PLAYER_BAR_OPACITY_FULLSCREEN : PLAYER_BAR_OPACITY
  const style: CSSProperties = {
    background: `color-mix(in oklab, var(--player-scrim) ${alpha * 100}%, transparent)`,
  }
  if (blur) {
    style.backdropFilter = "blur(var(--player-bar-blur))"
    style.WebkitBackdropFilter = "blur(var(--player-bar-blur))"
  }
  if (fx.has("layer")) {
    style.transform = "translateZ(0)"
    style.willChange = "opacity"
    style.isolation = "isolate"
  }
  const noanim = overlay && fullscreen && fx.has("noanim")
  if (noanim) {
    style.visibility = visible ? "visible" : "hidden"
    style.opacity = 1
  }
  return { style, fade: !noanim, blur }
}

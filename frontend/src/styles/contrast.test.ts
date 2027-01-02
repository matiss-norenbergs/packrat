import { describe, expect, it } from "vitest"
import { PLAYER_PILL_OPACITY } from "@/components/player/playerTheme"
import rawCss from "./globals.css?raw"

// Contrast regression test for the color tokens in globals.css (WCAG 2.x): 4.5:1 for normal text, 3:1 for
// non-text UI (focus ring, form-control edges). Parses the tokens straight from the stylesheet, resolves
// var()/color-mix(in oklab)/alpha, composites translucent layers over the real surface and measures the ratio, so a
// token edit that drops a pair below its target fails here. Targets and rationale: docs/architecture.md → "Color contrast".

type RGBA = [number, number, number, number]
const css = rawCss.replace(/\/\*[\s\S]*?\*\//g, "")

const blocks: Record<string, Record<string, string>> = {}
{
  const re = /(^|\})\s*(:root|(?:\.dark)?(?:\[data-accent="[a-z]+"\])?)\s*\{([^{}]*)\}/g
  let m: RegExpExecArray | null
  while ((m = re.exec(css))) {
    re.lastIndex = m.index + m[0].length - 1
    const sel = m[2].trim()
    if (!sel) continue
    const vars: Record<string, string> = {}
    for (const d of m[3].matchAll(/--([\w-]+)\s*:\s*([^;]+);/g)) vars[d[1]] = d[2].trim()
    blocks[sel] = { ...(blocks[sel] ?? {}), ...vars }
  }
}

/** The declarations of one rule, found by its exact selector. */
function rule(selector: string): Record<string, string> {
  const body = css.split(`\n${selector} {`)[1]?.split("}")[0]
  if (!body) throw new Error(`rule ${selector} missing`)
  return Object.fromEntries([...body.matchAll(/--([\w-]+)\s*:\s*([^;]+);/g)].map((d) => [d[1], d[2].trim()]))
}
const playerSkin = rule(".player-skin")
const playerSkinMonoLight = rule('[data-accent="mono"]:not(.dark) .player-skin')
const playerMinimal = rule(".player-skin .player-minimal")

const ACCENTS =["default", "blue", "red", "green", "yellow", "mono"] as const
// The video wave only. It is decorative, so it has to be visible but not the 3:1 a meaningful graphic needs.
const WAVE_MIN = 1.5
// The height of the page-title glow (main:has in globals.css).
const GLOW_HEIGHT = 100
// Its eased falloff as [distance, share of the peak alpha], read from the gradient's stops.
const GLOW_STOPS: [number, number][] = [
  [0, 1],
  ...[...css.matchAll(/var\(--page-glow\) (\d+)%, transparent\) (\d+)%/g)].map((m): [number, number] => [+m[2] / 100, +m[1] / 100]),
  [1, 0],
]
function glowAt(distance: number) {
  const i = GLOW_STOPS.findIndex(([d]) => d >= distance)
  const [d0, a0] = GLOW_STOPS[i - 1]
  const [d1, a1] = GLOW_STOPS[i]
  return a0 + ((a1 - a0) * (distance - d0)) / (d1 - d0)
}
type Mode = "light" | "dark"

function tokens(mode: Mode, accent: string) {
  const t = { ...blocks[":root"] }
  if (mode === "dark") Object.assign(t, blocks[".dark"])
  if (accent !== "default") {
    Object.assign(t, blocks[`[data-accent="${accent}"]`])
    if (mode === "dark") Object.assign(t, blocks[`.dark[data-accent="${accent}"]`])
  }
  return t
}

function oklchToRgb(L: number, C: number, h: number): [number, number, number] {
  const a = C * Math.cos((h * Math.PI) / 180)
  const b = C * Math.sin((h * Math.PI) / 180)
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3
  const lin = [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s]
  return lin.map((x) => {
    x = Math.min(1, Math.max(0, x))
    return x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055
  }) as [number, number, number]
}
const toLinear = (x: number) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)
function rgbToOklab([r, g, b]: number[]) {
  const [R, G, B] = [toLinear(r), toLinear(g), toLinear(b)]
  const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B)
  const m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B)
  const s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B)
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s]
}
function mixOklab(p: RGBA, q: RGBA, t: number): RGBA {
  const A = rgbToOklab(p)
  const B = rgbToOklab(q)
  const [L, a, b] = A.map((v, i) => v * (1 - t) + B[i] * t)
  return [...oklchToRgb(L, Math.hypot(a, b), (Math.atan2(b, a) * 180) / Math.PI), 1] as RGBA
}

function color(t: Record<string, string>, key: string): RGBA {
  const v = t[key]
  if (v === undefined) throw new Error(`token --${key} missing`)
  return parse(t, v)
}
function parse(t: Record<string, string>, v: string): RGBA {
  let m = v.match(/^var\(--([\w-]+)\)$/)
  if (m) return color(t, m[1])
  m = v.match(/^color-mix\(in oklab,\s*(var\(--[\w-]+\)|black|white)(?:\s+(\d+)%)?,\s*(var\(--[\w-]+\)|black|white)\s+(\d+)%\)$/)
  if (m) {
    const side = (s: string): RGBA => (s === "black" ? [0, 0, 0, 1] : s === "white" ? [1, 1, 1, 1] : parse(t, s))
    return mixOklab(side(m[1]), side(m[3]), +m[4] / 100)
  }
  // A translucent token (N% of a color, the rest transparent): the color at that alpha, composited by the caller.
  m = v.match(/^color-mix\(in oklab,\s*(var\(--[\w-]+\))\s+(\d+)%,\s*transparent\)$/)
  if (m) return [...parse(t, m[1]).slice(0, 3), +m[2] / 100] as RGBA
  m = v.match(/^oklch\(\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+)%)?\s*\)$/)
  if (m) return [...oklchToRgb(+m[1], +m[2], +m[3]), m[4] ? +m[4] / 100 : 1] as RGBA
  throw new Error(`unsupported color ${v}`)
}
const over = (fg: RGBA, bg: RGBA, alpha = fg[3]): RGBA => [0, 1, 2].map((i) => fg[i] * alpha + bg[i] * (1 - alpha)).concat(1) as RGBA
const lum = ([r, g, b]: number[]) => 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b)
function ratio(a: RGBA, b: RGBA) {
  const x = lum(a)
  const y = lum(b)
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)
}

const MODES: Mode[] = ["light", "dark"]

describe("color contrast (globals.css tokens)", () => {
  describe.each(MODES)("%s mode", (mode) => {
    // Status text on the page, on a card and on its own tint (Badge/destructive Button: /10 light, /20 dark;
    // light hover tint /15, dark hover /20 for the badge anchors).
    it.each(["success", "warning", "destructive"])("%s text >= 4.5:1 on the page and on its tint", (s) => {
      const t = tokens(mode, "default")
      const text = color(t, `${s}-text`)
      const fill = color(t, s)
      const tints = mode === "light" ? [0.1, 0.15] : [0.2]
      for (const surface of [color(t, "background"), color(t, "card")]) {
        expect(ratio(text, surface)).toBeGreaterThanOrEqual(4.5)
        for (const a of tints) expect(ratio(text, over(fill, surface, a))).toBeGreaterThanOrEqual(4.5)
      }
    })

    it.each(ACCENTS)("%s: primary button label >= 4.5:1, resting and hover", (accent) => {
      const t = tokens(mode, accent)
      const label = color(t, "primary-foreground")
      expect(ratio(label, color(t, "primary"))).toBeGreaterThanOrEqual(4.5)
      expect(ratio(label, color(t, "primary-hover"))).toBeGreaterThanOrEqual(4.5)
    })

    it.each(ACCENTS)("%s: focus ring >= 3:1 on page, card and popover", (accent) => {
      const t = tokens(mode, accent)
      const ring = color(t, "ring")
      for (const s of ["background", "card", "popover"]) expect(ratio(ring, color(t, s))).toBeGreaterThanOrEqual(3)
    })

    it("form-control borders >= 3:1 on page, card and popover", () => {
      const t = tokens(mode, "default")
      for (const s of ["background", "card", "popover"]) {
        const surface = color(t, s)
        expect(ratio(over(color(t, "control"), surface), surface)).toBeGreaterThanOrEqual(3)
      }
    })

    // The player menu's Autoplay switch, on a resting row (popover) and a highlighted one (accent). Unchecked uses
    // --control in both themes; its thumb is --background in light and --foreground in dark.
    it.each(ACCENTS)("%s: menu switch track >= 3:1 on the row and its thumb >= 3:1 on the track", (accent) => {
      const t = tokens(mode, accent)
      for (const s of ["popover", "accent"]) {
        const row = color(t, s)
        const off = over(color(t, "control"), row)
        expect(ratio(off, row), `off track on ${s}`).toBeGreaterThanOrEqual(3)
        expect(ratio(color(t, mode === "light" ? "background" : "foreground"), off), `off thumb on ${s}`).toBeGreaterThanOrEqual(3)
        // The checked track's outline: --primary itself in light. In dark primary can be under 3:1, so the track has a
        // --ring edge; the menu is drawn inside .player-skin, so that is the player's ring.
        expect(ratio(color(mode === "light" ? t : { ...t, ...playerSkin }, mode === "light" ? "primary" : "ring"), row), `on track on ${s}`).toBeGreaterThanOrEqual(3)
      }
      expect(ratio(color(t, mode === "light" ? "background" : "primary-foreground"), color(t, "primary")), "on thumb").toBeGreaterThanOrEqual(3)
    })

    // InfoChip on a Library card: the neutral pill (secondary) and the three quality tiers (status text on its tint,
    // /10 light and /20 dark), per accent. The focus ring around a chip is covered by the focus ring test above.
    it.each(ACCENTS)("%s: info chip text >= 4.5:1 on its fill on a card", (accent) => {
      const t = tokens(mode, accent)
      expect(ratio(color(t, "secondary-foreground"), color(t, "secondary")), "neutral").toBeGreaterThanOrEqual(4.5)
      for (const s of ["success", "warning", "destructive"])
        expect(ratio(color(t, `${s}-text`), over(color(t, s), color(t, "card"), mode === "light" ? 0.1 : 0.2)), s).toBeGreaterThanOrEqual(4.5)
    })

    // text-muted-foreground sits on the page, cards, popovers, the sidebar, and on the muted/secondary/accent fills
    // (hover rows, chips, selected rows, menu focus) and on their translucent forms (bg-muted/30 to /60).
    it.each(ACCENTS)("%s: muted-foreground text >= 4.5:1 on every surface it is used on", (accent) => {
      const t = tokens(mode, accent)
      const text = color(t, "muted-foreground")
      const surfaces = ["background", "card", "popover", "muted", "secondary", "accent", "sidebar", "sidebar-accent"]
      for (const s of surfaces) expect(ratio(text, color(t, s)), s).toBeGreaterThanOrEqual(4.5)
      for (const base of ["background", "card"])
        for (const a of [0.3, 0.4, 0.5, 0.6]) expect(ratio(text, over(color(t, "muted"), color(t, base), a)), `muted/${a * 100} on ${base}`).toBeGreaterThanOrEqual(4.5)
    })

    // The waveform seek bar: both bar colors against the player's own dark scrim, opaque and at the 0.92 it has
    // when the bar sits on a page (audio). Over a video the glass is translucent, so the picture decides.
    it.each(ACCENTS)("%s: waveform bars >= 3:1 on the player scrim", (accent) => {
      const monoLight = accent === "mono" && mode === "light"
      const t = { ...tokens(mode, accent), ...playerSkin, ...(monoLight ? playerSkinMonoLight : {}) }
      const scrim = color(t, "player-scrim")
      for (const surface of [scrim, over(scrim, color(tokens(mode, accent), "background"), 0.92)])
        for (const bar of ["player-wave-unplayed", "player-wave-played"]) expect(ratio(over(color(t, bar), surface), surface), bar).toBeGreaterThanOrEqual(3)
    })

    // The minimal (video) bar: no panel, a translucent pill behind each control group, and arbitrary video behind the
    // pill. White and black are the worst pictures either way. The bottom fade only adds darkness, so it is left out.
    it.each(ACCENTS)("%s: minimal-bar pill text >= 4.5:1, icons and focus ring >= 3:1, over any picture", (accent) => {
      const monoLight = accent === "mono" && mode === "light"
      const t = { ...tokens(mode, accent), ...playerSkin, ...(monoLight ? playerSkinMonoLight : {}), ...playerMinimal }
      const fg = color(t, "player-fg")
      for (const picture of [[1, 1, 1, 1], [0, 0, 0, 1]] as RGBA[]) {
        const pill = over(color(t, "player-scrim"), picture, PLAYER_PILL_OPACITY)
        const hover = over(color(t, "player-hover-bg"), pill)
        expect(ratio(fg, pill), "text").toBeGreaterThanOrEqual(4.5)
        expect(ratio(fg, hover), "text on hover").toBeGreaterThanOrEqual(4.5)
        expect(ratio(color(t, "ring"), pill), "focus ring").toBeGreaterThanOrEqual(3)
      }
    })

    // The video wave (silhouette) is deliberately weaker than the seek line it stands on. It is aria-hidden and the
    // slider underneath carries the position, so its threshold is below 3:1; the line beside it still meets 3:1.
    it.each(ACCENTS)("%s: video wave is visible, the seek line beside it >= 3:1", (accent) => {
      const monoLight = accent === "mono" && mode === "light"
      const t = { ...tokens(mode, accent), ...playerSkin, ...(monoLight ? playerSkinMonoLight : {}), ...playerMinimal }
      const scrim = color(t, "player-scrim")
      for (const wave of ["player-silhouette-unplayed", "player-silhouette-played"])
        expect(ratio(over(color(t, wave), scrim), scrim), wave).toBeGreaterThanOrEqual(WAVE_MIN)
      for (const line of ["player-track-bg", "player-accent"]) expect(ratio(over(color(t, line), scrim), scrim), line).toBeGreaterThanOrEqual(3)
    })

    it("the minimal bar never uses a backdrop-filter", () => {
      const rules = [...css.matchAll(/([^{}]*player-(?:minimal|pill|bottom-fade)[^{}]*)\{([^{}]*)\}/g)]
      expect(rules.length).toBeGreaterThan(4) // the sentinel: the rules were found
      for (const r of rules) expect(r[2], r[1]).not.toContain("backdrop")
    })

    // The page-title glow (main:has in globals.css). Its alpha is the token's at the very corner and eases to 0 at
    // GLOW_HEIGHT px down. The title row starts within a few px of the corner, so the title and its icons are
    // checked at the peak. Text under the title (AI Enhancement, "feature is off") is text-foreground/75 because
    // muted-foreground fails there in light mode; it is checked at the peak too.
    it.each(ACCENTS)("%s: title, its icons and the text under it pass over the page-title glow", (accent) => {
      const t = tokens(mode, accent)
      const background = color(t, "background")
      const glow = over(color(t, "page-glow"), background)
      expect(ratio(color(t, "foreground"), glow), "title").toBeGreaterThanOrEqual(4.5)
      expect(ratio(color(t, "ring"), glow), "sidebar icon").toBeGreaterThanOrEqual(3)
      expect(ratio(color(t, "muted-foreground"), glow), "info icon").toBeGreaterThanOrEqual(3)
      expect(ratio(over(color(t, "foreground"), glow, 0.75), glow), "text under the title").toBeGreaterThanOrEqual(4.5)
    })

    // A page's toolbar starts below the title; muted text in its transparent controls is centred about 68 px down.
    it.each(ACCENTS)("%s: muted toolbar text passes over what is left of the page-title glow", (accent) => {
      const t = tokens(mode, accent)
      const [r, g, b, peak] = color(t, "page-glow")
      const glow = over([r, g, b, peak * glowAt(68 / GLOW_HEIGHT)], color(t, "background"))
      expect(ratio(color(t, "muted-foreground"), glow)).toBeGreaterThanOrEqual(4.5)
    })

    it("the page-title glow has the size and shape the tests assume", () => {
      expect(css).toMatch(/radial-gradient\(\s*100% 100% at 0 0,\s*var\(--page-glow\),/)
      expect(css).toContain(`background-size: min(760px, 100%) ${GLOW_HEIGHT}px;`)
      expect(GLOW_STOPS.length).toBeGreaterThan(2) // the sentinel: the stops were parsed
    })

    it("--border stays a soft decorative edge (not turned into a control border)", () => {
      const t = tokens(mode, "default")
      const surface = color(t, "card")
      expect(ratio(over(color(t, "border"), surface), surface)).toBeLessThan(3)
    })
  })
})

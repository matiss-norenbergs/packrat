import { describe, expect, it } from "vitest"
import { barPaint, parsePlayerFx, type PlayerFx } from "./playerFx"
import { PLAYER_BAR_OPACITY_GLASS, PLAYER_BAR_OPACITY_STATIC } from "./playerTheme"

const set = (...f: PlayerFx[]) => new Set<PlayerFx>(f)

describe("parsePlayerFx", () => {
  it("is empty without the parameter or with an empty value", () => {
    expect([...parsePlayerFx("")]).toEqual([])
    expect([...parsePlayerFx("?playerDebug=1")]).toEqual([])
    expect([...parsePlayerFx("?playerFx=")]).toEqual([])
  })
  it("reads one flag and several", () => {
    expect([...parsePlayerFx("?playerFx=layer")]).toEqual(["layer"])
    expect([...parsePlayerFx("?playerDebug=1&playerFx=layer,noanim,blur")].sort()).toEqual(["blur", "layer", "noanim"])
  })
  it("ignores unknown flags, whitespace and case", () => {
    expect([...parsePlayerFx("?playerFx=%20layer%20,%20bogus,,NoAnim")].sort()).toEqual(["layer", "noanim"])
  })
})

describe("barPaint", () => {
  const base = { barStyle: "minimal" as const, visible: true }
  const blurred = (s: ReturnType<typeof barPaint>) => "backdropFilter" in s.style

  // A backdrop-filter over a video made Chrome flicker the bar (fullscreen) and bounce the picture (hovering the
  // seek bar on a scrolled page): no default state may bring it back.
  it.each([false, true])("the minimal bar over a video paints nothing and never blurs (fullscreen: %s)", (fullscreen) => {
    const p = barPaint({ ...base, fullscreen, fx: set() })
    expect(p.style).toEqual({})
    expect(blurred(p)).toBe(false)
    expect(p.blur).toBe(false)
    expect(p.fade).toBe(true)
  })
  it("the audio panel is a solid scrim without blur", () => {
    const p = barPaint({ barStyle: "panel", visible: true, fullscreen: false, fx: set() })
    expect(blurred(p)).toBe(false)
    expect(p.style.background).toContain(`${PLAYER_BAR_OPACITY_STATIC * 100}%`)
  })
  it("blur restores the glass, windowed and fullscreen", () => {
    for (const fullscreen of [false, true]) {
      const p = barPaint({ ...base, fullscreen, fx: set("blur") })
      expect(blurred(p)).toBe(true)
      expect(p.style.background).toContain(`${PLAYER_BAR_OPACITY_GLASS * 100}%`)
    }
  })
  it("layer adds the compositing hints", () => {
    const p = barPaint({ ...base, fullscreen: true, fx: set("layer") })
    expect(p.style).toMatchObject({ transform: "translateZ(0)", willChange: "opacity", isolation: "isolate" })
    expect(barPaint({ ...base, fullscreen: true, fx: set() }).style.transform).toBeUndefined()
  })
  it("noanim switches to visibility in fullscreen only", () => {
    const hidden = barPaint({ ...base, visible: false, fullscreen: true, fx: set("noanim") })
    expect(hidden.fade).toBe(false)
    expect(hidden.style).toMatchObject({ visibility: "hidden", opacity: 1 })
    expect(barPaint({ ...base, visible: true, fullscreen: true, fx: set("noanim") }).style.visibility).toBe("visible")
    const windowed = barPaint({ ...base, visible: false, fullscreen: false, fx: set("noanim") })
    expect(windowed.fade).toBe(true)
    expect(windowed.style.visibility).toBeUndefined()
  })
})

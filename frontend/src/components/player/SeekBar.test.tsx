import { fireEvent, render, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"
import { SeekBar } from "./SeekBar"
import { waveformBars } from "./waveformMath"

const peaks = [0, 64, 128, 255]

function setup(withPeaks: boolean) {
  const onSeek = vi.fn()
  const view = render(<SeekBar currentTime={25} duration={100} buffered={null} onSeek={onSeek} peaks={withPeaks ? peaks : undefined} />)
  return { ...view, onSeek, slider: screen.getByRole("slider", { name: "Seek" }) }
}
const waves = (root: HTMLElement) => root.querySelectorAll("[data-slot=player-wave]")
const played = (root: HTMLElement) => root.querySelector("[data-slot=player-played]") as HTMLElement
const aria = (el: HTMLElement) => Object.fromEntries([...el.attributes].filter((a) => a.name.startsWith("aria-") || a.name === "tabindex").map((a) => [a.name, a.value]))

describe("SeekBar waveform", () => {
  it("draws no bars without peaks", () => {
    const { container } = setup(false)
    expect(played(container).style.width).toBe("25%") // sentinel: the bar rendered
    expect(waves(container)).toHaveLength(0)
    expect(played(container).childElementCount).toBe(0)
  })

  it("draws a decorative muted row and an accent row clipped to the played width", () => {
    const { container } = setup(true)
    expect(waves(container)).toHaveLength(2)
    for (const svg of waves(container)) expect(svg.getAttribute("aria-hidden")).toBe("true")
    expect(played(container).style.width).toBe("25%")
    expect(played(container).querySelector("[data-slot=player-wave]")).toBeTruthy()
  })

  it("keeps the slider's ARIA values and keyboard behaviour", () => {
    const plain = setup(false)
    const plainAria = aria(plain.slider)
    plain.unmount()
    const { slider, onSeek } = setup(true)
    expect(aria(slider)).toEqual(plainAria)
    for (const key of ["ArrowRight", "ArrowLeft", "PageUp", "Home", "End"]) fireEvent.keyDown(slider, { key })
    expect(onSeek.mock.calls.map(([s]) => s)).toEqual([30, 20, 35, 0, 100])
  })
})

describe("waveformBars", () => {
  it("takes the loudest peak of each slice and keeps silence visible", () => {
    expect(waveformBars([0, 255, 0, 0], 2, 6)).toEqual([100, 6])
  })
  it("repeats peaks when there is room for more bars, and draws none without peaks", () => {
    expect(waveformBars([255, 0], 4, 6)).toEqual([100, 100, 6, 6])
    expect(waveformBars([], 4, 6)).toEqual([])
  })
})

describe("SeekBar wave style", () => {
  const wavy = (props: Partial<Parameters<typeof SeekBar>[0]> = {}) => {
    const onSeek = vi.fn()
    const view = render(<SeekBar currentTime={25} duration={100} buffered={null} onSeek={onSeek} peaks={peaks} waveStyle="wave" {...props} />)
    return { ...view, onSeek, slider: screen.getByRole("slider", { name: "Seek" }) }
  }
  const area = (root: HTMLElement) => root.querySelector("[data-slot=player-wave-area]") as HTMLElement
  const clip = (root: HTMLElement) => root.querySelector("[data-slot=player-wave-clip]") as HTMLElement

  it("keeps the track as it is and adds a hidden silhouette inside the slider, accent up to the playhead", () => {
    const { container, slider } = wavy()
    expect(area(container).getAttribute("aria-hidden")).toBe("true")
    expect(slider.contains(area(container))).toBe(true) // part of the hit area: a press on it seeks
    expect(waves(container)).toHaveLength(2)
    expect(clip(container).style.width).toBe("25%")
    // The unplayed fill starts at the playhead, so the two translucent fills never stack.
    expect(container.querySelector<HTMLElement>("[data-slot=player-wave-rest]")!.style.clipPath).toBe("inset(0px 0px 0px 25%)")
    // The plain track: its own accent fill, and no wave inside it.
    expect(played(container).style.width).toBe("25%")
    expect(played(container).childElementCount).toBe(0)
    expect(played(container).className).toContain("bg-(--player-accent)")
    expect(played(container).parentElement!.className).toContain("h-(--player-track)")
    expect(played(container).parentElement!.querySelector("svg")).toBeNull()
  })

  it.each(["bars", "wave"] as const)("sizes the handle and centers it on the playhead (%s)", (waveStyle) => {
    const { container } = wavy({ waveStyle })
    const classes = [...container.querySelector("[data-slot=player-seek-handle]")!.classList]
    expect(classes).toEqual(expect.arrayContaining(["size-(--player-handle)", "-translate-x-1/2", "-translate-y-1/2"]))
  })

  it("keeps the slider's ARIA values and keyboard behaviour", () => {
    const plain = setup(false)
    const plainAria = aria(plain.slider)
    plain.unmount()
    const { slider, onSeek } = wavy()
    expect(aria(slider)).toEqual(plainAria)
    for (const key of ["ArrowRight", "ArrowLeft", "PageUp", "Home", "End"]) fireEvent.keyDown(slider, { key })
    expect(onSeek.mock.calls.map(([s]) => s)).toEqual([30, 20, 35, 0, 100])
  })

  it("renders exactly the plain slider without peaks", () => {
    const plain = setup(false)
    const html = plain.container.innerHTML
    plain.unmount()
    const { container } = wavy({ peaks: undefined })
    expect(container.innerHTML).toBe(html)
  })

  it("changes no size or position class on hover or drag, apart from the track's own hover growth", () => {
    const { container, slider, onSeek } = wavy()
    const boxes = () => [slider, area(container), played(container).parentElement!.parentElement!].map((el) => el.getAttribute("class"))
    const before = boxes()
    fireEvent.pointerMove(slider, { clientX: 10 })
    expect(container.querySelector("[data-slot=player-seek-bubble]")).toBeTruthy() // sentinel: hovering
    expect(boxes()).toEqual(before)
    fireEvent.pointerDown(slider, { clientX: 10, button: 0, pointerType: "mouse" })
    expect(onSeek).toHaveBeenCalled() // sentinel: dragging
    expect(boxes()).toEqual(before)
  })
})

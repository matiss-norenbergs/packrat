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

import { describe, expect, it } from "vitest"
import { resamplePeaks, waveAreaPath } from "./waveformMath"

describe("resamplePeaks", () => {
  it("draws nothing without peaks or width", () => {
    expect(resamplePeaks([], 10, 12)).toEqual([])
    expect(resamplePeaks([255], 0, 12)).toEqual([])
  })
  it("keeps silence at the minimum height", () => {
    expect(resamplePeaks([0, 0, 0, 0], 2, 12)).toEqual([12, 12])
    expect(resamplePeaks([0, 0], 5, 12)).toEqual([12, 12, 12, 12, 12])
  })
  it("averages the loudest peak of each slice with its neighbours when there are fewer points than peaks", () => {
    // Slices 0 | 100 | 0 (percent): the lone spike spreads instead of standing as a needle.
    expect(resamplePeaks([0, 0, 255, 0, 0, 0], 3, 0)).toEqual([25, 50, 25])
  })
  it("eases between peaks, without overshooting, when there are more points than peaks", () => {
    const heights = resamplePeaks([0, 255], 8, 0)
    expect(heights).toHaveLength(8)
    expect(heights[0]).toBe(0)
    expect(heights.at(-1)).toBe(100)
    expect([...heights].sort((a, b) => a - b)).toEqual(heights)
    expect(new Set(heights).size).toBeGreaterThan(2) // in-between values, not two steps
  })
  it("draws a flat line from a single peak", () => {
    expect(resamplePeaks([255], 3, 12)).toEqual([100, 100, 100])
  })
})

describe("waveAreaPath", () => {
  it("is empty without heights", () => {
    expect(waveAreaPath([], 100)).toBe("")
  })
  it("closes a flat area for one height", () => {
    expect(waveAreaPath([25], 100)).toBe("M0 100V75L100 75V100Z")
  })
  it("starts and ends on the floor and curves through the midpoints", () => {
    expect(waveAreaPath([10, 50, 30], 100)).toBe("M0 100V90Q50 50 75 60L100 70V100Z")
  })
  it("stays inside the strip", () => {
    const heights = resamplePeaks([0, 255, 0, 255, 255, 0], 40, 12)
    const ys = [...waveAreaPath(heights, 390).matchAll(/[MQL ]-?[\d.]+ (-?[\d.]+)/g)].map((m) => Number(m[1]))
    expect(ys.length).toBeGreaterThan(10) // sentinel: the path was parsed
    expect(Math.min(...ys)).toBeGreaterThanOrEqual(0)
    expect(Math.max(...ys)).toBeLessThanOrEqual(100)
  })
})

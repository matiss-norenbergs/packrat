import { describe, expect, it, vi } from "vitest"
import { PROBE_BYTES, PROBE_REUSE_MS, PROBE_TIMEOUT_MS } from "./autoQuality"
import { forgetThroughput, probeThroughput, recallThroughput, rememberThroughput } from "./qualityProbe"

const answer = (chunks: number[], ok = true) => {
  const left = [...chunks]
  const cancel = vi.fn(async () => {})
  const read = async () => (left.length ? { done: false, value: new Uint8Array(left.shift()!) } : { done: true, value: undefined })
  return { ok, body: { getReader: () => ({ read, cancel }) } }
}

describe("probeThroughput", () => {
  it("asks for the first part of the file, uncached, with the session", async () => {
    const fetchMock = vi.fn(async () => answer([1000, 1000]))
    vi.stubGlobal("fetch", fetchMock)
    vi.spyOn(performance, "now").mockReturnValueOnce(0).mockReturnValueOnce(100)
    expect(await probeThroughput("/api/library/7/tiers/360", new AbortController().signal)).toEqual({ bps: 160_000, complete: true })
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/library/7/tiers/360",
      expect.objectContaining({ cache: "no-store", credentials: "include", headers: { Range: `bytes=0-${PROBE_BYTES - 1}` } }),
    )
  })

  it("gives up on a failed request", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => answer([], false)))
    expect(await probeThroughput("x", new AbortController().signal)).toBeNull()
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new TypeError("offline"))))
    expect(await probeThroughput("x", new AbortController().signal)).toBeNull()
  })

  it("counts a request that times out with nothing as a very slow link", async () => {
    vi.useFakeTimers()
    vi.stubGlobal(
      "fetch",
      vi.fn((_url: string, init: RequestInit) => new Promise((_, reject) => init.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError"))))),
    )
    const result = probeThroughput("x", new AbortController().signal)
    await vi.advanceTimersByTimeAsync(PROBE_TIMEOUT_MS)
    expect(await result).toEqual({ bps: 0, complete: false })
  })

  it("marks a measurement cut off by the time limit as incomplete", async () => {
    vi.useFakeTimers()
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        let first = true
        const read = () => {
          if (first) {
            first = false
            return Promise.resolve({ done: false, value: new Uint8Array(1000) })
          }
          return new Promise((_, reject) => init.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError"))))
        }
        return { ok: true, body: { getReader: () => ({ read, cancel: async () => {} }) } }
      }),
    )
    const result = probeThroughput("x", new AbortController().signal)
    await vi.advanceTimersByTimeAsync(PROBE_TIMEOUT_MS)
    expect(await result).toMatchObject({ complete: false })
  })
})

describe("remembered throughput", () => {
  it("is recalled until it is too old or forgotten", () => {
    rememberThroughput(5e6, 1000)
    expect(recallThroughput(1000 + PROBE_REUSE_MS - 1)).toBe(5e6)
    expect(recallThroughput(1000 + PROBE_REUSE_MS)).toBeNull()
    rememberThroughput(5e6, 1000)
    forgetThroughput()
    expect(recallThroughput(1000)).toBeNull()
  })
})

import { render } from "@testing-library/react"
import { useRef } from "react"
import { describe, expect, it } from "vitest"
import { fakeMedia } from "@/components/player/fakeMedia"
import { useTierSource } from "./useVideoQuality"

function Player({ height }: { height: number | null }) {
  const ref = useRef<HTMLVideoElement>(null)
  useTierSource(ref, { id: 7, path: "m/a.mp4" }, height, "m/a.mp4")
  return <video ref={ref} />
}

// What setting `src` does in a browser: the load algorithm resets the position, the play state and the speed.
function media() {
  const el = document.querySelector("video")!
  const state = fakeMedia(el)
  Object.defineProperty(el, "src", {
    configurable: true,
    get: () => el.getAttribute("src"),
    set: (v: string) => {
      el.setAttribute("src", v)
      Object.assign(state, { currentTime: 0, paused: true, playbackRate: state.defaultPlaybackRate })
    },
  })
  return { el, state }
}

describe("useTierSource", () => {
  it("plays the height it is told to and ignores the player's saved preference, without writing one", () => {
    localStorage.setItem("packrat:player-quality", "480")
    const view = render(<Player height={null} />)
    const el = document.querySelector("video")!
    expect(el.getAttribute("src")).toBe("/media-files/m/a.mp4")
    view.rerender(<Player height={720} />)
    expect(el.getAttribute("src")).toBe("/api/library/7/tiers/720")
    expect(localStorage.getItem("packrat:player-quality")).toBe("480")
  })

  it("keeps the time, speed and play state on the element from the moment of the switch", () => {
    const view = render(<Player height={null} />)
    const m = media()
    Object.assign(m.state, { currentTime: 33, paused: false, playbackRate: 1.5 })
    view.rerender(<Player height={480} />)
    expect(m.state).toMatchObject({ currentTime: 33, paused: false, playbackRate: 1.5 })
    expect(document.querySelector("video")).toBe(m.el)
  })

  it("leaves a paused video paused, also across a second switch before the first loaded", () => {
    const view = render(<Player height={null} />)
    const m = media()
    m.state.currentTime = 12
    view.rerender(<Player height={480} />)
    view.rerender(<Player height={720} />)
    expect(m.state).toMatchObject({ currentTime: 12, paused: true })
    expect(m.el.play).not.toHaveBeenCalled()
  })

  it("does not undo a pause made while the new source is loading", () => {
    const view = render(<Player height={null} />)
    const m = media()
    m.el.play()
    view.rerender(<Player height={480} />)
    m.el.pause()
    m.el.dispatchEvent(new Event("loadedmetadata"))
    expect(m.state.paused).toBe(true)
  })
})

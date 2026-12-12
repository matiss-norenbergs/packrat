import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter } from "react-router-dom"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { TooltipProvider } from "@/components/ui/tooltip"
import { trackClient } from "@/test/clients"
import { mockFetch } from "@/test/mockApi"
import { settleQueries } from "@/test/settle"
import type { LibraryItem } from "@/types/api"
import { LibraryItemDetail } from "./LibraryItemDetail"
import { RevealAllProvider, useRevealAll } from "./RevealAllContext"

// The page's one-time setup of its media element (stored volume, resume position, autoplay) must happen for every
// element it creates: after revealing a private item, after a re-reveal and after moving to another item.

vi.mock("@/components/library/LibraryItemActionsMenu", () => ({ LibraryItemActionsMenu: () => null }))

const STORAGE_KEY = "packrat:player-volume"

// jsdom's media elements don't play, and an element only exists once the item is revealed (with its effects already
// run by then), so the fake lives on the prototype rather than on one element (compare player/fakeMedia).
interface Fake {
  volume: number
  muted: boolean
  currentTime: number
  readyState: number
}
let fakes = new WeakMap<HTMLMediaElement, Fake>()
let log: string[] = []
function fake(el: HTMLMediaElement): Fake {
  let f = fakes.get(el)
  if (!f) fakes.set(el, (f = { volume: 1, muted: false, currentTime: 0, readyState: 0 }))
  return f
}
function defineMedia(key: keyof Fake, onSet?: (el: HTMLMediaElement, value: never) => void) {
  Object.defineProperty(window.HTMLMediaElement.prototype, key, {
    configurable: true,
    get(this: HTMLMediaElement) {
      return fake(this)[key]
    },
    set(this: HTMLMediaElement, value: never) {
      fake(this)[key] = value
      onSet?.(this, value)
    },
  })
}
const volumeChanged = (el: HTMLMediaElement) => el.dispatchEvent(new Event("volumechange"))
defineMedia("volume", volumeChanged)
defineMedia("muted", volumeChanged)
defineMedia("readyState")
defineMedia("currentTime", (el, value) => {
  log.push(`seek ${value}`)
  el.dispatchEvent(new Event("seeked"))
})

/** The browser got the file's metadata: only now may the page seek and play. */
function loadMetadata(el: HTMLMediaElement) {
  fake(el).readyState = 1
  fireEvent(el, new Event("loadedmetadata"))
}
/** Playback reaching a position on its own (no seek). */
const playedTo = (el: HTMLMediaElement, seconds: number) => {
  fake(el).currentTime = seconds
}
const media = (tag: "video" | "audio" = "video") => {
  const el = document.querySelector(tag)
  if (!el) throw new Error(`no <${tag}> element`)
  return el
}

function item(over: Partial<LibraryItem> = {}): LibraryItem {
  return {
    id: 1, title: "Clip", filename: "f.mp4", path: "m/f.mp4", mediaType: "video", status: "available", collectionId: null,
    collectionName: null, tags: [], blurred: true, thumbnail: null, thumbnailMediumPath: null, description: null,
    originalUrl: null, downloadedAt: "2026-01-01T00:00:00Z", fileSizeBytes: null, year: null, seasonNumber: null,
    sequenceNumber: null, playbackPositionSeconds: 40, resolution: "1920x1080", thumbnailWidth: 1280, thumbnailHeight: 720,
    galleryCount: 0, generateNfo: false, nfoExists: false, hasWaveform: false, waveformPath: null, thumbnailEnhancedMode: null,
    ...over,
  } as unknown as LibraryItem
}
const OTHER: Partial<LibraryItem> = { id: 2, title: "Other", filename: "g.mp4", path: "m/g.mp4", playbackPositionSeconds: 15 }

let libraryAutoplay = false

beforeEach(() => {
  fakes = new WeakMap()
  log = []
  libraryAutoplay = false
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {} }))
  window.HTMLMediaElement.prototype.play = () => {
    log.push("play")
    return Promise.resolve()
  }
  window.HTMLMediaElement.prototype.pause = () => {}
  window.HTMLMediaElement.prototype.load = () => {}
  mockFetch((url) => {
    if (url.endsWith("/settings")) return { status: 200, body: { privacyEnabled: true, libraryAutoplay } }
    if (url.endsWith("/tags") || url.endsWith("/artists")) return { status: 200, body: [] }
    if (url.endsWith("/progress")) return { status: 200, body: {} }
    return { status: 404 }
  })
})

// Stands in for whatever locks a revealed item again (the item page itself only reveals).
function HideAgain() {
  const { hideItem } = useRevealAll()
  return (
    <button type="button" onClick={() => hideItem(1)}>
      Hide again
    </button>
  )
}

type Props = { subject: LibraryItem; resumeAt?: number; resumePaused?: boolean }

async function renderDetail(props: Props) {
  const client = trackClient(new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } }))
  const tree = ({ subject, ...rest }: Props) => (
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <TooltipProvider>
          <RevealAllProvider>
            <HideAgain />
            <LibraryItemDetail item={subject} backTo="/back" playerHeightClass="h-96" {...rest} />
          </RevealAllProvider>
        </TooltipProvider>
      </MemoryRouter>
    </QueryClientProvider>
  )
  const view = render(tree(props))
  // Autoplay is read when the element appears, so the settings have to be in by then.
  await settleQueries()
  return { update: (next: Props) => view.rerender(tree(next)) }
}

const reveal = () => userEvent.click(screen.getByRole("button", { name: /This item is private/ }))
const hideAgain = () => userEvent.click(screen.getByRole("button", { name: "Hide again" }))

describe("LibraryItemDetail media setup", () => {
  it("applies the stored volume to a private item's element once it is revealed", async () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ volume: 0.3, muted: true }))
    await renderDetail({ subject: item() })
    expect(document.querySelector("video")).toBeNull()
    await reveal()
    expect(media().volume).toBe(0.3)
    expect(media().muted).toBe(true)
  })

  it("does the same for audio", async () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ volume: 0.3, muted: true }))
    await renderDetail({ subject: item({ mediaType: "audio", filename: "f.mp3", path: "m/f.mp3" }) })
    await reveal()
    expect(media("audio").volume).toBe(0.3)
    expect(media("audio").muted).toBe(true)
  })

  it("saves a volume change made after the reveal", async () => {
    await renderDetail({ subject: item() })
    await reveal()
    media().volume = 0.5
    media().muted = true
    expect(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null")).toEqual({ volume: 0.5, muted: true })
  })

  it("seeks to the saved position after the reveal and stays paused with Autoplay off", async () => {
    await renderDetail({ subject: item() })
    await reveal()
    loadMetadata(media())
    expect(log).toEqual(["seek 40"])
  })

  it("starts playing after the seek with Autoplay on", async () => {
    libraryAutoplay = true
    await renderDetail({ subject: item() })
    await reveal()
    expect(log).toEqual([])
    loadMetadata(media())
    expect(log).toEqual(["seek 40", "play"])
  })

  it("sets up the new element when the page moves to another item", async () => {
    libraryAutoplay = true
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ volume: 0.3, muted: true }))
    const { update } = await renderDetail({ subject: item({ blurred: false }) })
    const first = media()
    loadMetadata(first)
    log = []
    update({ subject: item({ ...OTHER, blurred: false }) })
    await settleQueries()
    expect(media()).not.toBe(first)
    expect(media().volume).toBe(0.3)
    expect(media().muted).toBe(true)
    loadMetadata(media())
    expect(log).toEqual(["seek 15", "play"])
  })

  it("goes back to where the user got to on a re-reveal, not to the older saved position", async () => {
    await renderDetail({ subject: item(), resumeAt: 20 })
    await reveal()
    loadMetadata(media())
    expect(log).toEqual(["seek 20"])
    playedTo(media(), 70)
    await hideAgain()
    log = []
    await reveal()
    loadMetadata(media())
    expect(log).toEqual(["seek 70"])
  })

  it("keeps the saved position when the item was hidden again before it loaded", async () => {
    await renderDetail({ subject: item() })
    await reveal()
    await hideAgain()
    await reveal()
    loadMetadata(media())
    expect(log).toEqual(["seek 40"])
  })

  it("does not carry one item's position over to another", async () => {
    const { update } = await renderDetail({ subject: item({ blurred: false }) })
    loadMetadata(media())
    playedTo(media(), 70)
    log = []
    update({ subject: item({ ...OTHER, blurred: false }) })
    loadMetadata(media())
    expect(log).toEqual(["seek 15"])
  })

  it("does not seek or play again when something else about the item changes", async () => {
    libraryAutoplay = true
    const { update } = await renderDetail({ subject: item() })
    await reveal()
    loadMetadata(media())
    expect(log).toEqual(["seek 40", "play"])
    const el = media()
    playedTo(el, 55)
    update({ subject: item({ title: "Renamed", playbackPositionSeconds: 50 }) })
    expect(screen.getByRole("heading", { name: "Renamed" })).toBeInTheDocument()
    expect(media()).toBe(el)
    expect(log).toEqual(["seek 40", "play"])
  })
})

import { fireEvent, render, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"
import { TooltipProvider } from "@/components/ui/tooltip"
import type { ThumbnailGalleryImage } from "@/types/api"
import { ThumbnailGalleryTile } from "./ThumbnailGalleryTile"

vi.mock("@/hooks/useSettings", () => ({ useSettings: () => ({ data: {} }) }))

// The tile's hover buttons: the mouse reveal (hover / focus) stays as it was, and under pointer-coarse they are
// always visible with a 44 px tap area (a 26 px circle: 14 px icon + p-1.5, so a 9 px inset).
const IMG: ThumbnailGalleryImage = {
  id: 1, imagePath: "g/1.jpg", width: 640, height: 360, timestampSeconds: 3, isFavorite: false, createdAt: "2026-01-01", enhancedMode: null,
}

function renderTile(image: ThumbnailGalleryImage = IMG) {
  render(
    <TooltipProvider>
      <ThumbnailGalleryTile
        image={image} index={0} manageMode={false} selected={false} current={false} applyDisabled={false}
        onSelect={vi.fn()} onOpen={vi.fn()} onApply={vi.fn()} onToggleFavorite={vi.fn()} onRemove={vi.fn()}
      />
    </TooltipProvider>,
  )
}

describe("ThumbnailGalleryTile touch targets", () => {
  it.each(["Set as thumbnail", "Add to favorites", "Remove from gallery"])("%s is always shown on touch with a 44 px hit area", (name) => {
    renderTile()
    const btn = screen.getByRole("button", { name })
    expect(btn).toHaveClass("pointer-coarse:opacity-100", "pointer-coarse:after:-inset-[9px]", "pointer-coarse:after:absolute")
    // the mouse path is unchanged
    expect(btn).toHaveClass("opacity-0", "group-hover:opacity-100", "focus-visible:opacity-100", "absolute")
    expect(btn).not.toHaveClass("pointer-coarse:relative")
  })

  it("a favorited tile's heart keeps no hover-only classes but still has the hit area", () => {
    renderTile({ ...IMG, isFavorite: true })
    const btn = screen.getByRole("button", { name: "Remove from favorites" })
    expect(btn).not.toHaveClass("opacity-0")
    expect(btn).toHaveClass("pointer-coarse:after:-inset-[9px]")
  })
})

// A copy of an enhanced thumbnail says so after the size: the word on a wide tile, an icon-only button (named, with a tap
// popover) on a narrow one. jsdom cannot evaluate container queries, so this asserts the structure: both forms exist and
// each carries the container-query class that shows it at its width.
describe("ThumbnailGalleryTile enhanced mark", () => {
  it.each([
    ["sharpen", "Sharpened", "Thumbnail enhanced (sharpened)"],
    ["upscale", "Upscaled", "Thumbnail enhanced (upscaled)"],
  ] as const)("%s shows the word, with an icon-only fallback that keeps the meaning", (mode, word, label) => {
    renderTile({ ...IMG, enhancedMode: mode })
    const wordEl = screen.getByTestId("enhanced-word")
    expect(wordEl).toHaveTextContent(word)
    expect(wordEl).toHaveClass("@max-[12.5rem]:hidden")
    const icon = screen.getByRole("button", { name: label })
    expect(icon).toBe(screen.getByTestId("enhanced-icon"))
    expect(icon).toHaveClass("hidden", "@max-[12.5rem]:flex", "pointer-coarse:after:size-11")
    expect(icon).not.toHaveTextContent(word)
  })

  it("the icon-only form opens its explanation on click (the tap path)", async () => {
    renderTile({ ...IMG, enhancedMode: "sharpen" })
    fireEvent.click(screen.getByTestId("enhanced-icon")) // a tap: no mouse hover precedes it
    expect(await screen.findByText("Thumbnail enhanced (sharpened)", { selector: "[data-slot=popover-content]" })).toBeInTheDocument()
  })

  it("shows nothing for a plain image, and keeps the frame time visible", () => {
    renderTile({ ...IMG, enhancedMode: null })
    expect(screen.queryByTestId("enhanced-word")).toBeNull()
    expect(screen.queryByTestId("enhanced-icon")).toBeNull()
    // sentinel: the row itself rendered (size and frame time)
    expect(screen.getByText("640×360")).toBeInTheDocument()
    expect(screen.getByText("0:03")).toBeInTheDocument()
  })

  it("does not overlap the Current chip: the caption is outside the image box, in its own container", () => {
    renderTile({ ...IMG, enhancedMode: "sharpen" })
    const caption = screen.getByTestId("enhanced-word").closest(".\\@container")
    expect(caption).not.toBeNull()
    expect(caption).not.toContainElement(screen.getByAltText("Saved thumbnail"))
  })
})

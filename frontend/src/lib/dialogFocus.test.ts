import { describe, expect, it } from "vitest"
import { focusPastHeader } from "@/lib/dialogFocus"

function content(html: string) {
  const el = document.createElement("div")
  el.innerHTML = html
  document.body.append(el)
  return el
}
// Radix dispatches a cancelable event on the content element.
const open = (el: HTMLElement) => {
  const event = new Event("focusScope.autoFocusOnMount", { cancelable: true })
  el.addEventListener(event.type, focusPastHeader)
  el.dispatchEvent(event)
  return event
}

describe("focusPastHeader", () => {
  it("skips the header's info icon and focuses the first control after it", () => {
    const el = content('<div data-slot="dialog-header"><button aria-label="About X"></button></div><input aria-label="field" /><button aria-label="Close"></button>')
    const event = open(el)
    expect(document.activeElement).toBe(el.querySelector("input"))
    expect(event.defaultPrevented).toBe(true)
  })

  it("skips disabled controls", () => {
    const el = content('<div data-slot="dialog-header"><button></button></div><button disabled></button><button aria-label="go"></button>')
    open(el)
    expect(document.activeElement).toBe(el.querySelector('[aria-label="go"]'))
  })

  it("leaves Radix's default alone when only the header is focusable", () => {
    const el = content('<div data-slot="dialog-header"><button></button></div>')
    expect(open(el).defaultPrevented).toBe(false)
  })
})

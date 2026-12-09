// Initial focus for a dialog whose title row carries an info icon.
//
// Radix focuses the first tabbable element of the content when a dialog opens. A title `InfoPopover` is the first one in
// DOM order, so it would steal focus from the control the dialog used to open on. `onOpenAutoFocus={focusPastHeader}`
// focuses the first tabbable element that is not in the dialog header instead (the same element Radix picked before the
// icon existed), and leaves Radix's default alone when there is none.
const TABBABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

export function focusPastHeader(event: Event) {
  const content = event.currentTarget
  if (!(content instanceof HTMLElement)) return
  const target = Array.from(content.querySelectorAll<HTMLElement>(TABBABLE)).find((el) => !el.closest("[data-slot=dialog-header]"))
  if (!target) return
  event.preventDefault()
  target.focus()
}

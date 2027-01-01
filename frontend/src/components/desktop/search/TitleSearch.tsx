import { lazy, Suspense, useCallback, useEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent } from "react"
import { createPortal } from "react-dom"
import { useLocation, useNavigationType } from "react-router-dom"
import { Search } from "lucide-react"
import { isLayerOpen, watchLayers } from "@/lib/openLayer"
import { showsTitleBar } from "@/lib/titleBar"
import { getTitleSearchSlot, subscribeTitleSearchSlot } from "@/lib/titleSearch"
import type { SearchPanelHandle } from "./SearchPanel"

// Its own chunk: only the desktop app ever opens it.
const SearchPanel = lazy(() => import("./SearchPanel").then((m) => ({ default: m.SearchPanel })))

const LISTBOX_ID = "title-search-results"

/**
 * The desktop title bar's search box. Each signed-in layout renders one, which puts the box into the
 * bar's slot (lib/titleSearch), so it has the app's router, queries and reveal state. Nothing on the
 * web or Android.
 */
export function TitleSearch() {
  const slot = useSyncExternalStore(subscribeTitleSearchSlot, getTitleSearchSlot)
  if (!showsTitleBar() || !slot) return null
  return createPortal(<SearchBox />, slot)
}

function SearchBox() {
  const inputRef = useRef<HTMLInputElement>(null)
  const panelRef = useRef<SearchPanelHandle>(null)
  // What had focus before the box took it; Escape gives it back.
  const returnRef = useRef<HTMLElement | null>(null)
  const [open, setOpen] = useState(false)
  const [text, setText] = useState("")
  const [activeId, setActiveId] = useState<string>()
  const layerOpen = useSyncExternalStore(watchLayers, isLayerOpen)
  const location = useLocation()
  const navigationType = useNavigationType()

  const close = useCallback((restoreFocus: boolean) => {
    setOpen(false)
    setText("")
    setActiveId(undefined)
    const input = inputRef.current
    const previous = returnRef.current
    returnRef.current = null
    if (!input || document.activeElement !== input) return
    if (restoreFocus && previous?.isConnected) previous.focus()
    // Nothing had focus, or it is gone: don't leave the caret in the bar.
    if (document.activeElement === input) input.blur()
  }, [])

  // Another page, Back or Forward, or a dialog closes it. Not a page updating its own URL in place (the
  // Library's debounced filter can land just after the box was opened).
  const [shown, setShown] = useState({ pathname: location.pathname, key: location.key })
  const moved = shown.pathname !== location.pathname || (navigationType === "POP" && shown.key !== location.key)
  if (shown.key !== location.key || (open && layerOpen)) {
    setShown({ pathname: location.pathname, key: location.key })
    if (moved || layerOpen) {
      setOpen(false)
      setText("")
    }
  }
  useEffect(() => {
    // Closed from above while the caret was still in it (a picked result has already left).
    if (!open && document.activeElement === inputRef.current) inputRef.current?.blur()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the page changes, not on every open and close
  }, [location.pathname])

  useEffect(() => {
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if (!e.ctrlKey || e.altKey || e.shiftKey || e.metaKey || e.repeat || e.defaultPrevented) return
      if (e.key.toLowerCase() !== "k") return
      const input = inputRef.current
      // Not under a dialog, sheet or menu, nor in fullscreen, where the bar is hidden.
      if (!input || isLayerOpen() || document.fullscreenElement) return
      e.preventDefault()
      if (document.activeElement === input) {
        setOpen(true)
        input.select()
      } else input.focus()
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [])

  // A press anywhere else closes it. Capture phase: the bar stops its own pointerdown events.
  useEffect(() => {
    if (!open) return
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target instanceof Element ? e.target : null
      if (target === inputRef.current || target?.closest("[data-slot^=title-search-]")) return
      close(false)
    }
    document.addEventListener("pointerdown", onPointerDown, true)
    return () => document.removeEventListener("pointerdown", onPointerDown, true)
  }, [open, close])

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return
    if (e.key === "Escape") {
      // Claimed here, so nothing on the page acts on it too.
      e.preventDefault()
      e.stopPropagation()
      close(true)
    } else if (e.key === "Tab") {
      close(false)
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault()
      if (open) panelRef.current?.move(e.key === "ArrowDown" ? 1 : -1)
      else setOpen(true)
    } else if (e.key === "Enter") {
      e.preventDefault()
      panelRef.current?.activate()
    }
  }

  return (
    <>
      <div className="relative w-full">
        <Search aria-hidden className="pointer-events-none absolute inset-y-0 left-2.5 my-auto size-3.5 text-muted-foreground" />
        <input
          ref={inputRef}
          type="text"
          role="combobox"
          aria-label="Search Packrat"
          aria-keyshortcuts="Control+K"
          aria-expanded={open}
          aria-controls={open ? LISTBOX_ID : undefined}
          aria-activedescendant={open ? activeId : undefined}
          aria-autocomplete="list"
          // Nothing typed here may be remembered by the webview (or sent to a spelling service).
          autoComplete="off"
          spellCheck={false}
          placeholder="Search Packrat"
          disabled={layerOpen && !open}
          value={text}
          onChange={(e) => {
            setText(e.target.value)
            setOpen(true)
          }}
          onFocus={(e) => {
            if (e.relatedTarget instanceof HTMLElement) returnRef.current = e.relatedTarget
            setOpen(true)
          }}
          onBlur={(e) => {
            // Focus moved to something else. Without a target it was the window losing focus: stay open.
            if (e.relatedTarget) close(false)
          }}
          onClick={() => setOpen(true)}
          onKeyDown={onKeyDown}
          className="h-7 w-full rounded-md border border-input bg-background pr-14 pl-8 text-sm text-foreground outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/50 disabled:opacity-50 pointer-coarse:h-11"
        />
        <kbd
          aria-hidden
          className="pointer-events-none absolute inset-y-0 right-2 my-auto flex h-4 items-center rounded border px-1 font-sans text-[10px] text-muted-foreground"
        >
          Ctrl K
        </kbd>
      </div>
      {open && (
        <Suspense fallback={null}>
          <SearchPanel
            ref={panelRef}
            listboxId={LISTBOX_ID}
            text={text}
            onActiveChange={setActiveId}
            onClose={close}
          />
        </Suspense>
      )}
    </>
  )
}

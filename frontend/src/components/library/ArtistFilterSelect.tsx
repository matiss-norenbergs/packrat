import { useId, useMemo, useRef, useState } from "react"
import { CheckIcon, ChevronDownIcon } from "lucide-react"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"
import type { Artist } from "@/types/api"

/** The picker's values: "" = all artists, "none" = items without an artist, otherwise an artist id as a string. */
export const ALL_ARTISTS = ""
export const NO_ARTIST_VALUE = "none"

interface Option {
  value: string
  label: string
  count?: number
}

interface ArtistFilterSelectProps {
  value: string
  onValueChange: (value: string) => void
  artists: readonly Artist[] | undefined
  id?: string
}

const SPECIAL_OPTIONS: readonly Option[] = [
  { value: ALL_ARTISTS, label: "All artists" },
  { value: NO_ARTIST_VALUE, label: "No artist" },
]

/**
 * Searchable Artist picker of the Library's Filters & Sort dialog. A Select cannot search and artist lists get long, so
 * this is a small combobox: a search box over a listbox, type to filter, arrows move, Enter picks, Escape closes.
 * It shows the artists' real names (the Library filter is not masked, see docs/FEATURES.md) and how many items each has.
 */
export function ArtistFilterSelect({ value, onValueChange, artists, id }: ArtistFilterSelectProps) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState("")
  const [activeIndex, setActiveIndex] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLUListElement>(null)
  const listId = useId()

  const artistOptions = useMemo<Option[]>(
    () =>
      [...(artists ?? [])]
        .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }))
        .map((a) => ({ value: String(a.id), label: a.name, count: a.usageCount })),
    [artists],
  )

  const needle = query.trim().toLowerCase()
  const options = useMemo(() => {
    if (!needle) return [...SPECIAL_OPTIONS, ...artistOptions]
    return [...SPECIAL_OPTIONS, ...artistOptions].filter((o) => o.label.toLowerCase().includes(needle))
  }, [needle, artistOptions])
  const specialCount = needle ? options.filter((o) => SPECIAL_OPTIONS.some((s) => s.value === o.value)).length : SPECIAL_OPTIONS.length

  // Only the closed value matters for the trigger; an id that is not in the list (deleted) reads as "All artists".
  const selected = [...SPECIAL_OPTIONS, ...artistOptions].find((o) => o.value === value) ?? SPECIAL_OPTIONS[0]

  const optionId = (i: number) => `${listId}-opt-${i}`
  const move = (to: number) => {
    const next = Math.max(0, Math.min(options.length - 1, to))
    setActiveIndex(next)
    document.getElementById(optionId(next))?.scrollIntoView?.({ block: "nearest" })
  }
  const choose = (option: Option) => {
    onValueChange(option.value)
    setOpen(false)
  }

  const onOpenChange = (next: boolean) => {
    setOpen(next)
    if (next) {
      setQuery("")
      const at = [...SPECIAL_OPTIONS, ...artistOptions].findIndex((o) => o.value === selected?.value)
      setActiveIndex(Math.max(0, at))
    }
  }

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") move(activeIndex + 1)
    else if (e.key === "ArrowUp") move(activeIndex - 1)
    else if (e.key === "Home") move(0)
    else if (e.key === "End") move(options.length - 1)
    else if (e.key === "Enter") {
      const option = options[activeIndex]
      if (option) choose(option)
    } else return
    e.preventDefault()
  }

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>
        <button
          type="button"
          id={id}
          aria-label={`Artist: ${selected?.label ?? ""}`}
          aria-haspopup="listbox"
          aria-expanded={open}
          className="flex h-8 w-full items-center justify-between gap-1.5 rounded-lg border border-control bg-transparent py-2 pr-2 pl-2.5 text-sm transition-colors outline-none select-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring pointer-coarse:h-11 dark:bg-input/30 dark:hover:bg-input/50"
        >
          <span className="truncate">{selected?.label}</span>
          <ChevronDownIcon className="pointer-events-none size-4 shrink-0 text-muted-foreground" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        collisionPadding={8}
        // Never taller than the room on its side of the trigger, so on a short window the search box is not cut off: the list shrinks and scrolls.
        className="flex max-h-(--radix-popover-content-available-height) w-(--radix-popover-trigger-width) min-w-56 flex-col p-1"
        onOpenAutoFocus={(e) => {
          e.preventDefault()
          inputRef.current?.focus()
        }}
      >
        <Input
          ref={inputRef}
          role="combobox"
          aria-label="Search artists"
          aria-expanded
          aria-controls={listId}
          aria-activedescendant={options.length > 0 ? optionId(Math.min(activeIndex, options.length - 1)) : undefined}
          aria-autocomplete="list"
          autoComplete="off"
          placeholder="Search artists…"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value)
            setActiveIndex(0)
          }}
          onKeyDown={onKeyDown}
          className="mb-1 shrink-0 pointer-coarse:h-11"
        />
        <ul ref={listRef} id={listId} role="listbox" aria-label="Artists" className="max-h-60 min-h-0 flex-1 overflow-y-auto overscroll-contain">
          {options.length === 0 && <li className="px-2 py-1.5 text-sm text-muted-foreground">No artists found</li>}
          {options.map((option, i) => (
            <li
              key={option.value || "all"}
              id={optionId(i)}
              role="option"
              aria-selected={option.value === (selected?.value ?? ALL_ARTISTS)}
              data-active={i === activeIndex || undefined}
              // Keep the focus in the search box while pointing at the list.
              onMouseDown={(e) => e.preventDefault()}
              onMouseMove={() => i !== activeIndex && setActiveIndex(i)}
              onClick={() => choose(option)}
              className={cn(
                "group flex min-h-8 cursor-default items-center gap-2 rounded-md px-2 py-1 text-sm pointer-coarse:min-h-11",
                "data-active:bg-accent data-active:text-accent-foreground",
                i === specialCount - 1 && i < options.length - 1 && "mb-1 border-b border-border rounded-b-none pb-1.5",
              )}
            >
              <span className="min-w-0 flex-1 truncate">{option.label}</span>
              {option.count != null && <span className="shrink-0 text-xs tabular-nums text-muted-foreground group-data-active:text-accent-foreground">{option.count}</span>}
              {option.value === (selected?.value ?? ALL_ARTISTS) && <CheckIcon className="size-4 shrink-0" aria-hidden />}
            </li>
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  )
}

import { useEffect, useImperativeHandle, useState, type ReactNode, type Ref } from "react"
import { createPortal } from "react-dom"
import { useLocation, useNavigate } from "react-router-dom"
import { Folder, Mic2, RotateCcw, Search, Tag, type LucideIcon } from "lucide-react"
import { BlurredThumbnail } from "@/components/BlurredThumbnail"
import { MediaTypePlaceholder } from "@/components/MediaTypePlaceholder"
import { useRevealAll } from "@/components/library/RevealAllContext"
import { useArtistNameMask } from "@/hooks/useArtistNameMask"
import { useSettings } from "@/hooks/useSettings"
import { useTagNameMask } from "@/hooks/useTagNameMask"
import { librarySmallThumbnailUrl } from "@/lib/api"
import { libraryViewOf } from "@/lib/libraryView"
import { cn, formatDuration, hashText } from "@/lib/utils"
import type { LibraryItem } from "@/types/api"
import { useSearchResults } from "./useSearchResults"

export interface SearchPanelHandle {
  /** Moves the highlight, wrapping around. */
  move: (delta: 1 | -1) => void
  /** Opens the highlighted row. */
  activate: () => void
}

interface Option {
  key: string
  content: ReactNode
  run: () => void
}

interface Group {
  label: string
  options: Option[]
  /** A line under the rows: loading or failed. */
  note?: string
  /** No visible heading. */
  bare?: boolean
}

const optionId = (key: string) => `title-search-option-${key}`

export function SearchPanel({
  ref,
  listboxId,
  text,
  onActiveChange,
  onClose,
}: {
  ref: Ref<SearchPanelHandle>
  listboxId: string
  text: string
  onActiveChange: (id: string | undefined) => void
  onClose: (restoreFocus: boolean) => void
}) {
  const results = useSearchResults(text)
  const { typed } = results
  const navigate = useNavigate()
  const location = useLocation()
  const { data: settings } = useSettings()
  const { revealAll, isRevealed } = useRevealAll()
  const maskTag = useTagNameMask()
  const maskArtist = useArtistNameMask()

  const inBrowse = location.pathname.startsWith("/browse")

  const go = (to: string, state?: unknown) => {
    onClose(false)
    navigate(to, { state })
  }
  const toLibrary = (params: Record<string, string>) => go(`/library?${new URLSearchParams(params)}`, { startAtTop: true })

  const openItem = (item: LibraryItem) => {
    // From one item page to another, the back link keeps pointing at the list the first was opened from.
    const onItemPage = /^\/(library|browse)\/\d+$/.test(location.pathname)
    const from = onItemPage
      ? (location.state as { from?: string } | null)?.from
      : `${location.pathname}${location.search}`
    go(`${inBrowse ? "/browse" : "/library"}/${item.id}`, { from, fromKey: onItemPage ? undefined : location.key })
  }

  const itemOption = (item: LibraryItem): Option => {
    const revealed = isRevealed(item.id)
    const thumbnail = librarySmallThumbnailUrl(item)
    return {
      key: `item-${item.id}`,
      run: () => openItem(item),
      content: (
        <>
          <span className="relative block aspect-video w-16 shrink-0 overflow-hidden rounded bg-muted">
            {thumbnail ? (
              <BlurredThumbnail
                src={thumbnail}
                className="absolute inset-0 h-full w-full object-cover"
                blurred={item.blurred}
                revealed={revealed}
                interactive={false}
                onToggleReveal={() => {}}
              />
            ) : (
              <MediaTypePlaceholder mediaType={item.mediaType} />
            )}
          </span>
          <span className="min-w-0 flex-1 truncate">{item.blurred && !revealed ? hashText(item.title) : item.title}</span>
          {/* Images have none (or 0). */}
          {item.duration ? <Meta>{formatDuration(item.duration)}</Meta> : null}
        </>
      ),
    }
  }

  const nameOption = (key: string, icon: LucideIcon, name: string, count: number, run: () => void): Option => ({
    key,
    run,
    content: (
      <>
        <RowIcon icon={icon} />
        <span className="min-w-0 flex-1 truncate">{name}</span>
        <Meta>
          {count} item{count === 1 ? "" : "s"}
        </Meta>
      </>
    ),
  })

  const pageGroup = (label: string): Group => ({
    label,
    options: results.pages.map((page) => ({
      key: `page-${page.to}`,
      run: () => go(page.to, page.state),
      content: (
        <>
          <RowIcon icon={page.icon} />
          <span className="min-w-0 flex-1 truncate">{page.label}</span>
        </>
      ),
    })),
  })

  const retry = (key: string, run: () => void): Option => ({
    key,
    run,
    content: (
      <>
        <RowIcon icon={RotateCcw} />
        Try again
      </>
    ),
  })

  const groups: Group[] = []
  if (!typed) {
    groups.push({
      label: "Recently played",
      options: results.recentError ? [retry("retry-recent", results.retryRecent)] : results.recent.map(itemOption),
      note: results.recentError ? "Couldn't load recently played." : results.recentPending ? "Loading…" : undefined,
    })
    groups.push(pageGroup("Go to"))
  } else {
    // Collections are masked like Browse's show tiles; fails closed while the settings load.
    const collectionName = (name: string, isPrivate: boolean) =>
      isPrivate && !revealAll && settings?.privacyEnabled !== false ? hashText(name) : name
    // The Folders view has no artist filter, so there an artist opens on its Browse page.
    const artistPage = inBrowse || libraryViewOf(settings?.libraryView) === "folders"

    groups.push(pageGroup("Pages"))
    groups.push({
      label: "Library",
      options: results.itemsError ? [retry("retry-library", results.retryItems)] : results.items.map(itemOption),
      note: results.itemsError ? "Couldn't search the library." : results.itemsPending ? "Searching…" : undefined,
    })
    groups.push({
      label: "Collections",
      options: results.collections.map((c) =>
        nameOption(`collection-${c.id}`, Folder, collectionName(c.name, c.effectiveIsPrivate), c.totalItemCount, () =>
          inBrowse ? go(`/browse/collection/${c.id}`) : toLibrary({ collection: String(c.id), subcollections: "1" }),
        ),
      ),
    })
    groups.push({
      label: "Artists",
      options: results.artists.map((a) =>
        nameOption(`artist-${a.id}`, Mic2, maskArtist(a.id, a.name, revealAll), a.usageCount, () =>
          artistPage ? go(`/browse/artist/${a.id}`) : toLibrary({ artist: String(a.id) }),
        ),
      ),
    })
    groups.push({
      label: "Tags",
      options: results.tags.map((t) =>
        nameOption(`tag-${t.id}`, Tag, maskTag(t.name, revealAll), t.usageCount, () => toLibrary({ tags: t.name })),
      ),
    })
    if (results.namesError) {
      groups.push({
        label: "Other results",
        bare: true,
        options: [retry("retry-names", results.retryNames)],
        note: "Some collections, artists or tags couldn't be loaded.",
      })
    }
    if (results.items.length > 0 || results.itemsPending || results.itemsError) {
      groups.push({
        label: "All results",
        bare: true,
        options: [
          {
            key: "all",
            // On Browse it filters Browse, which has no header field of its own here.
            run: () => (inBrowse ? go(`/browse?${new URLSearchParams({ q: typed })}`) : toLibrary({ q: typed })),
            content: (
              <>
                <RowIcon icon={Search} />
                <span className="min-w-0 flex-1 truncate">
                  See all results for “{typed}” in {inBrowse ? "Browse" : "Library"}
                </span>
              </>
            ),
          },
        ],
      })
    }
  }

  const shown = groups.filter((group) => group.options.length > 0 || group.note)
  const options = shown.flatMap((group) => group.options)
  const noResults = typed !== "" && shown.length === 0 && !results.namesPending

  // The highlight follows a row, not a position, so results arriving above don't move it. Typing
  // starts again at the first row.
  const [chosen, setChosen] = useState<{ text: string; key: string } | null>(null)
  const active = (chosen?.text === typed && options.find((o) => o.key === chosen.key)) || options[0]
  const activeId = active && optionId(active.key)

  useEffect(() => {
    onActiveChange(activeId)
    if (activeId) document.getElementById(activeId)?.scrollIntoView?.({ block: "nearest" })
  }, [activeId, onActiveChange])

  useImperativeHandle(ref, () => ({
    move: (delta) => {
      const next = options[(options.indexOf(active!) + delta + options.length) % options.length]
      if (next) setChosen({ text: typed, key: next.key })
    },
    activate: () => active?.run(),
  }))

  return createPortal(
    <>
      <div
        data-slot="title-search-backdrop"
        className="fixed inset-x-0 top-(--titlebar-height) bottom-0 z-[190] bg-black/50"
        // Keeps focus in the box until it is given back.
        onMouseDown={(e) => {
          e.preventDefault()
          onClose(true)
        }}
      />
      <div
        data-slot="title-search-panel"
        // Rows must not take focus from the box.
        onMouseDown={(e) => e.preventDefault()}
        className="fixed top-[calc(var(--titlebar-height)+6px)] left-1/2 z-[195] max-h-[calc(100dvh-var(--titlebar-height)-18px)] w-[min(500px,calc(100vw-16px))] -translate-x-1/2 overflow-y-auto rounded-lg border bg-popover p-1 text-sm text-popover-foreground shadow-lg scrollbar-thin"
      >
        <div id={listboxId} role="listbox" aria-label="Search results">
          {shown.map((group) => (
            <div key={group.label} role="group" aria-label={group.label} className={cn(group.bare && "mt-1 border-t pt-1")}>
              {!group.bare && (
                <div aria-hidden className="px-2 pt-2 pb-1 text-xs font-medium text-muted-foreground">
                  {group.label}
                </div>
              )}
              {group.note && <p className="px-2 py-1.5 text-muted-foreground">{group.note}</p>}
              {group.options.map((option) => (
                <div
                  key={option.key}
                  id={optionId(option.key)}
                  role="option"
                  aria-selected={option.key === active?.key}
                  tabIndex={-1}
                  className="group flex min-h-9 cursor-pointer items-center gap-3 rounded-md px-2 py-1 aria-selected:bg-accent aria-selected:text-accent-foreground pointer-coarse:min-h-11"
                  onMouseMove={() => setChosen({ text: typed, key: option.key })}
                  onClick={option.run}
                >
                  {option.content}
                </div>
              ))}
            </div>
          ))}
        </div>
        {noResults && <p className="px-2 py-3 text-center text-muted-foreground">No results for “{typed}”</p>}
        <p role="status" className="sr-only">
          {noResults ? `No results for ${typed}` : results.itemsPending ? "Searching" : ""}
        </p>
      </div>
    </>,
    document.body,
  )
}

function RowIcon({ icon: Icon }: { icon: LucideIcon }) {
  return <Icon aria-hidden className="size-4 shrink-0 text-muted-foreground group-aria-selected:text-accent-foreground" />
}

function Meta({ children }: { children: ReactNode }) {
  return (
    <span className="shrink-0 text-xs text-muted-foreground tabular-nums group-aria-selected:text-accent-foreground">{children}</span>
  )
}

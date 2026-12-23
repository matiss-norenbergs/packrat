import { useLibraryUrlFilters } from "@/hooks/useLibraryUrlFilters"
import { useLibraryQuery } from "@/hooks/useLibrary"
import { useLibraryPage } from "@/hooks/useLibraryPage"
import type { ScrollMemory } from "@/lib/scrollMemory"
import { useSettings } from "@/hooks/useSettings"
import { useLibrarySort } from "@/hooks/useLibrarySort"
import { ResponsiveGrid } from "@/components/responsive-grid"
import { Skeleton } from "@/components/ui/skeleton"
import { SHOWCASE_PAGE_SIZE } from "@/lib/libraryView"
import type { LibraryItem } from "@/types/api"
import { LibraryCardGrid } from "./LibraryCard"
import { LibraryCardsProvider } from "./LibraryCardsProvider"
import { LibraryPagination } from "./LibraryPagination"
import { LibraryScrollView } from "./LibraryScrollView"
import { LibraryShowcaseCard } from "./LibraryShowcaseCard"

const getKey = (item: LibraryItem) => item.id
const renderItem = (item: LibraryItem) => <LibraryShowcaseCard item={item} />
const renderSkeleton = () => <Skeleton className="mx-auto h-[304px] w-full max-w-[1100px]" />
const NO_ITEMS: readonly LibraryItem[] = []

/**
 * The Library's Showcase view: one large card per row (the item's thumbnail and its gallery mosaic), centred and capped at
 * 1100 px. Unlike the grid it always pages, SHOWCASE_PAGE_SIZE per page whatever the pagination setting says: the cards
 * carry gallery previews (`include=galleryPreview`), which the server only builds for a page. Only the cards near the
 * window are in the DOM (the windowed ResponsiveGrid with a threshold of 0, so even one page of 50 is windowed).
 */
export function LibraryShowcaseView({ scrollMemory }: { scrollMemory?: ScrollMemory }) {
  const { isLoading: settingsLoading } = useSettings()
  const filters = useLibraryUrlFilters()

  const { sort, ready: sortReady } = useLibrarySort()
  const { key: sortKey, dir: sortDir } = sort
  const { hasFilters } = filters

  // Back to page 1 whenever a filter/search/sort changes underneath the current page.
  const [page, setPage] = useLibraryPage(JSON.stringify([filters.key, sortKey, sortDir]), sortReady)

  const { data, isLoading, isError, error: queryError } = useLibraryQuery(
    {
      ...filters.queryParams,
      sortKey,
      sortDir,
      page,
      pageSize: SHOWCASE_PAGE_SIZE,
      include: "galleryPreview",
    },
    sortReady,
  )

  const resetKey = JSON.stringify([page, filters.key, sortKey, sortDir])

  const loading = isLoading || settingsLoading || !sortReady
  const error = !loading && isError ? <p className="text-sm text-destructive">Failed to load library: {(queryError as Error).message}</p> : undefined
  const empty =
    !loading && !isError && (!data || data.total === 0) ? (
      <p className="text-sm text-muted-foreground">
        {hasFilters ? "No library items match these filters." : "Nothing here yet. Completed downloads will show up in your library."}
      </p>
    ) : undefined

  const pending = isLoading || !sortReady
  const showFooter = !settingsLoading && !isError && (pending || (data != null && data.total > 0))
  return (
    <LibraryCardsProvider items={data?.items}>
      <LibraryScrollView
        footer={
          showFooter && (
            <LibraryPagination page={page} pageSize={SHOWCASE_PAGE_SIZE} total={pending ? 0 : (data?.total ?? 0)} onPageChange={setPage} loading={pending} />
          )
        }
      >
        <ResponsiveGrid
          items={data?.items ?? NO_ITEMS}
          getKey={getKey}
          renderItem={renderItem}
          columns="showcase"
          virtualize
          virtualizeThreshold={0}
          resetKey={resetKey}
          loading={loading}
          skeletonCount={2}
          renderSkeleton={renderSkeleton}
          error={error}
          empty={empty}
          gridClassName="group/lib-grid mx-auto max-w-[1100px]"
          gridComponent={LibraryCardGrid}
          scrollTestId="library-scroll"
          scrollMemory={scrollMemory}
        />
      </LibraryScrollView>
    </LibraryCardsProvider>
  )
}

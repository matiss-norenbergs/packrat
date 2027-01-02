import { CardSizeFloatingAction } from "@/components/library/CardSizeFloatingAction"
import { LibraryFolderView } from "@/components/library/LibraryFolderView"
import { LibraryGrid } from "@/components/library/LibraryGrid"
import { LibraryListView } from "@/components/library/LibraryListView"
import { LibraryShowcaseView } from "@/components/library/LibraryShowcaseView"
import { libraryViewOf } from "@/lib/libraryView"
import { LibraryToolbar } from "@/components/library/LibraryToolbar"
import { RevealAllFloatingAction } from "@/components/library/RevealAllFloatingAction"
import { SelectionProvider } from "@/components/library/SelectionContext"
import { useLibraryScrollMemory } from "@/hooks/useLibraryReturn"
import { useSettings } from "@/hooks/useSettings"
import { PageHeader } from "@/components/ui/page-header"

export function LibraryPage() {
  const { data: settings } = useSettings()
  const view = libraryViewOf(settings?.libraryView)
  const scrollMemory = useLibraryScrollMemory(view)

  if (view === "list") {
    // The list owns its height like the table pages: a flex column that fills <main>, so only the table's scroll box scrolls.
    // Its toolbar is DataTable's own (LibraryListView feeds its slots), so there is no sticky wrapper.
    return (
      <SelectionProvider>
        <RevealAllFloatingAction />
        <div className="flex h-full min-h-0 flex-col gap-6">
          <PageHeader title="Library" />
          <LibraryListView scrollMemory={scrollMemory} />
        </div>
      </SelectionProvider>
    )
  }

  // Grid and Folders: the same shell as the list. The toolbar row is fixed under the title (its border is a divider), the
  // views own the rest: the cards scroll in their region, the breadcrumb and the pagination footer stay in view.
  return (
    <SelectionProvider>
      <RevealAllFloatingAction />
      {/* Not in Showcase (one card per row), and not before the settings say which view this is. */}
      {settings && view !== "showcase" && <CardSizeFloatingAction />}
      <div className="flex h-full min-h-0 flex-col gap-6">
        <PageHeader title="Library" />
        <div className="shrink-0 border-b pb-3">
          <LibraryToolbar />
        </div>
        {view === "folders" ? (
          <LibraryFolderView scrollMemory={scrollMemory} />
        ) : view === "showcase" ? (
          <LibraryShowcaseView scrollMemory={scrollMemory} />
        ) : (
          <LibraryGrid scrollMemory={scrollMemory} />
        )}
      </div>
    </SelectionProvider>
  )
}

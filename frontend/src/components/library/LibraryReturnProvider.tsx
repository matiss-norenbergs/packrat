import { useEffect, useState, type ReactNode } from "react"
import { useLocation } from "react-router-dom"
import { createLibraryReturnStore, LibraryReturnContext, type LibraryReturnStore } from "@/hooks/useLibraryReturn"

/** Holds the Library's scroll positions across navigation. In AppLayout, so it ends with the signed-in session. */
export function LibraryReturnProvider({ children }: { children: ReactNode }) {
  const [store] = useState(createLibraryReturnStore)
  return (
    <LibraryReturnContext.Provider value={store}>
      {children}
      <TrackLocation store={store} />
    </LibraryReturnContext.Provider>
  )
}

// A leaf, so nothing above re-renders on navigation. Its effect runs after the new page has rendered and the old one has
// been cleaned up, so both still read the previous location.
function TrackLocation({ store }: { store: LibraryReturnStore }) {
  const { pathname, key } = useLocation()
  useEffect(() => {
    store.show({ pathname, key })
  }, [store, pathname, key])
  return null
}

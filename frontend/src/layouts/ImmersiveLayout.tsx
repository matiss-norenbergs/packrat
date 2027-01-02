import { Navigate, Outlet } from "react-router-dom"
import { Toaster } from "@/components/ui/sonner"
import { TitleSearch } from "@/components/desktop/search/TitleSearch"
import { TitleServerSwitcher } from "@/components/desktop/TitleServerSwitcher"
import { useAuthStatus } from "@/hooks/useAuth"
import { isBrowseOnlyApp } from "@/lib/appMode"
import { BrowseOnlyRedirect } from "@/components/BrowseOnlyRedirect"
import { useSyncAppearance } from "@/hooks/useAppearance"
import { useDownloadsSocket } from "@/hooks/useDownloadsSocket"

// No Sidebar/MobileNav/BrowseHeader — just the auth guard and full-viewport
// content. Used for pages that need to own the entire screen (currently only
// the compare-list play page) rather than sit inside either management
// chrome (AppLayout) or the Browse chrome (BrowseLayout, which also carries
// MiniPlayerProvider — irrelevant here, since simultaneous multi-item
// playback has no single-item "minimize" concept).
export function ImmersiveLayout() {
  const { data: status, isLoading } = useAuthStatus()

  // The Android app shows only the Browse pages: every management route (including "/", the
  // Dashboard) goes to Browse home, which then does its own sign-in check.
  if (isBrowseOnlyApp()) return <BrowseOnlyRedirect />

  if (isLoading || !status) return null
  if (status.setupRequired || !status.authenticated) {
    return <Navigate to="/login" replace />
  }

  return <AuthedImmersiveLayout />
}

function AuthedImmersiveLayout() {
  useDownloadsSocket()
  useSyncAppearance() // authenticated-only, like the socket: applies the account's theme/accent on this page too

  return (
    <div className="min-h-app w-full bg-background text-foreground">
      <Outlet />
      <Toaster />
      <TitleSearch />
      <TitleServerSwitcher />
    </div>
  )
}

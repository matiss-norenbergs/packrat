import {
  Archive,
  Download,
  FolderKanban,
  GitCompare,
  History,
  ImageUp,
  Import,
  LayoutDashboard,
  Library,
  Mic2,
  MonitorPlay,
  Rss,
  ScanSearch,
  ScrollText,
  Settings,
  Tags,
  type LucideIcon,
} from "lucide-react"
import type { FeatureKey } from "@/hooks/useFeature"
import type { Settings as AppSettings } from "@/types/api"

// The management pages, in sidebar order. Shared by the sidebar and the desktop title bar's search,
// so both offer the same ones.

export interface NavPage {
  to: string
  label: string
  icon: LucideIcon
  end?: boolean
  /** Router state the link navigates with. */
  state?: unknown
  /** Shown unless this Settings → Features switch is off. */
  requiresFeature?: FeatureKey
  /** Shown only once this setting is known to be on. */
  requiresSetting?: "thumbnailEnhancementEnabled"
}

export const NAV_PAGES: NavPage[] = [
  { to: "/", label: "Dashboard", icon: LayoutDashboard, end: true },
  { to: "/downloads", label: "Downloads", icon: Download },
  { to: "/subscriptions", label: "Subscriptions", icon: Rss, requiresFeature: "featureSubscriptionsEnabled" },
  { to: "/import", label: "File Import", icon: Import, requiresFeature: "featureFileImportEnabled" },
  { to: "/library", label: "Library", icon: Library, state: { startAtTop: true } },
  { to: "/collections", label: "Collections", icon: FolderKanban },
  { to: "/artists", label: "Artists", icon: Mic2 },
  { to: "/tags", label: "Tags", icon: Tags },
  { to: "/compare-list", label: "Compare list", icon: GitCompare, requiresFeature: "featureCompareListEnabled" },
  { to: "/thumbnail-enhancement", label: "AI Enhancement", icon: ImageUp, requiresSetting: "thumbnailEnhancementEnabled" },
  { to: "/frame-matching", label: "Frame Matching", icon: ScanSearch, requiresFeature: "featureFrameMatchingEnabled" },
  { to: "/history", label: "History", icon: History },
  { to: "/logs", label: "Logs", icon: ScrollText },
  { to: "/backup", label: "Backup", icon: Archive },
  { to: "/settings", label: "Settings", icon: Settings },
]

/** The sidebar's button above the list. */
export const BROWSE_PAGE: NavPage = { to: "/browse", label: "Browse Library", icon: MonitorPlay }

// A requiresSetting page stays hidden while settings load, so a feature nobody enabled never shows up;
// requiresFeature is the opposite default: shown unless explicitly off.
export function visibleNavPages(settings: AppSettings | undefined): NavPage[] {
  return NAV_PAGES.filter(
    (page) =>
      (!page.requiresSetting || settings?.[page.requiresSetting]) &&
      (!page.requiresFeature || settings?.[page.requiresFeature] !== false),
  )
}

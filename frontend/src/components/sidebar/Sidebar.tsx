import {
  LayoutDashboard,
  Download,
  Library,
  FolderKanban,
  GitCompare,
  Import,
  History,
  Settings,
  ScrollText,
  Tags,
  Mic2,
  Archive,
  LogOut,
  MonitorPlay,
  Rss,
  ImageUp,
  ScanSearch,
} from "lucide-react"
import { useEffect } from "react"
import { Link, useNavigate } from "react-router-dom"
import { SidebarServerSwitcher } from "@/components/ServerSwitcher"
import { PackratLogo } from "@/components/PackratLogo"
import { Button } from "@/components/ui/button"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { useDesktopAppVersion } from "@/hooks/useDesktopAppVersion"
import { useLogout } from "@/hooks/useAuth"
import { useSidebarCollapsed } from "@/hooks/useSidebarCollapsed"
import { useAppVersion, useProxyStatus, useSettings, useYtDlpVersion } from "@/hooks/useSettings"
import { useThumbnailEnhancementStatus } from "@/hooks/useThumbnailEnhancement"
import { enhancementStatusColor } from "@/lib/enhancementStatus"
import { isDesktop } from "@/lib/server"
import { registerSidebar } from "@/lib/sidebarState"
import { showsTitleBar } from "@/lib/titleBar"
import { cn } from "@/lib/utils"
import type { ProxyStatus } from "@/types/api"
import { HostActionsMenu } from "./HostActionsMenu"
import { NavItem, type NavItemProps } from "./NavItem"
import { RailTooltip } from "./RailTooltip"
import { RAIL_ITEM } from "./railClasses"

// Matches the backend's version.Repo (backend/internal/version/latest.go) —
// only used here to build the "view release" link, not to query GitHub.
const GITHUB_REPO = "matiss-norenbergs/packrat"

const navItems = [
  { to: "/", label: "Dashboard", icon: LayoutDashboard, end: true },
  { to: "/downloads", label: "Downloads", icon: Download, Item: DownloadsNavItem },
  { to: "/subscriptions", label: "Subscriptions", icon: Rss, requiresFeature: "featureSubscriptionsEnabled" as const },
  { to: "/import", label: "File Import", icon: Import, requiresFeature: "featureFileImportEnabled" as const },
  { to: "/library", label: "Library", icon: Library, state: { startAtTop: true } },
  { to: "/collections", label: "Collections", icon: FolderKanban },
  { to: "/artists", label: "Artists", icon: Mic2 },
  { to: "/tags", label: "Tags", icon: Tags },
  { to: "/compare-list", label: "Compare list", icon: GitCompare, requiresFeature: "featureCompareListEnabled" as const },
  {
    to: "/thumbnail-enhancement",
    label: "AI Enhancement",
    icon: ImageUp,
    requiresSetting: "thumbnailEnhancementEnabled" as const,
    Item: AiEnhancementNavItem,
  },
  { to: "/frame-matching", label: "Frame Matching", icon: ScanSearch, requiresFeature: "featureFrameMatchingEnabled" as const },
  { to: "/history", label: "History", icon: History },
  { to: "/logs", label: "Logs", icon: ScrollText },
  { to: "/backup", label: "Backup", icon: Archive },
  { to: "/settings", label: "Settings", icon: Settings },
]

export function SidebarContent({ collapsed = false }: { collapsed?: boolean }) {
  const logout = useLogout()
  const navigate = useNavigate()
  const { data: settings } = useSettings()

  // A nav item tagged requiresSetting only shows once that setting is known
  // to be on — hidden both while settings are still loading and once
  // they're confirmed off, so a feature nobody's enabled doesn't clutter
  // the nav with a page that'll just tell them to go enable it.
  // requiresFeature is the opposite default: those pages show unless their
  // Settings → Features toggle is explicitly off.
  const visibleNavItems = navItems.filter(
    (item) =>
      (!item.requiresSetting || settings?.[item.requiresSetting]) &&
      (!item.requiresFeature || settings?.[item.requiresFeature] !== false),
  )

  const browseLink = (
    <Link
      to="/browse"
      aria-label={collapsed ? "Browse Library" : undefined}
      className={cn(
        "bg-primary text-primary-foreground transition-colors hover:bg-primary-hover",
        collapsed ? RAIL_ITEM : "flex items-center gap-2 rounded-md px-3 py-2 text-sm font-medium",
      )}
    >
      <MonitorPlay className="h-4 w-4" />
      {!collapsed && "Browse Library"}
    </Link>
  )

  return (
    <>
      {!collapsed && (
        <div className="flex shrink-0 items-center gap-2 px-4 py-4">
          <PackratLogo className="h-5 w-5 shrink-0" />
          <span className="text-base font-semibold text-sidebar-foreground">Packrat</span>
        </div>
      )}
      <div
        className={cn(
          "-mb-1 min-h-0 flex-1 overflow-y-auto pb-1 scrollbar-thin",
          collapsed ? "pt-2" : "-mt-1 pt-1",
        )}
      >
        <div className={cn("pb-2", !collapsed && "px-2")}>
          <RailTooltip collapsed={collapsed} label="Browse Library">
            {browseLink}
          </RailTooltip>
        </div>
        <nav className={cn("flex flex-col gap-1", !collapsed && "px-2")}>
          {visibleNavItems.map(({ Item = NavItem, ...item }) => (
            <Item key={item.to} {...item} collapsed={collapsed} />
          ))}
        </nav>
      </div>
      <div className="shrink-0">
        <HostActionsMenu collapsed={collapsed} />
        <SidebarServerSwitcher collapsed={collapsed} onManage={() => navigate("/settings?tab=desktop")} />
        {!collapsed && (
          <>
            {isDesktop() ? <DesktopVersionLine /> : <AppVersionLine />}
            <VersionLine />
          </>
        )}
        <div className={cn("py-2", !collapsed && "px-2")}>
          <RailTooltip collapsed={collapsed} label="Log out">
            <Button
              variant="ghost"
              aria-label={collapsed ? "Log out" : undefined}
              className={cn("text-sidebar-foreground", collapsed ? cn(RAIL_ITEM, "flex") : "w-full justify-start gap-2")}
              disabled={logout.isPending}
              onClick={() => logout.mutate()}
            >
              <LogOut className="h-4 w-4" />
              {!collapsed && "Log out"}
            </Button>
          </RailTooltip>
        </div>
      </div>
    </>
  )
}

const STATUS_DOT_CLASSNAME: Record<ReturnType<typeof enhancementStatusColor>, string> = {
  green: "bg-success",
  red: "bg-destructive",
  grey: "bg-muted-foreground/40",
}

const STATUS_DOT_LABEL: Record<ReturnType<typeof enhancementStatusColor>, string> = {
  green: "Stable Diffusion instance is active and reachable",
  red: "Stable Diffusion instance is configured but not reachable",
  grey: "Stable Diffusion instance is not configured",
}

// Mirrors the AI Enhancement page's own status badge (see
// lib/enhancementStatus) — this nav item is only ever rendered once the
// thumbnailEnhancementEnabled setting is on, so the status query always
// runs while it's visible, giving the sidebar a live indicator without
// requiring the page itself to be open.
function AiEnhancementNavItem(props: NavItemProps) {
  const { data: status, isLoading } = useThumbnailEnhancementStatus(true)
  const color = enhancementStatusColor(status, isLoading)

  return <NavItem {...props} status={{ dotClassName: STATUS_DOT_CLASSNAME[color], label: STATUS_DOT_LABEL[color] }} />
}

const PROXY_STATUS_DOT_LABEL: Record<ReturnType<typeof enhancementStatusColor>, string> = {
  green: "Proxy is configured and reachable",
  red: "Proxy is configured but not reachable",
  grey: "No proxy is configured",
}

// Same grey/green/red states as enhancementStatusColor (unconfigured /
// reachable / unreachable), just sourced from the ytdlp_proxy setting
// instead of the Stable Diffusion URL — kept separate since ProxyStatus has
// no `error` field to shoehorn into that helper's signature.
function proxyStatusColor(status: ProxyStatus | undefined, isLoading: boolean) {
  if (isLoading || !status || !status.configured) return "grey"
  return status.reachable ? "green" : "red"
}

// Polled continuously (see useProxyStatus) so this reflects live
// reachability without requiring Settings to be open.
function DownloadsNavItem(props: NavItemProps) {
  const { data: status, isLoading } = useProxyStatus()
  const color = proxyStatusColor(status, isLoading)

  return <NavItem {...props} status={{ dotClassName: STATUS_DOT_CLASSNAME[color], label: PROXY_STATUS_DOT_LABEL[color] }} />
}

// Desktop app: the switcher above already shows the server's version, so this
// row is the app's own. Plain row (no update dot/link) to line up with yt-dlp.
function DesktopVersionLine() {
  const version = useDesktopAppVersion()
  if (!version) return null

  return (
    <Link
      to="/settings?tab=desktop"
      className="flex items-center justify-between px-4 py-1 text-xs text-muted-foreground hover:text-sidebar-foreground"
    >
      <span>Desktop</span>
      <span>v{version}</span>
    </Link>
  )
}

function AppVersionLine() {
  const { data } = useAppVersion()
  if (!data) return null

  const content = (
    <>
      <span>Packrat</span>
      <span className="flex items-center gap-1.5">
        v{data.version}
        {data.updateAvailable && (
          <Tooltip>
            <TooltipTrigger asChild>
              <span className="h-1.5 w-1.5 rounded-full bg-warning" />
            </TooltipTrigger>
            <TooltipContent>Update available: v{data.latestVersion}</TooltipContent>
          </Tooltip>
        )}
      </span>
    </>
  )

  if (!data.updateAvailable) {
    return <div className="flex items-center justify-between px-4 py-1 text-xs text-muted-foreground">{content}</div>
  }

  return (
    <a
      href={`https://github.com/${GITHUB_REPO}/releases/latest`}
      target="_blank"
      rel="noreferrer"
      className="flex items-center justify-between px-4 py-1 text-xs text-muted-foreground hover:text-sidebar-foreground"
    >
      {content}
    </a>
  )
}

function VersionLine() {
  const { data } = useYtDlpVersion()
  if (!data) return null

  return (
    <Link
      to="/settings?tab=ytdlp"
      className="flex items-center justify-between px-4 py-1 text-xs text-muted-foreground hover:text-sidebar-foreground"
    >
      <span>yt-dlp</span>
      <span className="flex items-center gap-1.5">
        v{data.currentVersion}
        {data.updateAvailable && (
          <Tooltip>
            <TooltipTrigger asChild>
              <span className="h-1.5 w-1.5 rounded-full bg-warning" />
            </TooltipTrigger>
            <TooltipContent>Update available</TooltipContent>
          </Tooltip>
        )}
      </span>
    </Link>
  )
}

export function Sidebar() {
  const collapsed = useSidebarCollapsed()
  // The title bar's toggle only works while a sidebar is there to act on.
  useEffect(() => (showsTitleBar() ? registerSidebar() : undefined), [])

  return (
    <aside
      data-slot="sidebar"
      className={cn(
        "hidden h-app flex-col border-r border-sidebar-border bg-sidebar md:flex",
        // 52px collapsed. While the width moves, the expanded content keeps its width and is clipped.
        collapsed ? "w-13 shrink-0" : "w-56",
        showsTitleBar() && "overflow-hidden transition-[width] duration-150 motion-reduce:transition-none",
        showsTitleBar() && !collapsed && "*:min-w-[calc(14rem-1px)]",
      )}
    >
      <SidebarContent collapsed={collapsed} />
    </aside>
  )
}

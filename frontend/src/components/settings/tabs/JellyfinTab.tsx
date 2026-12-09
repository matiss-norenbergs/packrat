import { Plug, RefreshCw } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { FieldLabel } from "@/components/ui/info-popover"
import { Input } from "@/components/ui/input"
import { SettingsCard } from "@/components/settings/SettingsCard"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { useRescanJellyfinLibrary, useUpdateSettings } from "@/hooks/useSettings"
import type { Settings, UpdateSettingsRequest } from "@/types/api"
import { SaveRow } from "@/components/settings/SaveRow"
import { SettingsTabLoader } from "@/components/settings/SettingsTabLoader"
import { useSettingsDraft } from "@/hooks/useSettingsDraft"

function toForm(s: Settings) {
  return {
    enabled: s.jellyfinEnabled,
    url: s.jellyfinUrl,
    apiKey: s.jellyfinApiKey,
    refreshMode: s.jellyfinRefreshMode || "none",
  }
}

export function JellyfinTab() {
  return (
    <SettingsTabLoader skeletonClassName="h-40 w-full max-w-lg">
      {(settings) => <JellyfinTabBody settings={settings} />}
    </SettingsTabLoader>
  )
}

function JellyfinTabBody({ settings }: { settings: Settings }) {
  const updateSettings = useUpdateSettings()
  const rescan = useRescanJellyfinLibrary()
  const { field, afterSave } = useSettingsDraft(settings, toForm)
  const [enabled, setEnabled] = field("enabled")
  const [url, setUrl] = field("url")
  const [apiKey, setApiKey] = field("apiKey")
  const [refreshMode, setRefreshMode] = field("refreshMode")

  const payload: UpdateSettingsRequest = {}
  if (enabled !== settings.jellyfinEnabled) payload.jellyfinEnabled = enabled
  if (url !== settings.jellyfinUrl) payload.jellyfinUrl = url
  if (apiKey !== settings.jellyfinApiKey) payload.jellyfinApiKey = apiKey
  if (refreshMode !== settings.jellyfinRefreshMode) payload.jellyfinRefreshMode = refreshMode
  const dirty = Object.keys(payload).length > 0
  // The rescan request takes no arguments and reads the SAVED connection, so the button only works when the
  // connection on screen is the saved one (and the saved one is complete).
  const connectionUnsaved =
    enabled !== settings.jellyfinEnabled || url !== settings.jellyfinUrl || apiKey !== settings.jellyfinApiKey
  const savedConnectionComplete = settings.jellyfinEnabled && !!settings.jellyfinUrl && !!settings.jellyfinApiKey

  return (
    <div className="flex min-h-full flex-col">
      <div className="max-w-3xl space-y-6 pb-6">
        <SettingsCard icon={Plug} title="Connection">
          <div className="max-w-lg space-y-4">
            <div className="flex items-center gap-1.5">
              <Checkbox id="jellyfin-enabled" checked={enabled} onCheckedChange={(v) => setEnabled(v === true)} />
              <Label htmlFor="jellyfin-enabled" className="font-normal">
                Enable Jellyfin
              </Label>
            </div>

            <div className="space-y-2">
              <Label htmlFor="jellyfin-url">URL</Label>
              <Input
                id="jellyfin-url"
                placeholder="http://jellyfin:8096"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                disabled={!enabled}
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="jellyfin-api-key">API Key</Label>
              <Input
                id="jellyfin-api-key"
                type="password"
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                disabled={!enabled}
              />
            </div>
          </div>
        </SettingsCard>

        <SettingsCard icon={RefreshCw} title="Library refresh">
          <div className="max-w-lg space-y-4">
            <div className="space-y-2">
              <FieldLabel
                htmlFor="jellyfin-refresh-mode"
                info={
                  <>
                    "Specific library" refreshes only the library linked to the download's collection
                    (Collections → Edit); other downloads trigger nothing. Bursts are coalesced into
                    one rescan.
                  </>
                }
              >
                Refresh after download
              </FieldLabel>
              <Select value={refreshMode} onValueChange={setRefreshMode} disabled={!enabled}>
                <SelectTrigger id="jellyfin-refresh-mode" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">Nothing</SelectItem>
                  <SelectItem value="entire">Entire library</SelectItem>
                  <SelectItem value="specific">Specific library</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <Button
                variant="outline"
                onClick={() => rescan.mutate()}
                disabled={connectionUnsaved || !savedConnectionComplete || rescan.isPending}
              >
                {rescan.isPending ? "Rescanning…" : "Rescan Library Now"}
              </Button>
              <span className="text-xs text-muted-foreground">Uses the saved URL and API key — save changes first.</span>
            </div>
          </div>
        </SettingsCard>
      </div>
      <SaveRow
        dirty={dirty}
        isPending={updateSettings.isPending}
        isSuccess={updateSettings.isSuccess}
        onSave={() => updateSettings.mutate(payload, { onSuccess: afterSave })}
      />
    </div>
  )
}

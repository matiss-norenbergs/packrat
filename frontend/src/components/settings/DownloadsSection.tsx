import { Download, FolderOpen } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader } from "@/components/ui/card"
import { InfoPopover } from "@/components/ui/info-popover"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { SettingRow } from "@/components/settings/SettingRow"
import { SettingsCardTitle } from "@/components/settings/SettingsCard"
import { useAskWhereToSave } from "@/hooks/useAskWhereToSave"
import { useDownloadFolder } from "@/hooks/useDownloadFolder"

// Settings → Desktop → Downloads: where files the app downloads (e.g. backups) are saved. Both
// settings live in the shell (desktop.json), which reads them when a download starts.
export function DownloadsSection() {
  const { enabled: ask, setEnabled: setAsk } = useAskWhereToSave()
  const { folder, choose, reset } = useDownloadFolder()

  return (
    <Card>
      <CardHeader>
        <SettingsCardTitle
          icon={Download}
          title="Downloads"
          info="Where files you download from the app (e.g. backups) are saved."
        />
      </CardHeader>
      <CardContent className="divide-y">
        <SettingRow
          label="Ask where to save each download"
          htmlFor="ask-where-to-save"
          info="Shows your system's Save dialog for each download once the file is fetched; cancelling discards it."
        >
          <Switch id="ask-where-to-save" checked={ask === true} disabled={ask === null} onCheckedChange={setAsk} />
        </SettingRow>
        <div className="space-y-1.5 pt-3">
          <div className="flex items-center gap-1">
            <Label>Save to</Label>
            <InfoPopover label="About the download folder">
              Existing files are never overwritten (a number is added). With the Save dialog on, this is only where it
              starts.
            </InfoPopover>
          </div>
          <div className="flex items-center gap-2">
            <span
              className="min-w-0 flex-1 truncate rounded-md border bg-muted/40 px-3 py-1.5 font-mono text-xs"
              title={folder?.path}
            >
              {folder?.path ?? "…"}
            </span>
            <Button size="sm" variant="outline" onClick={choose} disabled={folder === null}>
              <FolderOpen className="h-4 w-4" />
              Change…
            </Button>
            {folder && !folder.isDefault && (
              <Button size="sm" variant="ghost" onClick={reset}>
                Use default
              </Button>
            )}
          </div>
          {folder?.isDefault !== false && <p className="text-xs text-muted-foreground">Your system's Downloads folder.</p>}
        </div>
      </CardContent>
    </Card>
  )
}

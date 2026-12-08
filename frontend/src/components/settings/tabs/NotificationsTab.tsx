import { Bell } from "lucide-react"
import { Checkbox } from "@/components/ui/checkbox"
import { InfoPopover } from "@/components/ui/info-popover"
import { SettingsCard } from "@/components/settings/SettingsCard"
import { Label } from "@/components/ui/label"
import { useDesktopNotifications } from "@/hooks/useDesktopNotifications"

// Its own tab (rather than living under Downloads, where it started) since
// desktop notifications aren't download-specific — the same toggle governs
// any future notification-worthy event, not just a download finishing.
export function NotificationsTab() {
  const { enabled: desktopNotifications, setEnabled: setDesktopNotifications } = useDesktopNotifications()

  return (
    <div className="max-w-3xl space-y-6">
      <SettingsCard
        icon={Bell}
        title="Desktop notifications"
        info="Stored on this device only."
        infoLabel="About where this preference is stored"
      >
        <div className="max-w-lg space-y-4">
          <div className="flex items-center gap-1.5">
            <Checkbox
              id="desktop-notifications"
              checked={desktopNotifications}
              onCheckedChange={(v) => setDesktopNotifications(v === true)}
            />
            <Label htmlFor="desktop-notifications" className="font-normal">
              Desktop notifications
            </Label>
            <InfoPopover label="About Desktop notifications">
              Notifies you, while you're away from this tab, when a download ends, a thumbnail is
              enhanced, a frame match is found, a scheduled check finds new subscription items or a
              scheduled backup fails.
            </InfoPopover>
          </div>
        </div>
      </SettingsCard>
    </div>
  )
}

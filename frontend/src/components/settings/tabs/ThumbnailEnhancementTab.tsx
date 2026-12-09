import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog"
import { Archive, Focus, History as HistoryIcon, Maximize2, Server, Sparkles } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { FieldLabel, InfoPopover } from "@/components/ui/info-popover"
import { Input } from "@/components/ui/input"
import { SettingsCard } from "@/components/settings/SettingsCard"
import { Label } from "@/components/ui/label"
import { PresetOrCustomNumberField } from "@/components/ui/preset-or-custom-number-field"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { useUpdateSettings } from "@/hooks/useSettings"
import { useClearThumbnailEnhancementHistory, useThumbnailUpscalers } from "@/hooks/useThumbnailEnhancement"
import type { Settings, UpdateSettingsRequest } from "@/types/api"
import { SaveRow } from "@/components/settings/SaveRow"
import { RETENTION_OPTIONS } from "@/components/settings/retention"
import { SettingsTabLoader } from "@/components/settings/SettingsTabLoader"
import { useSettingsDraft } from "@/hooks/useSettingsDraft"

// The model fields are plain controls fed by one shared "Load models" lookup (the Stable Diffusion
// connection card's button): until models are loaded the Upscale model is a free-text input (the value
// already saved, or nothing yet); once loaded it becomes a Select of that instance's upscalers plus a
// "Custom…" fallback, so a value from an older/different instance that's no longer offered still shows
// correctly instead of silently resetting. The Sharpen model is always a Select (first option: follow
// the Upscale model) that also lists its own saved value when the loaded list doesn't contain it.
const CUSTOM_UPSCALER = "custom"
// Radix Select can't hold "" as an item value, so "Same as Upscale model" is this sentinel in the control
// and "" in the form/API.
const SAME_AS_UPSCALE = "same-as-upscale"

function UpscaleModelField({
  id,
  value,
  onChange,
  models,
  disabled,
}: {
  id?: string
  value: string
  onChange: (v: string) => void
  models: string[] | undefined
  disabled?: boolean
}) {
  if (!models) {
    return (
      <Input
        id={id}
        placeholder="R-ESRGAN 4x+"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        disabled={disabled}
      />
    )
  }

  const customMode = !models.includes(value)

  return (
    <div className="flex gap-2">
      <Select
        value={customMode ? CUSTOM_UPSCALER : value}
        onValueChange={(v) => onChange(v === CUSTOM_UPSCALER ? "" : v)}
        disabled={disabled}
      >
        <SelectTrigger id={customMode ? undefined : id} className={customMode ? "w-40" : "flex-1"}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {models.map((m) => (
            <SelectItem key={m} value={m}>
              {m}
            </SelectItem>
          ))}
          <SelectItem value={CUSTOM_UPSCALER}>Custom…</SelectItem>
        </SelectContent>
      </Select>
      {customMode && (
        <Input
          id={id}
          placeholder="Model name"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          disabled={disabled}
          className="flex-1"
        />
      )}
    </div>
  )
}

function SharpenModelField({
  id,
  value,
  onChange,
  models,
  disabled,
}: {
  id?: string
  value: string
  onChange: (v: string) => void
  models: string[] | undefined
  disabled?: boolean
}) {
  const options = [...(models ?? [])]
  if (value && !options.includes(value)) options.unshift(value)
  return (
    <Select value={value || SAME_AS_UPSCALE} onValueChange={(v) => onChange(v === SAME_AS_UPSCALE ? "" : v)} disabled={disabled}>
      <SelectTrigger id={id} className="w-full">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={SAME_AS_UPSCALE}>Same as Upscale model</SelectItem>
        {options.map((m) => (
          <SelectItem key={m} value={m}>
            {m}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

function toForm(s: Settings) {
  return {
    enabled: s.thumbnailEnhancementEnabled,
    url: s.thumbnailEnhancementUrl,
    username: s.thumbnailEnhancementUsername,
    password: s.thumbnailEnhancementPassword,
    upscaler: s.thumbnailEnhancementUpscaler,
    sharpenUpscaler: s.thumbnailEnhancementSharpenUpscaler,
    minDim: String(s.thumbnailEnhancementMinDim),
    targetMode: s.thumbnailEnhancementTargetMode,
    factor: s.thumbnailEnhancementFactor,
    targetDim: s.thumbnailEnhancementTargetDim,
    scheduleEnabled: s.thumbnailEnhancementScheduleEnabled,
    retentionDays: String(s.thumbnailEnhancementRetentionDays),
    autoApprove: s.thumbnailEnhancementAutoApprove,
    autoOnDownload: s.thumbnailEnhancementAutoOnDownload,
    maxPerSweep: s.thumbnailEnhancementMaxPerSweep,
  }
}

export function ThumbnailEnhancementTab() {
  return (
    <SettingsTabLoader skeletonClassName="h-40 w-full max-w-lg">
      {(settings) => <ThumbnailEnhancementTabBody settings={settings} />}
    </SettingsTabLoader>
  )
}

function ThumbnailEnhancementTabBody({ settings }: { settings: Settings }) {
  const updateSettings = useUpdateSettings()
  const clearThumbnailEnhancementHistory = useClearThumbnailEnhancementHistory()
  const { field, afterSave } = useSettingsDraft(settings, toForm)
  const [enabled, setEnabled] = field("enabled")
  const [url, setUrl] = field("url")
  const [username, setUsername] = field("username")
  const [password, setPassword] = field("password")
  const [upscaler, setUpscaler] = field("upscaler")
  const [sharpenUpscaler, setSharpenUpscaler] = field("sharpenUpscaler")
  const loadModels = useThumbnailUpscalers()
  const models = loadModels.data
  const [minDim, setMinDim] = field("minDim")
  const [targetMode, setTargetMode] = field("targetMode")
  const [factor, setFactor] = field("factor")
  const [targetDim, setTargetDim] = field("targetDim")
  const [scheduleEnabled, setScheduleEnabled] = field("scheduleEnabled")
  const [retentionDays, setRetentionDays] = field("retentionDays")
  const [autoApprove, setAutoApprove] = field("autoApprove")
  const [autoOnDownload, setAutoOnDownload] = field("autoOnDownload")
  const [maxPerSweep, setMaxPerSweep] = field("maxPerSweep")

  const minDimNum = parseInt(minDim, 10)

  const payload: UpdateSettingsRequest = {}
  if (enabled !== settings.thumbnailEnhancementEnabled) payload.thumbnailEnhancementEnabled = enabled
  if (url !== settings.thumbnailEnhancementUrl) payload.thumbnailEnhancementUrl = url
  if (username !== settings.thumbnailEnhancementUsername) payload.thumbnailEnhancementUsername = username
  if (password !== settings.thumbnailEnhancementPassword) payload.thumbnailEnhancementPassword = password
  if (upscaler !== settings.thumbnailEnhancementUpscaler) payload.thumbnailEnhancementUpscaler = upscaler
  if (sharpenUpscaler !== settings.thumbnailEnhancementSharpenUpscaler) {
    payload.thumbnailEnhancementSharpenUpscaler = sharpenUpscaler
  }
  if (!isNaN(minDimNum) && minDimNum > 0 && minDimNum !== settings.thumbnailEnhancementMinDim) {
    payload.thumbnailEnhancementMinDim = minDimNum
  }
  if (targetMode !== settings.thumbnailEnhancementTargetMode) payload.thumbnailEnhancementTargetMode = targetMode
  if (factor !== settings.thumbnailEnhancementFactor) payload.thumbnailEnhancementFactor = factor
  if (targetDim !== settings.thumbnailEnhancementTargetDim) payload.thumbnailEnhancementTargetDim = targetDim
  if (scheduleEnabled !== settings.thumbnailEnhancementScheduleEnabled) {
    payload.thumbnailEnhancementScheduleEnabled = scheduleEnabled
  }
  const retention = Number(retentionDays)
  if (retention !== settings.thumbnailEnhancementRetentionDays) payload.thumbnailEnhancementRetentionDays = retention
  if (autoApprove !== settings.thumbnailEnhancementAutoApprove) payload.thumbnailEnhancementAutoApprove = autoApprove
  if (autoOnDownload !== settings.thumbnailEnhancementAutoOnDownload) {
    payload.thumbnailEnhancementAutoOnDownload = autoOnDownload
  }
  if (maxPerSweep !== settings.thumbnailEnhancementMaxPerSweep) {
    payload.thumbnailEnhancementMaxPerSweep = maxPerSweep
  }
  const dirty = Object.keys(payload).length > 0

  return (
    <div className="flex min-h-full flex-col">
      <div className="max-w-3xl space-y-6 pb-6">
        <SettingsCard icon={Sparkles} title="AI Enhancement">
          <div className="max-w-lg space-y-4">
            <div className="flex items-center gap-1.5">
              <Checkbox id="thumb-enhance-enabled" checked={enabled} onCheckedChange={(v) => setEnabled(v === true)} />
              <Label htmlFor="thumb-enhance-enabled" className="font-normal">
                Enable AI thumbnail enhancement
              </Label>
              <InfoPopover label="About Enable AI thumbnail enhancement">
                Upscales and sharpens thumbnails with your own Stable Diffusion WebUI
                (AUTOMATIC1111-compatible); nothing leaves your network. It must run with <code>--api</code>; if
                it uses <code>--api-auth</code>, enter the username and password below.
              </InfoPopover>
            </div>
          </div>
        </SettingsCard>

        <SettingsCard icon={Server} title="Stable Diffusion connection">
          <div className="max-w-lg space-y-4">
            <div className="space-y-2">
              <Label htmlFor="thumb-enhance-url">Stable Diffusion WebUI URL</Label>
              <Input
                id="thumb-enhance-url"
                placeholder="http://127.0.0.1:7860"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                disabled={!enabled}
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="thumb-enhance-username">Username</Label>
              <Input
                id="thumb-enhance-username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                disabled={!enabled}
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="thumb-enhance-password">Password</Label>
              <Input
                id="thumb-enhance-password"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                disabled={!enabled}
              />
            </div>

            <Button
              type="button"
              variant="outline"
              onClick={() => loadModels.mutate({ url, username, password })}
              disabled={!enabled || !url || loadModels.isPending}
            >
              {loadModels.isPending ? "Loading…" : models ? "Refresh models" : "Load models"}
            </Button>
          </div>
        </SettingsCard>

        <SettingsCard icon={Maximize2} title="Upscaling">
          <div className="max-w-lg space-y-4">
            <div className="space-y-2">
              <FieldLabel
                htmlFor="thumb-enhance-upscaler"
                info="The WebUI upscaler model Upscale runs with. Load models fills the list from the connection above."
              >
                Upscale model
              </FieldLabel>
              <UpscaleModelField
                id="thumb-enhance-upscaler"
                value={upscaler}
                onChange={setUpscaler}
                models={models}
                disabled={!enabled}
              />
            </div>

            <div className="space-y-2">
              <FieldLabel
                htmlFor="thumb-enhance-target-mode"
                info="Multiply scales by a fixed factor (4x: 480x270 → 1920x1080). Target size brings every thumbnail to the same longest side."
              >
                Scaling
              </FieldLabel>
              <Select value={targetMode} onValueChange={(v) => setTargetMode(v as "factor" | "resolution")} disabled={!enabled}>
                <SelectTrigger id="thumb-enhance-target-mode" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="factor">Multiply by a factor</SelectItem>
                  <SelectItem value="resolution">Scale to a target size</SelectItem>
                </SelectContent>
              </Select>
              {targetMode === "factor" ? (
                <PresetOrCustomNumberField
                  value={factor}
                  onChange={setFactor}
                  presets={[2, 3, 4]}
                  min={1}
                  disabled={!enabled}
                />
              ) : (
                <PresetOrCustomNumberField
                  value={targetDim}
                  onChange={setTargetDim}
                  presets={[1280, 1920, 2560, 3840]}
                  min={1}
                  disabled={!enabled}
                />
              )}
            </div>

            <div className="space-y-2">
              <FieldLabel
                htmlFor="thumb-enhance-min-dim"
                info="The hourly sweep, &quot;Upscale Now&quot; and new downloads only upscale thumbnails whose longest side is below this. Upscaling by hand from the Library ignores it."
              >
                Minimum dimension (px)
              </FieldLabel>
              <PresetOrCustomNumberField
                id="thumb-enhance-min-dim"
                value={minDimNum || 0}
                onChange={(v) => setMinDim(String(v))}
                presets={[480, 720, 1080, 1440, 2160]}
                min={1}
                disabled={!enabled}
              />
            </div>

            <div className="flex items-center gap-1.5">
              <Checkbox
                id="thumb-enhance-schedule-enabled"
                checked={scheduleEnabled}
                onCheckedChange={(v) => setScheduleEnabled(v === true)}
                disabled={!enabled}
              />
              <Label htmlFor="thumb-enhance-schedule-enabled" className="font-normal">
                Run automatically every hour
              </Label>
              <InfoPopover label="About Run automatically every hour">
                When off, nothing runs hourly: use "Upscale Now" on the AI Enhancement page. "Upscale new
                downloads automatically" still works on its own.
              </InfoPopover>
            </div>

            <div className="flex items-center gap-1.5">
              <Checkbox
                id="thumb-enhance-auto-on-download"
                checked={autoOnDownload}
                onCheckedChange={(v) => setAutoOnDownload(v === true)}
                disabled={!enabled}
              />
              <Label htmlFor="thumb-enhance-auto-on-download" className="font-normal">
                Upscale new downloads automatically
              </Label>
              <InfoPopover label="About Upscale new downloads automatically">
                Upscales a freshly-downloaded item's thumbnail right after the download finishes, if
                it's below the minimum dimension — no need to wait for the hourly sweep. Only
                applies to fresh downloads, not redownloads.
              </InfoPopover>
            </div>

            <div className="space-y-2">
              <FieldLabel
                htmlFor="thumb-enhance-max-per-sweep"
                info="Limits how many thumbnails a scheduled sweep or &quot;Upscale Now&quot; processes per run. Upscaling items from the eligible-items dialog isn't limited."
              >
                Max per batch run
              </FieldLabel>
              <PresetOrCustomNumberField
                id="thumb-enhance-max-per-sweep"
                value={maxPerSweep}
                onChange={setMaxPerSweep}
                presets={[5, 10, 20, 50]}
                min={1}
                disabled={!enabled}
              />
            </div>
          </div>
        </SettingsCard>

        <SettingsCard icon={Focus} title="Sharpening">
          <div className="max-w-lg space-y-4">
            <div className="space-y-2">
              <FieldLabel
                htmlFor="thumb-enhance-sharpen-upscaler"
                info="The model Sharpen runs with. &quot;Same as Upscale model&quot; follows whatever the Upscale model is. Load models fills the list."
              >
                Sharpen model
              </FieldLabel>
              <SharpenModelField
                id="thumb-enhance-sharpen-upscaler"
                value={sharpenUpscaler}
                onChange={setSharpenUpscaler}
                models={models}
                disabled={!enabled}
              />
            </div>
          </div>
        </SettingsCard>

        <SettingsCard icon={Archive} title="Originals">
          <div className="max-w-lg space-y-1">
            <div className="flex items-center gap-1.5">
              <Checkbox
                id="thumb-enhance-auto-approve"
                checked={autoApprove}
                onCheckedChange={(v) => setAutoApprove(v === true)}
                disabled={!enabled}
              />
              <Label htmlFor="thumb-enhance-auto-approve" className="font-normal">
                Auto-approve enhanced thumbnails
              </Label>
              <InfoPopover label="About Auto-approve enhanced thumbnails">
                Applies to every enhancement, however it's started (scheduled, manual or on new downloads).
              </InfoPopover>
            </div>
            {/* Indented to line up with the label: the 16 px checkbox plus the row's 6 px gap. */}
            <p className="pl-5.5 text-xs text-muted-foreground">Originals aren't kept, so an enhanced thumbnail can't be compared or reverted.</p>
          </div>
        </SettingsCard>

        <SettingsCard icon={HistoryIcon} title="History">
          <div className="max-w-lg space-y-4">
            <div className="space-y-2">
              <FieldLabel
                htmlFor="thumb-enhance-retention"
                info="Entries older than this are deleted from the AI Enhancement history. Your library thumbnails aren't affected, but an item's last entry takes its stored original with it."
                infoLabel="About AI Enhancement history retention"
              >
                Keep history for
              </FieldLabel>
              <Select value={retentionDays} onValueChange={setRetentionDays}>
                <SelectTrigger id="thumb-enhance-retention" className="w-40">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {RETENTION_OPTIONS.map((opt) => (
                    <SelectItem key={opt.value} value={opt.value}>
                      {opt.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <AlertDialog>
                <AlertDialogTrigger asChild>
                  <Button variant="outline" size="sm" disabled={clearThumbnailEnhancementHistory.isPending}>
                    Clear All History
                  </Button>
                </AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>Delete all AI Enhancement history?</AlertDialogTitle>
                    <AlertDialogDescription>
                      Removes every entry from the AI Enhancement page's history right now, and frees
                      every stored original-thumbnail backup along with it — Compare/Revert won't be
                      available for any item afterward. Doesn't affect current thumbnails.
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel>Cancel</AlertDialogCancel>
                    <AlertDialogAction onClick={() => clearThumbnailEnhancementHistory.mutate()}>
                      Delete all
                    </AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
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

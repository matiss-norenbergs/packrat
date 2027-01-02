import { Palette } from "lucide-react"
import { SettingsCard } from "@/components/settings/SettingsCard"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import type { AccentColor } from "@/hooks/useAccentColor"
import { useAppearance } from "@/hooks/useAppearance"
import { setShowPageTitles, useShowPageTitles } from "@/hooks/usePageTitles"
import { TOUCH_HIT_AREA } from "@/lib/touchTarget"
import type { ThemePreference } from "@/types/api"

const ACCENT_COLOR_OPTIONS: { value: AccentColor; label: string; swatch: string }[] = [
  { value: "default", label: "Default", swatch: "oklch(0.534 0.288 293)" },
  { value: "blue", label: "Blue", swatch: "oklch(0.55 0.2 260)" },
  { value: "red", label: "Red", swatch: "oklch(0.55 0.22 10)" },
  { value: "green", label: "Green", swatch: "oklch(0.55 0.17 145)" },
  { value: "yellow", label: "Yellow", swatch: "oklch(0.58 0.15 82)" },
  // Swatch tracks --foreground (not a fixed color) — this accent has no
  // single hue: it's black in light mode, white in dark mode, so the dot
  // itself flips with the current theme same as the real accent would.
  { value: "mono", label: "Monochrome", swatch: "var(--foreground)" },
]

export function AppearanceTab() {
  const { theme, accent, setTheme, setAccent } = useAppearance()
  const showPageTitles = useShowPageTitles()

  return (
    <div className="max-w-3xl space-y-6">
      <SettingsCard icon={Palette} title="Appearance" info="Theme and primary color are saved to your account. Changes apply instantly.">
        <div className="max-w-lg space-y-6">
            <div className="space-y-2">
              <Label>Theme</Label>
              <Select value={theme} onValueChange={(v) => setTheme(v as ThemePreference)}>
                <SelectTrigger aria-label="Theme" className="w-48">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="light">Light</SelectItem>
                  <SelectItem value="dark">Dark</SelectItem>
                  <SelectItem value="system">System</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label>Primary color</Label>
              <Select value={accent} onValueChange={(v) => setAccent(v as AccentColor)}>
                <SelectTrigger aria-label="Primary color" className="w-48">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {ACCENT_COLOR_OPTIONS.map((opt) => (
                    <SelectItem key={opt.value} value={opt.value}>
                      <span className="flex items-center gap-2">
                        <span
                          className="h-3 w-3 shrink-0 rounded-full"
                          style={{ backgroundColor: opt.swatch }}
                        />
                        {opt.label}
                      </span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="flex items-center justify-between gap-4">
              <div className="space-y-1">
                <Label htmlFor="show-page-titles">Show page titles</Label>
                <p id="show-page-titles-hint" className="text-sm text-muted-foreground">
                  Applies to this device only.
                </p>
              </div>
              <Switch
                id="show-page-titles"
                aria-describedby="show-page-titles-hint"
                className={TOUCH_HIT_AREA}
                checked={showPageTitles}
                onCheckedChange={setShowPageTitles}
              />
            </div>
        </div>
      </SettingsCard>
    </div>
  )
}

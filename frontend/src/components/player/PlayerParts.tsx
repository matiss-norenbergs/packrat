import type { QualityChoice } from "@/hooks/useVideoQuality"
import { tierLabel } from "@/lib/tiers"
import { Gauge, Layers, Pause, Play, Settings, Volume1, Volume2, VolumeX } from "lucide-react"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuPortal,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { AutoplayMenuItem } from "./AutoplayMenuItem"
import { formatSpeed, formatTime } from "./playerMath"
import { PLAYER_ICON_PX, PLAYER_SPEEDS } from "./playerTheme"

// The player's control pieces as plain, presentational components (value in, callback out): the skin
// (PlayerControls, driven by one element's MediaState) and the compare page's global bar (driven by the whole
// group) render these same pieces. They only use the --player-* variables, so they work in either color scope:
// light-on-dark over a video (.player-skin) or themed on the page (.player-themed), see globals.css.

export const PLAYER_BTN =
  "inline-flex size-8 shrink-0 items-center justify-center rounded-lg text-(--player-fg) outline-none transition-colors hover:bg-(--player-hover-bg) focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none"

export function VolumeIcon({ volume, muted }: { volume: number; muted: boolean }) {
  const props = { width: PLAYER_ICON_PX, height: PLAYER_ICON_PX, "aria-hidden": true }
  if (muted || volume === 0) return <VolumeX {...props} />
  return volume < 0.5 ? <Volume1 {...props} /> : <Volume2 {...props} />
}

export function PlayButton({
  paused,
  onClick,
  playLabel = "Play",
  pauseLabel = "Pause",
  disabled = false,
  className,
}: {
  paused: boolean
  onClick: () => void
  playLabel?: string
  pauseLabel?: string
  /** Blocks the click but keeps the button focusable and hoverable (so its tooltip still shows). */
  disabled?: boolean
  className?: string
}) {
  const Icon = paused ? Play : Pause
  return (
    <button
      type="button"
      className={`${PLAYER_BTN} ${disabled ? "opacity-50" : ""}${className ? ` ${className}` : ""}`}
      aria-label={paused ? playLabel : pauseLabel}
      aria-disabled={disabled || undefined}
      onClick={disabled ? undefined : onClick}
    >
      <Icon width={PLAYER_ICON_PX} height={PLAYER_ICON_PX} aria-hidden fill="currentColor" />
    </button>
  )
}

export function VolumeControl({
  volume,
  muted,
  onVolume,
  onToggleMute,
  className = "",
  buttonClassName,
}: {
  volume: number
  muted: boolean
  onVolume: (v: number) => void
  onToggleMute: () => void
  className?: string
  buttonClassName?: string
}) {
  const shown = muted ? 0 : volume
  return (
    <div className={`group/vol flex shrink-0 items-center ${className}`} data-slot="player-volume">
      <button type="button" className={buttonClassName ? `${PLAYER_BTN} ${buttonClassName}` : PLAYER_BTN} aria-label={muted || volume === 0 ? "Unmute" : "Mute"} onClick={onToggleMute}>
        <VolumeIcon volume={volume} muted={muted} />
      </button>
      <div className="flex w-0 items-center overflow-hidden transition-[width] duration-150 group-focus-within/vol:w-(--player-volume-slider) group-hover/vol:w-(--player-volume-slider) motion-reduce:transition-none">
        <input
          type="range"
          min={0}
          max={1}
          step={0.01}
          value={shown}
          aria-label="Volume"
          aria-valuetext={`${Math.round(shown * 100)} percent`}
          className="player-range mx-1 w-[calc(var(--player-volume-slider)-0.5rem)]"
          style={{ ["--fill" as string]: `${shown * 100}%` }}
          onChange={(e) => onVolume(Number(e.target.value))}
        />
      </div>
    </div>
  )
}

export function TimeDisplay({
  currentTime,
  duration,
  className = "",
  text,
}: {
  currentTime: number
  duration: number
  className?: string
  /** Replaces the "current / duration" pair (the compare bar's percent readout). */
  text?: string
}) {
  return (
    <span className={`shrink-0 px-1 text-xs font-medium text-(--player-fg) tabular-nums ${className}`} data-slot="player-time">
      {text ?? `${formatTime(currentTime)} / ${formatTime(duration)}`}
    </span>
  )
}

// The speed choices of a menu, shared by SpeedMenu (the compare page's global bar) and SettingsMenu (the skin's
// cog), so the list and its rendering can't drift apart.
function SpeedItems({ rate, onRate, itemClassName }: { rate: number; onRate: (r: number) => void; itemClassName?: string }) {
  return (
    <DropdownMenuRadioGroup value={String(rate)} onValueChange={(v) => onRate(Number(v))}>
      {PLAYER_SPEEDS.map((s) => (
        <DropdownMenuRadioItem key={s} value={String(s)} className={itemClassName}>
          {formatSpeed(s)}
        </DropdownMenuRadioItem>
      ))}
    </DropdownMenuRadioGroup>
  )
}

export function SpeedMenu({
  rate,
  onRate,
  onOpenChange,
  container,
}: {
  rate: number
  onRate: (r: number) => void
  onOpenChange?: (open: boolean) => void
  /** Portal target: the fullscreen element, so the menu stays visible in fullscreen. */
  container: HTMLElement | null
}) {
  return (
    <DropdownMenu onOpenChange={onOpenChange}>
      <DropdownMenuTrigger asChild>
        <button type="button" aria-label={`Playback speed, ${formatSpeed(rate)}`} className={`${PLAYER_BTN} w-auto min-w-10 px-2 text-xs font-semibold tabular-nums`}>
          {formatSpeed(rate)}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" side="top" container={container} className="w-28 min-w-0">
        <SpeedItems rate={rate} onRate={onRate} />
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

const qualityLabel = (height: number | null) => (height == null ? "Original" : tierLabel(height))

// The settings row's value: with Auto, what it is playing ("Auto" alone while it is still picking).
const qualityValue = ({ auto, value }: QualityChoice) =>
  !auto ? qualityLabel(value ?? null) : value === undefined ? "Auto" : `Auto · ${qualityLabel(value)}`

// A settings menu row is a 44 px tap target on touch.
const MENU_ROW = "pointer-coarse:min-h-11"

/**
 * The skin's settings cog (in the desktop bar where the speed pill was, top-right in touch mode): a menu with a Speed
 * submenu and the Autoplay switch. The current speed shows as a small label beside the cog only when it isn't 1×.
 */
export function SettingsMenu({
  rate,
  onRate,
  onOpenChange,
  container,
  side = "top",
  className = PLAYER_BTN,
  iconPx = PLAYER_ICON_PX,
  quality,
}: {
  rate: number
  onRate: (r: number) => void
  onOpenChange?: (open: boolean) => void
  /** Portal target: the fullscreen element, so the menu stays visible in fullscreen. */
  container: HTMLElement | null
  side?: "top" | "bottom"
  /** The trigger's button classes (touch mode passes its larger target). */
  className?: string
  iconPx?: number
  /** Video with lower resolutions: adds the Quality submenu. */
  quality?: QualityChoice
}) {
  const label = rate !== 1 ? formatSpeed(rate) : null
  return (
    <DropdownMenu onOpenChange={onOpenChange}>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={`Settings, playback speed ${formatSpeed(rate)}`}
          data-slot="player-settings"
          className={`${className} ${label ? "w-auto gap-1 px-2" : ""}`}
        >
          {label && (
            <span className="text-xs font-semibold tabular-nums" data-slot="player-speed-label">
              {label}
            </span>
          )}
          <Settings width={iconPx} height={iconPx} aria-hidden />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" side={side} container={container} className={`${quality?.auto ? "w-56" : "w-44"} min-w-0`}>
        <DropdownMenuSub>
          {/* The chevron gives up its own auto margin, so the value sits next to it. */}
          <DropdownMenuSubTrigger className={`${MENU_ROW} [&>svg:last-child]:ml-0`}>
            <Gauge aria-hidden />
            Speed
            <span className="ml-auto text-muted-foreground tabular-nums" data-slot="player-speed-value">
              {formatSpeed(rate)}
            </span>
          </DropdownMenuSubTrigger>
          <DropdownMenuPortal container={container}>
            <DropdownMenuSubContent className="max-h-(--radix-dropdown-menu-content-available-height) overflow-y-auto">
              <SpeedItems rate={rate} onRate={onRate} itemClassName={MENU_ROW} />
            </DropdownMenuSubContent>
          </DropdownMenuPortal>
        </DropdownMenuSub>
        {quality && (
          <DropdownMenuSub>
            <DropdownMenuSubTrigger className={`${MENU_ROW} [&>svg:last-child]:ml-0`}>
              <Layers aria-hidden />
              Quality
              <span className="ml-auto text-muted-foreground tabular-nums" data-slot="player-quality-value">
                {qualityValue(quality)}
              </span>
            </DropdownMenuSubTrigger>
            <DropdownMenuPortal container={container}>
              <DropdownMenuSubContent className="max-h-(--radix-dropdown-menu-content-available-height) overflow-y-auto">
                <DropdownMenuRadioGroup
                  value={quality.auto ? "Auto" : qualityLabel(quality.value ?? null)}
                  onValueChange={(v) => quality.onChange(v === "Auto" ? "auto" : (quality.heights.find((h) => tierLabel(h) === v) ?? null))}
                >
                  <DropdownMenuRadioItem value="Auto" className={MENU_ROW}>
                    Auto
                  </DropdownMenuRadioItem>
                  {[null, ...quality.heights].map((h) => (
                    <DropdownMenuRadioItem key={qualityLabel(h)} value={qualityLabel(h)} className={MENU_ROW}>
                      {qualityLabel(h)}
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuSubContent>
            </DropdownMenuPortal>
          </DropdownMenuSub>
        )}
        <AutoplayMenuItem className={MENU_ROW} />
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

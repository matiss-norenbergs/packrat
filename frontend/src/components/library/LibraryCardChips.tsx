import { AudioWaveform, FileImage, FileText, Images, Scan, Sparkles } from "lucide-react"
import { InfoChip } from "@/components/ui/info-chip"
import { useSettings } from "@/hooks/useSettings"
import { getResolutionTier, getThumbnailResolutionTier, resolutionLabel } from "@/lib/resolution"
import { enhancedModeLabel } from "@/lib/thumbnailGalleryView"
import { cn } from "@/lib/utils"
import type { LibraryItem } from "@/types/api"

/**
 * The row of info chips of one item: it ends a details-mode Library card and sits in the item page's info card (which
 * passes its own spacing as `className`). An item without a given thing gets no chip for it.
 */
export function LibraryCardChips({ item, className }: { item: LibraryItem; className?: string }) {
  const { data: settings } = useSettings()
  const isImage = item.mediaType === "image"
  const thumbnail = item.thumbnailWidth != null && item.thumbnailHeight != null ? `${item.thumbnailWidth}x${item.thumbnailHeight}` : null
  // An image item's thumbnail is its own file: it stands in for a missing resolution, and never gets a second chip.
  const resolution = item.mediaType === "audio" ? null : item.resolution || (isImage ? thumbnail : null)
  const label = resolutionLabel(resolution)
  const thumbnailLabel = isImage ? null : resolutionLabel(thumbnail)
  const gallery = item.galleryCount
  // Recorded for image items too, but they have no thumbnail chip for it to go with.
  const enhanced = isImage ? null : item.thumbnailEnhancedMode
  return (
    <div className={cn("flex flex-wrap gap-1 pt-1.5 pointer-coarse:gap-x-3 pointer-coarse:gap-y-6", className)}>
      {label && (
        <InfoChip
          icon={Scan}
          label={label}
          tier={getResolutionTier(resolution, settings)}
          tooltip={`${isImage ? "Image" : "Video"} resolution ${resolution}`}
        />
      )}
      {thumbnailLabel && (
        <InfoChip
          icon={FileImage}
          label={thumbnailLabel}
          tier={getThumbnailResolutionTier(thumbnail, settings)}
          tooltip={`Thumbnail resolution ${thumbnail}`}
        />
      )}
      {enhanced && (
        <InfoChip icon={Sparkles} tooltip={enhancedModeLabel(enhanced)} />
      )}
      <InfoChip
        icon={Images}
        label={String(gallery)}
        tooltip={gallery === 0 ? "No gallery images" : `${gallery} gallery image${gallery === 1 ? "" : "s"}`}
      />
      {item.nfoExists && <InfoChip icon={FileText} label="NFO" tooltip="NFO file present" />}
      {item.hasWaveform && <InfoChip icon={AudioWaveform} tooltip="Waveform present" />}
    </div>
  )
}

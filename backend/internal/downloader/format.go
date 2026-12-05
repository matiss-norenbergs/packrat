package downloader

import "fmt"

// videoFormatSelectors maps the spec's Video Quality tiers to yt-dlp format selectors. "best" and
// "worst" take whatever the source has. A height-capped tier tries, in order:
//
//  1. separate video+audio streams whose height is known and within the cap;
//  2. a progressive (video+audio) format whose height is known and within the cap;
//  3. the same two with yt-dlp's "or unknown" operator (`<=?`): formats whose height is unknown.
//
// Step 3 is what makes a capped quality work on a bare direct-file URL (the generic extractor
// reports no height, so `[height<=N]` alone excluded its only format and the download failed with
// "Requested format is not available"). Putting it last keeps the cap whenever heights are known: a
// format of unknown height is only taken when nothing of known height fits, and a source whose
// formats are all known and all taller than the cap still fails, as before (there is no silent
// "best" fallback). Checked against yt-dlp 2026.11.23 with crafted info files; see
// TestFormatSelectorsWithRealYtDlp.
var videoFormatSelectors = map[string]string{
	"best":  "bestvideo*+bestaudio/best",
	"2160p": cappedFormatSelector(2160),
	"1440p": cappedFormatSelector(1440),
	"1080p": cappedFormatSelector(1080),
	"720p":  cappedFormatSelector(720),
	"480p":  cappedFormatSelector(480),
	"360p":  cappedFormatSelector(360),
	"worst": "worstvideo*+worstaudio/worst",
}

func cappedFormatSelector(height int) string {
	return fmt.Sprintf("bestvideo[height<=%[1]d]+bestaudio/best[height<=%[1]d]/bestvideo[height<=?%[1]d]+bestaudio/best[height<=?%[1]d]", height)
}

// BuildFormatSelector returns the yt-dlp `-f` value for a given quality tier.
// Unknown tiers fall back to "best".
func BuildFormatSelector(quality string) string {
	if sel, ok := videoFormatSelectors[quality]; ok {
		return sel
	}
	return videoFormatSelectors["best"]
}

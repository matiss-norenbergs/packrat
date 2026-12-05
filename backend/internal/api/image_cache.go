package api

import (
	"regexp"
	"strings"
	"sync/atomic"

	"github.com/gin-gonic/gin"
)

// immutableImageCacheControl is sent for immutable images, whose URL changes
// whenever their content does. "private": the bytes are behind authentication,
// so a shared cache (proxy/CDN) must not store them.
const immutableImageCacheControl = "private, max-age=31536000, immutable"

// ImageCachePolicy holds the live value of the image_cache_long setting. The
// file routes read it on every request, so it lives in an atomic that is
// loaded at startup and updated by PATCH /api/settings, never queried from the
// database per image. A nil policy behaves as "off" (everything revalidates).
type ImageCachePolicy struct {
	long atomic.Bool
}

// NewImageCachePolicy returns a policy with the given initial value.
func NewImageCachePolicy(long bool) *ImageCachePolicy {
	p := &ImageCachePolicy{}
	p.long.Store(long)
	return p
}

// Enabled reports whether derivative images may be cached for a year.
func (p *ImageCachePolicy) Enabled() bool { return p != nil && p.long.Load() }

// Set updates the policy; a nil policy ignores it.
func (p *ImageCachePolicy) Set(long bool) {
	if p != nil {
		p.long.Store(long)
	}
}

// immutableImageRE matches the files whose content never changes at their path.
// Every one is written once under a fresh uuid.NewString() name and afterwards
// only deleted (never rewritten, renamed or copied over), so its URL changes
// whenever its content does:
//
//   - generated tiers, imageproc.GenerateTiers* (<kind>/<entityID>/<tier>/<uuid>.webp):
//     thumbwrite.Replace deletes the old files only after the new ones exist.
//     Tier names are listed per kind (library/collections/artists differ).
//   - thumbnail gallery files, thumbnail-gallery/<libraryId>/<uuid><ext>
//     (SaveLibraryThumbnailToGallery; ext is sniffed from the bytes: jpg, png,
//     webp or gif).
//   - AI-enhancement backups, library/<id>/original/<uuid>.jpg
//     (thumbnailenhance.backupOriginalIfAbsent; always .jpg).
//
// The id must be numeric and the uuid canonical lower-case; nothing else (no
// ".." segment, no nested directory, no other extension) can match.
var immutableImageRE = regexp.MustCompile(
	`^(?:` +
		`(?:library/[0-9]+/(?:small|medium)|collections/[0-9]+/(?:small|medium|original)|artists/[0-9]+/image)/` + uuidRE + `\.webp` +
		`|thumbnail-gallery/[0-9]+/` + uuidRE + `\.(?:jpg|png|webp|gif)` +
		`|library/[0-9]+/original/` + uuidRE + `\.jpg` +
		`)$`)

const uuidRE = `[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}`

// isImmutableImage reports whether rel (relative to ImagesRoot, slash
// separated) names an image whose content never changes at that path.
func isImmutableImage(rel string) bool {
	return immutableImageRE.MatchString(rel)
}

// LongCacheImmutableImages upgrades successful (200/206/304) /local-images
// responses for derivative paths to a one-year immutable Cache-Control, while
// everything else under the route keeps whatever the chain set before it
// (no-cache). With the policy off it does nothing. It must run after
// RequireAuth so 401s never reach it, and it only ever changes the header on
// success statuses, so 404s and errors are never cached long.
func LongCacheImmutableImages(policy *ImageCachePolicy) gin.HandlerFunc {
	return func(c *gin.Context) {
		if !policy.Enabled() {
			c.Next()
			return
		}
		rel := strings.TrimPrefix(c.Request.URL.Path, "/local-images/")
		if rel == c.Request.URL.Path || !isImmutableImage(rel) {
			c.Next()
			return
		}
		// Decided when the status is known (statusHookWriter): the header block
		// is written inside the static handler, and a 404 must not be marked.
		h := c.Writer.Header()
		c.Writer = &statusHookWriter{ResponseWriter: c.Writer, onStatus: func(code int) {
			if isServedSuccess(code) {
				h.Set("Cache-Control", immutableImageCacheControl)
			}
		}}
		c.Next()
	}
}

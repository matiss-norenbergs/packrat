package api

import (
	"regexp"
	"strings"
	"sync/atomic"

	"github.com/gin-gonic/gin"
)

// immutableImageCacheControl is sent for derivative images, whose URL changes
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

// derivativePathRE matches exactly the files imageproc.GenerateTiers* writes
// (<kind>/<entityID>/<tier>/<uuid>.webp, see imageproc/webp.go): every
// generation mints a fresh uuid and thumbwrite.Replace deletes the old files
// only after the new ones exist, so the content at such a path never changes.
// Tier names are listed per kind (library/collections/artists differ), the uuid
// must be canonical lower-case, and nothing else (no ".." segment, no other
// extension) can match.
var derivativePathRE = regexp.MustCompile(
	`^(?:library/[0-9]+/(?:small|medium)|collections/[0-9]+/(?:small|medium|original)|artists/[0-9]+/image)/` +
		`[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.webp$`)

// isImmutableDerivative reports whether rel (relative to ImagesRoot, slash
// separated) names a derivative image.
func isImmutableDerivative(rel string) bool {
	return derivativePathRE.MatchString(rel)
}

// longCacheWriter swaps the Cache-Control header the moment the status is
// known. http.FileServer (gin's StaticFS) writes the header block before the
// handler returns, so setting it after c.Next() would be too late, and setting
// it before would also mark 404s.
type longCacheWriter struct {
	gin.ResponseWriter
	decided bool
}

func (w *longCacheWriter) decide(code int) {
	if w.decided {
		return
	}
	w.decided = true
	if code == 200 || code == 206 || code == 304 {
		w.Header().Set("Cache-Control", immutableImageCacheControl)
	}
}

func (w *longCacheWriter) WriteHeader(code int) {
	w.decide(code)
	w.ResponseWriter.WriteHeader(code)
}

func (w *longCacheWriter) WriteHeaderNow() {
	w.decide(w.ResponseWriter.Status())
	w.ResponseWriter.WriteHeaderNow()
}

func (w *longCacheWriter) Write(b []byte) (int, error) {
	w.decide(w.ResponseWriter.Status())
	return w.ResponseWriter.Write(b)
}

func (w *longCacheWriter) WriteString(s string) (int, error) {
	w.decide(w.ResponseWriter.Status())
	return w.ResponseWriter.WriteString(s)
}

// LongCacheDerivatives upgrades successful (200/206/304) /local-images
// responses for derivative paths to a one-year immutable Cache-Control, while
// everything else under the route keeps whatever the chain set before it
// (no-cache). With the policy off it does nothing. It must run after
// RequireAuth so 401s never reach it, and it only ever changes the header on
// success statuses, so 404s and errors are never cached long.
func LongCacheDerivatives(policy *ImageCachePolicy) gin.HandlerFunc {
	return func(c *gin.Context) {
		if !policy.Enabled() {
			c.Next()
			return
		}
		rel := strings.TrimPrefix(c.Request.URL.Path, "/local-images/")
		if rel == c.Request.URL.Path || !isImmutableDerivative(rel) {
			c.Next()
			return
		}
		c.Writer = &longCacheWriter{ResponseWriter: c.Writer}
		c.Next()
	}
}

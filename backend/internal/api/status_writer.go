package api

import "github.com/gin-gonic/gin"

// statusHookWriter calls onStatus once, the moment the response status is
// known and before the header block is written. http.FileServer (gin's
// StaticFS), gin's 404 for a missing static file and c.JSON all write the
// headers inside the handler, so a middleware cannot adjust a header by
// status after c.Next() returns, and setting it before would apply to every
// status. Used by LongCacheImmutableImages (Cache-Control on success only)
// and ServedFileHeaders (no preset media type on an error).
type statusHookWriter struct {
	gin.ResponseWriter
	onStatus func(code int)
	decided  bool
}

func (w *statusHookWriter) decide(code int) {
	if w.decided {
		return
	}
	w.decided = true
	w.onStatus(code)
}

func (w *statusHookWriter) WriteHeader(code int) {
	w.decide(code)
	w.ResponseWriter.WriteHeader(code)
}

func (w *statusHookWriter) WriteHeaderNow() {
	w.decide(w.ResponseWriter.Status())
	w.ResponseWriter.WriteHeaderNow()
}

func (w *statusHookWriter) Write(b []byte) (int, error) {
	w.decide(w.ResponseWriter.Status())
	return w.ResponseWriter.Write(b)
}

func (w *statusHookWriter) WriteString(s string) (int, error) {
	w.decide(w.ResponseWriter.Status())
	return w.ResponseWriter.WriteString(s)
}

// isServedSuccess reports whether a file-route status is a successful one
// (the body, a range of it, or "not modified").
func isServedSuccess(code int) bool {
	return code == 200 || code == 206 || code == 304
}

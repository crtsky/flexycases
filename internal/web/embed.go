// Package web embeds the static single-page frontend into the Go binary.
package web

import (
	"embed"
	"io/fs"
	"net/http"
)

// The //go:embed directive keeps deployment to a single binary: the browser
// assets are served from the same process and origin as the API.
//
//go:embed static
var embedded embed.FS

// Handler returns an http.Handler that serves the files under static/.
func Handler() (http.Handler, error) {
	sub, err := fs.Sub(embedded, "static")
	if err != nil {
		return nil, err
	}
	return http.FileServer(http.FS(sub)), nil
}

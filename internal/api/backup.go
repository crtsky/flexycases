package api

import (
	"fmt"
	"net/http"
	"time"

	"flexycases/internal/model"
)

func (s *Server) handleBackup(w http.ResponseWriter, r *http.Request) {
	backup, err := s.store.Export(r.Context())
	if err != nil {
		s.fail(w, r, err)
		return
	}
	filename := fmt.Sprintf("flexycases-backup-%s.json", time.Now().UTC().Format("20060102-150405"))
	w.Header().Set("Content-Disposition", fmt.Sprintf(`attachment; filename="%s"`, filename))
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, http.StatusOK, backup)
}

func (s *Server) handleRestore(w http.ResponseWriter, r *http.Request) {
	var backup model.Backup
	if !s.decodeJSONLimit(w, r, &backup, maxRestoreBodyBytes) {
		return
	}
	if err := s.store.Restore(r.Context(), &backup); err != nil {
		s.fail(w, r, err)
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, http.StatusOK, map[string]any{
		"restored": map[string]int{
			"steps":     len(backup.Steps),
			"cases":     len(backup.Cases),
			"suites":    len(backup.Suites),
			"plans":     len(backup.Plans),
			"valueSets": len(backup.ValueSets),
		},
		"exportedAt": backup.ExportedAt,
	})
}

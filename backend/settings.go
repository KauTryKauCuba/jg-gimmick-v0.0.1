package main

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strconv"

	"github.com/jackc/pgx/v5"
)

// Display image slots: URL name -> settings key holding the uploaded file name.
var imageSlots = map[string]string{
	"standby": "standby_image", // shown while waiting for a scan
	"end":     "end_image",     // shown after the video finishes
}

const (
	keyEndSeconds     = "end_image_seconds"
	defaultEndSeconds = 10
	maxEndSeconds     = 600
)

// DisplaySettings is everything the display needs besides the active item.
type DisplaySettings struct {
	StandbyImageURL string `json:"standbyImageUrl"`
	EndImageURL     string `json:"endImageUrl"`
	EndImageSeconds int    `json:"endImageSeconds"`
}

func (s *server) getSetting(ctx context.Context, key string) (string, error) {
	var v string
	err := s.db.QueryRow(ctx, `SELECT value FROM settings WHERE key = $1`, key).Scan(&v)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", nil
	}
	return v, err
}

// setSetting stores a value (empty deletes it) and returns the previous value.
func (s *server) setSetting(ctx context.Context, key, value string) (string, error) {
	old, err := s.getSetting(ctx, key)
	if err != nil {
		return "", err
	}
	if value == "" {
		_, err = s.db.Exec(ctx, `DELETE FROM settings WHERE key = $1`, key)
	} else {
		_, err = s.db.Exec(ctx, `INSERT INTO settings (key, value) VALUES ($1, $2)
			ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, key, value)
	}
	return old, err
}

func (s *server) mediaURL(ctx context.Context, key string) string {
	f, err := s.getSetting(ctx, key)
	if err != nil || f == "" {
		return ""
	}
	return "/api/media/" + f
}

func (s *server) displaySettings(ctx context.Context) DisplaySettings {
	ds := DisplaySettings{
		StandbyImageURL: s.mediaURL(ctx, imageSlots["standby"]),
		EndImageURL:     s.mediaURL(ctx, imageSlots["end"]),
		EndImageSeconds: defaultEndSeconds,
	}
	if v, err := s.getSetting(ctx, keyEndSeconds); err == nil && v != "" {
		if n, err := strconv.Atoi(v); err == nil {
			ds.EndImageSeconds = n
		}
	}
	return ds
}

func (s *server) handleGetSettings(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, s.displaySettings(r.Context()))
}

func slotLabel(slot string) string {
	if slot == "end" {
		return "After-video image"
	}
	return "Standby image"
}

// handleSetImage replaces a display image slot (multipart field "image").
func (s *server) handleSetImage(w http.ResponseWriter, r *http.Request) {
	slot := r.PathValue("slot")
	key, ok := imageSlots[slot]
	if !ok {
		writeError(w, http.StatusNotFound, "unknown image slot")
		return
	}

	r.Body = http.MaxBytesReader(w, r.Body, 100<<20) // 100 MB
	mr, err := r.MultipartReader()
	if err != nil {
		writeError(w, http.StatusBadRequest, "expected multipart form")
		return
	}
	var file string
	for {
		part, err := mr.NextPart()
		if err == io.EOF {
			break
		}
		if err != nil {
			if file != "" {
				os.Remove(filepath.Join(s.uploadDir, file))
			}
			writeError(w, http.StatusBadRequest, "upload failed: "+err.Error())
			return
		}
		if part.FormName() == "image" && file == "" {
			if file, err = s.saveUpload(part, imageExts); err != nil {
				writeError(w, http.StatusBadRequest, "image: "+err.Error())
				return
			}
		}
		part.Close()
	}
	if file == "" {
		writeError(w, http.StatusBadRequest, "image is required")
		return
	}

	old, err := s.setSetting(r.Context(), key, file)
	if err != nil {
		os.Remove(filepath.Join(s.uploadDir, file))
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	if old != "" {
		os.Remove(filepath.Join(s.uploadDir, old))
	}
	s.hub.logf("info", "%s updated", slotLabel(slot))
	writeJSON(w, http.StatusOK, s.settingsChanged(r.Context()))
}

func (s *server) handleDeleteImage(w http.ResponseWriter, r *http.Request) {
	slot := r.PathValue("slot")
	key, ok := imageSlots[slot]
	if !ok {
		writeError(w, http.StatusNotFound, "unknown image slot")
		return
	}
	old, err := s.setSetting(r.Context(), key, "")
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	if old != "" {
		os.Remove(filepath.Join(s.uploadDir, old))
	}
	s.hub.logf("info", "%s removed", slotLabel(slot))
	writeJSON(w, http.StatusOK, s.settingsChanged(r.Context()))
}

// handleSetEndSeconds sets how long the after-video image shows. Body: {"seconds": 10}
func (s *server) handleSetEndSeconds(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Seconds int `json:"seconds"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 1024)).Decode(&body); err != nil {
		writeError(w, http.StatusBadRequest, "expected JSON {\"seconds\": n}")
		return
	}
	if body.Seconds < 1 || body.Seconds > maxEndSeconds {
		writeError(w, http.StatusBadRequest, "seconds must be between 1 and 600")
		return
	}
	if _, err := s.setSetting(r.Context(), keyEndSeconds, strconv.Itoa(body.Seconds)); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	s.hub.logf("info", "After-video image duration set to %ds", body.Seconds)
	writeJSON(w, http.StatusOK, s.settingsChanged(r.Context()))
}

// settingsChanged pushes the new settings to every screen and returns them to the caller.
func (s *server) settingsChanged(ctx context.Context) DisplaySettings {
	ds := s.displaySettings(ctx)
	s.hub.broadcast(settingsMsg(ds))
	return ds
}

func settingsMsg(ds DisplaySettings) []byte {
	return mustJSON(map[string]any{"type": "settings", "settings": ds})
}

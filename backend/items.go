package main

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"log"
	"mime/multipart"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

const schema = `
CREATE TABLE IF NOT EXISTS items (
	id          BIGSERIAL PRIMARY KEY,
	name        TEXT NOT NULL,
	image_file  TEXT NOT NULL,
	video_file  TEXT NOT NULL,
	is_active   BOOLEAN NOT NULL DEFAULT FALSE,
	created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- At most one active item.
CREATE UNIQUE INDEX IF NOT EXISTS items_one_active ON items (is_active) WHERE is_active;
-- Optional photo and name of the person launching the product (shown on the
-- Sunmi card). Empty = not set.
ALTER TABLE items ADD COLUMN IF NOT EXISTS launcher_name TEXT NOT NULL DEFAULT '';
ALTER TABLE items ADD COLUMN IF NOT EXISTS launcher_file TEXT NOT NULL DEFAULT '';
-- Text on the Sunmi card, above the launcher's photo.
ALTER TABLE items ADD COLUMN IF NOT EXISTS card_text TEXT NOT NULL DEFAULT 'Thank you';

-- Simple key/value settings (e.g. the display's standby image).
CREATE TABLE IF NOT EXISTS settings (
	key   TEXT PRIMARY KEY,
	value TEXT NOT NULL
);
`

const maxUploadBytes = 1 << 30 // 1 GB per request

const defaultCardText = "Thank you"

var (
	imageExts = map[string]bool{".jpg": true, ".jpeg": true, ".png": true, ".webp": true, ".gif": true}
	videoExts = map[string]bool{".mp4": true, ".webm": true, ".m4v": true, ".mov": true}
)

type Item struct {
	ID        int64     `json:"id"`
	Name      string    `json:"name"`
	ImageURL  string    `json:"imageUrl"` // optional (older items); the Sunmi card is built from the fields below
	VideoURL  string    `json:"videoUrl"`
	Active    bool      `json:"active"`
	CreatedAt time.Time `json:"createdAt"`

	// The Sunmi card: logos, CardText, the launcher's photo and "Launched by <name>".
	CardText     string `json:"cardText"`
	LauncherName string `json:"launcherName"`
	LauncherURL  string `json:"launcherUrl"` // "" when there is no photo

	imageFile    string
	videoFile    string
	launcherFile string
}

const itemCols = `id, name, image_file, video_file, card_text, launcher_name, launcher_file, is_active, created_at`

func scanItem(row pgx.Row) (*Item, error) {
	var it Item
	if err := row.Scan(&it.ID, &it.Name, &it.imageFile, &it.videoFile, &it.CardText, &it.LauncherName,
		&it.launcherFile, &it.Active, &it.CreatedAt); err != nil {
		return nil, err
	}
	if it.imageFile != "" {
		it.ImageURL = "/api/media/" + it.imageFile
	}
	it.VideoURL = "/api/media/" + it.videoFile
	if it.launcherFile != "" {
		it.LauncherURL = "/api/media/" + it.launcherFile
	}
	return &it, nil
}

// migrate waits for the database (it may still be starting) and applies the schema.
func migrate(ctx context.Context, pool *pgxpool.Pool) error {
	var err error
	for i := 0; i < 30; i++ {
		if err = pool.Ping(ctx); err == nil {
			break
		}
		log.Printf("waiting for database: %v", err)
		time.Sleep(time.Second)
	}
	if err != nil {
		return err
	}
	_, err = pool.Exec(ctx, schema)
	return err
}

func (s *server) listItems(ctx context.Context) ([]*Item, error) {
	rows, err := s.db.Query(ctx, `SELECT `+itemCols+` FROM items ORDER BY created_at DESC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	items := []*Item{}
	for rows.Next() {
		it, err := scanItem(rows)
		if err != nil {
			return nil, err
		}
		items = append(items, it)
	}
	return items, rows.Err()
}

// activeItem returns the active item, or nil if there is none.
func (s *server) activeItem(ctx context.Context) (*Item, error) {
	it, err := scanItem(s.db.QueryRow(ctx, `SELECT `+itemCols+` FROM items WHERE is_active`))
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	return it, err
}

func (s *server) handleListItems(w http.ResponseWriter, r *http.Request) {
	items, err := s.listItems(r.Context())
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, items)
}

// itemForm is a parsed item upload. Any field may be empty (not sent).
type itemForm struct {
	name, imageFile, videoFile string

	cardText        string
	cardTextSet     bool // "cardText" was sent (empty hides the text)
	launcherName    string
	launcherNameSet bool   // "launcherName" was sent (empty clears it)
	launcherFile    string // new launcher photo
	removeLauncher  bool   // "removeLauncher" was sent: drop the photo
}

// readItemForm streams a multipart upload (name, image, video, cardText,
// launcherName, launcher photo, removeLauncher) straight to disk.
// On error it removes whatever it already saved.
func (s *server) readItemForm(w http.ResponseWriter, r *http.Request) (itemForm, error) {
	r.Body = http.MaxBytesReader(w, r.Body, maxUploadBytes)
	var f itemForm
	mr, err := r.MultipartReader()
	if err != nil {
		return f, errors.New("expected multipart form")
	}
	for {
		part, err := mr.NextPart()
		if err == io.EOF {
			return f, nil
		}
		if err != nil {
			s.discard(f)
			return itemForm{}, fmt.Errorf("upload failed: %w", err)
		}
		switch field := part.FormName(); field {
		case "name":
			b, _ := io.ReadAll(io.LimitReader(part, 200))
			f.name = strings.TrimSpace(string(b))
		case "cardText":
			b, _ := io.ReadAll(io.LimitReader(part, 200))
			f.cardText, f.cardTextSet = strings.TrimSpace(string(b)), true
		case "launcherName":
			b, _ := io.ReadAll(io.LimitReader(part, 200))
			f.launcherName, f.launcherNameSet = strings.TrimSpace(string(b)), true
		case "removeLauncher":
			f.removeLauncher = true
		case "image", "video", "launcher":
			allowed, dst := imageExts, &f.imageFile
			switch field {
			case "video":
				allowed, dst = videoExts, &f.videoFile
			case "launcher":
				dst = &f.launcherFile
			}
			saved, err := s.saveUpload(part, allowed)
			if err != nil {
				s.discard(f)
				return itemForm{}, fmt.Errorf("%s: %w", field, err)
			}
			s.removeFiles(*dst) // a repeated field replaces the earlier one
			*dst = saved
		}
		part.Close()
	}
}

// discard deletes the files a failed request already saved.
func (s *server) discard(f itemForm) { s.removeFiles(f.imageFile, f.videoFile, f.launcherFile) }

func (s *server) removeFiles(names ...string) {
	for _, n := range names {
		if n != "" {
			_ = os.Remove(filepath.Join(s.uploadDir, n))
		}
	}
}

// removeItemMedia deletes an item's old files. If that item is on the TV right now,
// it waits so the display can finish streaming the old video.
func (s *server) removeItemMedia(itemID int64, names ...string) {
	if s.hub.isPlaying(itemID) {
		time.AfterFunc(15*time.Minute, func() { s.removeFiles(names...) })
		return
	}
	s.removeFiles(names...)
}

func (s *server) handleCreateItem(w http.ResponseWriter, r *http.Request) {
	f, err := s.readItemForm(w, r)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if f.name == "" || f.videoFile == "" {
		s.discard(f)
		writeError(w, http.StatusBadRequest, "name and video are required")
		return
	}
	cardText := defaultCardText
	if f.cardTextSet {
		cardText = f.cardText
	}

	// The first item becomes active automatically.
	it, err := scanItem(s.db.QueryRow(r.Context(), `
		INSERT INTO items (name, image_file, video_file, card_text, launcher_name, launcher_file, is_active)
		VALUES ($1, $2, $3, $4, $5, $6, NOT EXISTS (SELECT 1 FROM items WHERE is_active))
		RETURNING `+itemCols, f.name, f.imageFile, f.videoFile, cardText, f.launcherName, f.launcherFile))
	if err != nil {
		s.discard(f)
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}

	s.hub.logf("info", "Item added: %s", it.Name)
	s.hub.itemsChanged()
	writeJSON(w, http.StatusCreated, it)
}

// handleUpdateItem changes an item's name, image, video, card text and/or
// launcher (name, photo). Fields not sent stay as they are.
func (s *server) handleUpdateItem(w http.ResponseWriter, r *http.Request) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil {
		writeError(w, http.StatusBadRequest, "bad id")
		return
	}
	f, err := s.readItemForm(w, r)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if f == (itemForm{}) {
		writeError(w, http.StatusBadRequest, "nothing to change")
		return
	}
	fail := func(status int, msg string) {
		s.discard(f)
		writeError(w, status, msg)
	}

	ctx := r.Context()
	tx, err := s.db.Begin(ctx)
	if err != nil {
		fail(http.StatusInternalServerError, err.Error())
		return
	}
	defer tx.Rollback(ctx)

	old, err := scanItem(tx.QueryRow(ctx, `SELECT `+itemCols+` FROM items WHERE id = $1 FOR UPDATE`, id))
	if errors.Is(err, pgx.ErrNoRows) {
		fail(http.StatusNotFound, "item not found")
		return
	}
	if err != nil {
		fail(http.StatusInternalServerError, err.Error())
		return
	}
	it, err := scanItem(tx.QueryRow(ctx, `
		UPDATE items SET
			name       = COALESCE(NULLIF($2, ''), name),
			image_file = COALESCE(NULLIF($3, ''), image_file),
			video_file = COALESCE(NULLIF($4, ''), video_file),
			launcher_name = CASE WHEN $5 THEN $6 ELSE launcher_name END,
			launcher_file = CASE WHEN $7 THEN $8 ELSE launcher_file END,
			card_text = CASE WHEN $9 THEN $10 ELSE card_text END
		WHERE id = $1
		RETURNING `+itemCols, id, f.name, f.imageFile, f.videoFile,
		f.launcherNameSet, f.launcherName, f.launcherFile != "" || f.removeLauncher, f.launcherFile,
		f.cardTextSet, f.cardText))
	if err != nil {
		fail(http.StatusInternalServerError, err.Error())
		return
	}
	if err := tx.Commit(ctx); err != nil {
		fail(http.StatusInternalServerError, err.Error())
		return
	}

	var changed, replaced []string
	if f.name != "" && f.name != old.Name {
		changed = append(changed, "name")
	}
	if f.imageFile != "" {
		changed, replaced = append(changed, "image"), append(replaced, old.imageFile)
	}
	if f.videoFile != "" {
		changed, replaced = append(changed, "video"), append(replaced, old.videoFile)
	}
	if f.cardTextSet && f.cardText != old.CardText {
		changed = append(changed, "card text")
	}
	if f.launcherNameSet && f.launcherName != old.LauncherName {
		changed = append(changed, "launcher name")
	}
	if f.launcherFile != "" || (f.removeLauncher && old.launcherFile != "") {
		changed, replaced = append(changed, "launcher photo"), append(replaced, old.launcherFile)
	}
	s.removeItemMedia(id, replaced...)

	s.hub.logf("info", "Item updated: %s (%s)", it.Name, strings.Join(changed, ", "))
	s.hub.itemsChanged()
	writeJSON(w, http.StatusOK, it)
}

func (s *server) saveUpload(part *multipart.Part, allowed map[string]bool) (string, error) {
	ext := strings.ToLower(filepath.Ext(part.FileName()))
	if !allowed[ext] {
		exts := make([]string, 0, len(allowed))
		for e := range allowed {
			exts = append(exts, e)
		}
		return "", fmt.Errorf("unsupported file type %q (allowed: %s)", ext, strings.Join(exts, " "))
	}

	b := make([]byte, 16)
	_, _ = rand.Read(b)
	name := hex.EncodeToString(b) + ext
	path := filepath.Join(s.uploadDir, name)

	f, err := os.Create(path)
	if err != nil {
		return "", err
	}
	if _, err := io.Copy(f, part); err != nil {
		f.Close()
		os.Remove(path)
		return "", err
	}
	if err := f.Close(); err != nil {
		os.Remove(path)
		return "", err
	}
	return name, nil
}

func (s *server) handleActivateItem(w http.ResponseWriter, r *http.Request) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil {
		writeError(w, http.StatusBadRequest, "bad id")
		return
	}
	ctx := r.Context()
	tx, err := s.db.Begin(ctx)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	defer tx.Rollback(ctx)

	if _, err := tx.Exec(ctx, `UPDATE items SET is_active = FALSE WHERE is_active AND id <> $1`, id); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	it, err := scanItem(tx.QueryRow(ctx, `UPDATE items SET is_active = TRUE WHERE id = $1 RETURNING `+itemCols, id))
	if errors.Is(err, pgx.ErrNoRows) {
		writeError(w, http.StatusNotFound, "item not found")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	if err := tx.Commit(ctx); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}

	s.hub.logf("info", "Active item: %s", it.Name)
	s.hub.itemsChanged()
	writeJSON(w, http.StatusOK, it)
}

func (s *server) handleDeleteItem(w http.ResponseWriter, r *http.Request) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil {
		writeError(w, http.StatusBadRequest, "bad id")
		return
	}
	ctx := r.Context()
	it, err := scanItem(s.db.QueryRow(ctx, `DELETE FROM items WHERE id = $1 RETURNING `+itemCols, id))
	if errors.Is(err, pgx.ErrNoRows) {
		writeError(w, http.StatusNotFound, "item not found")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	s.removeItemMedia(it.ID, it.imageFile, it.videoFile, it.launcherFile)

	// If the active item was deleted, make the newest remaining item active.
	if it.Active {
		_, _ = s.db.Exec(ctx, `UPDATE items SET is_active = TRUE
			WHERE id = (SELECT id FROM items ORDER BY created_at DESC LIMIT 1)`)
	}

	s.hub.logf("info", "Item deleted: %s", it.Name)
	s.hub.itemsChanged()
	w.WriteHeader(http.StatusNoContent)
}

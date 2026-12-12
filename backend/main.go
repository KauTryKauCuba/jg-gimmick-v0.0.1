package main

import (
	"context"
	"encoding/json"
	"log"
	"net/http"
	"os"
	"strings"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
)

type server struct {
	db        *pgxpool.Pool
	hub       *Hub
	uploadDir string
	port      string
}

func env(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return fallback
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func writeError(w http.ResponseWriter, status int, msg string) {
	writeJSON(w, status, map[string]string{"error": msg})
}

func main() {
	s := &server{
		port:      env("PORT", "4801"),
		uploadDir: env("UPLOAD_DIR", "./uploads"),
	}
	dbURL := env("DATABASE_URL", "postgres://gimmick:gimmick@localhost:4802/gimmick?sslmode=disable")

	if err := os.MkdirAll(s.uploadDir, 0o755); err != nil {
		log.Fatalf("upload dir: %v", err)
	}

	pool, err := pgxpool.New(context.Background(), dbURL)
	if err != nil {
		log.Fatalf("db config: %v", err)
	}
	defer pool.Close()
	s.db = pool

	if err := migrate(context.Background(), pool); err != nil {
		log.Fatalf("db migrate: %v", err)
	}

	s.hub = newHub(s)
	go s.hub.runHeartbeat()

	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/health", s.handleHealth)
	mux.HandleFunc("GET /api/items", s.handleListItems)
	mux.HandleFunc("POST /api/items", s.handleCreateItem)
	mux.HandleFunc("POST /api/items/{id}/activate", s.handleActivateItem)
	mux.HandleFunc("PATCH /api/items/{id}", s.handleUpdateItem)
	mux.HandleFunc("DELETE /api/items/{id}", s.handleDeleteItem)
	mux.HandleFunc("GET /api/settings", s.handleGetSettings)
	mux.HandleFunc("PUT /api/settings/images/{slot}", s.handleSetImage)
	mux.HandleFunc("DELETE /api/settings/images/{slot}", s.handleDeleteImage)
	mux.HandleFunc("PUT /api/settings/end-image-seconds", s.handleSetEndSeconds)
	mux.HandleFunc("PUT /api/settings/countdown-seconds", s.handleSetCountdownSeconds)
	mux.HandleFunc("GET /api/ws", s.hub.handleWS)
	mux.Handle("GET /api/media/", s.mediaHandler())

	log.Printf("backend listening on :%s", s.port)
	log.Fatal(http.ListenAndServe(":"+s.port, mux))
}

func (s *server) handleHealth(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
	defer cancel()

	resp := map[string]any{
		"backend": map[string]any{"status": "ok", "port": s.port, "time": time.Now().Format(time.RFC3339)},
	}
	var version string
	if err := s.db.QueryRow(ctx, "select version()").Scan(&version); err != nil {
		resp["database"] = map[string]any{"status": "error", "error": err.Error()}
	} else {
		resp["database"] = map[string]any{"status": "ok", "version": version}
	}
	writeJSON(w, http.StatusOK, resp)
}

// mediaHandler serves uploaded files (with Range support for video seeking),
// without directory listings.
func (s *server) mediaHandler() http.Handler {
	fs := http.StripPrefix("/api/media/", http.FileServer(http.Dir(s.uploadDir)))
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		name := strings.TrimPrefix(r.URL.Path, "/api/media/")
		if name == "" || strings.Contains(name, "/") {
			http.NotFound(w, r)
			return
		}
		// File names are random and never reused, so they can be cached forever.
		w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
		fs.ServeHTTP(w, r)
	})
}

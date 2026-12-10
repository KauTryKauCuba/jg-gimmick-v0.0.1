# Gimmick

| Service  | Port | Tech            |
|----------|------|-----------------|
| Frontend | 4800 | Vue 3 + Vite    |
| Backend  | 4801 | Go (net/http + pgx) |
| Database | 4802 | Postgres 17 (Docker) |

## Run

One command (first time only: `./gimmick.sh install`, then open a new terminal tab):

```bash
gimmick start      # database + backend + frontend, in the background
gimmick status     # what's running + the URLs for the TV and Sunmi
gimmick restart    # after code changes
gimmick logs       # follow logs (gimmick logs backend | frontend)
gimmick stop       # stop everything (items and images are kept)
```

Logs are in `.run/`. Or run each part by hand:

```bash
docker compose up -d            # Postgres on 4802
cd backend && go run .          # API on 4801
cd frontend && npm run dev      # UI on 4800 (proxies /api → 4801)
```

Open http://localhost:4800 to see frontend → backend → database status.

## Screens

| # | URL | Where | What |
|---|-----|-------|------|
| 1 | `/scanner` | Sunmi Flex (Chrome, fullscreen, portrait) | Hand-scan animation. Hold a hand on the screen for 2.5s to trigger the video. |
| 2 | `/display` | TV / monitor | Plays the **active** item's video when a scan completes. Click once to enable sound + fullscreen. |
| 3 | `/admin`   | Same browser as 2, another tab | Connection status, test scan, stop, add items (image + video), live event log. |

Screens talk to the backend over a WebSocket (`/api/ws`). Uploaded files are stored in `backend/uploads/` (dev) or the `uploads` Docker volume (prod).

**Testing on the real Sunmi during development:** the Sunmi must be on the same Wi-Fi as your Mac.
Open `http://<your-mac-ip>:4800/scanner` on it (find the IP with `ipconfig getifaddr en0`).

**Video tips:** use MP4 (H.264) for the widest browser support. The display preloads the active video, so playback starts instantly.

DB: `postgres://gimmick:gimmick@localhost:4802/gimmick`

## Deploy to a VPS (Docker)

Only port **4800** is exposed. The API and database stay on the internal Docker network.

One-time setup on the VPS (Ubuntu example):

```bash
curl -fsSL https://get.docker.com | sh       # installs Docker + compose
git clone <your-repo-url> gimmick && cd gimmick
cp .env.example .env
sed -i "s/change-me/$(openssl rand -hex 24)/" .env   # strong DB password
docker compose -f docker-compose.prod.yml up -d --build
```

Open `http://<vps-ip>:4800`.

Update after pushing new code (bump `"version"` in `frontend/package.json` first; the home page shows
`Updated: v0.0.x <deploy time>` so you can tell which version is live):

```bash
git pull && BUILD_TIME=$(date -u +%FT%TZ) docker compose -f docker-compose.prod.yml up -d --build
```

Useful:

```bash
docker compose -f docker-compose.prod.yml logs -f api      # backend logs
docker compose -f docker-compose.prod.yml exec db psql -U gimmick gimmick   # DB shell
```

Note: don't change `POSTGRES_PASSWORD` after the first start, because Postgres keeps the original password in its data volume.

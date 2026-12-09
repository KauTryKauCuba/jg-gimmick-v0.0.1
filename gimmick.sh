#!/usr/bin/env bash
# gimmick: run the Gimmick kiosk on this Mac.
#
#   gimmick start            Start database, backend and frontend (in the background)
#   gimmick stop             Stop everything (your items and images are kept)
#   gimmick restart          Restart backend + frontend (picks up code changes)
#   gimmick status           Show what is running, with the URLs
#   gimmick logs [backend|frontend]   Follow the logs (Ctrl+C to quit)
#   gimmick open [admin|display|scanner]   Open a screen in the browser
#   ./gimmick.sh install     Make the "gimmick" command available in the terminal
set -u

# Project folder (works when called through the ~/.local/bin/gimmick link).
src="${BASH_SOURCE[0]}"
while [ -L "$src" ]; do
  dir="$(cd -P "$(dirname "$src")" && pwd)"
  src="$(readlink "$src")"
  case "$src" in /*) ;; *) src="$dir/$src" ;; esac
done
ROOT="$(cd -P "$(dirname "$src")" && pwd)"

RUN="$ROOT/.run" # logs live here
WEB_PORT=4800
API_PORT=4801
DB_PORT=4802
DB_CONTAINER=gimmick-db
DOCKER=""

if [ -t 1 ]; then
  B=$'\033[1m' G=$'\033[32m' R=$'\033[31m' Y=$'\033[33m' D=$'\033[2m' N=$'\033[0m'
else
  B="" G="" R="" Y="" D="" N=""
fi
ok()   { printf '  %s✓%s %s\n' "$G" "$N" "$*"; }
bad()  { printf '  %s✗%s %s\n' "$R" "$N" "$*"; }
info() { printf '  %s… %s%s\n' "$D" "$*" "$N"; }
die()  { bad "$*"; exit 1; }

# wait_for <seconds> <command...>: retry once a second until the command succeeds.
wait_for() {
  local n=$1; shift
  while [ "$n" -gt 0 ]; do
    "$@" >/dev/null 2>&1 && return 0
    sleep 1; n=$((n - 1))
  done
  return 1
}

# PIDs listening on a TCP port (empty if free).
port_pids() { lsof -ti "tcp:$1" -sTCP:LISTEN 2>/dev/null | sort -u | tr '\n' ' '; }

# Run a command fully detached (own session), so closing the terminal or Ctrl+C won't stop it.
detach() { # detach <logfile> <command...>
  local log=$1; shift
  if command -v perl >/dev/null 2>&1; then
    nohup perl -MPOSIX -e 'POSIX::setsid(); exec @ARGV or die "exec failed: $!\n"' "$@" >>"$log" 2>&1 </dev/null &
  else
    nohup "$@" >>"$log" 2>&1 </dev/null &
  fi
}

lan_ip() { ipconfig getifaddr en0 2>/dev/null || ipconfig getifaddr en1 2>/dev/null || echo localhost; }

# ---------------------------------------------------------------- database
find_docker() {
  local d
  for d in "$(command -v docker 2>/dev/null)" /usr/local/bin/docker \
    /Applications/Docker.app/Contents/Resources/bin/docker "$HOME/.orbstack/bin/docker"; do
    if [ -n "$d" ] && [ -x "$d" ]; then DOCKER="$d"; return 0; fi
  done
  return 1
}

docker_up() { "$DOCKER" info >/dev/null 2>&1; }
db_healthy() { [ "$("$DOCKER" inspect -f '{{.State.Health.Status}}' "$DB_CONTAINER" 2>/dev/null)" = healthy ]; }

start_db() {
  find_docker || die "Docker is not installed (install Docker Desktop first)"
  if ! docker_up; then
    local app=Docker
    [ "$("$DOCKER" context show 2>/dev/null)" = orbstack ] && app=OrbStack
    info "Starting $app (can take up to a minute)"
    open -ga "$app" 2>/dev/null || die "Could not open $app"
    wait_for 120 docker_up || die "Docker did not start. Open $app manually, then run: gimmick start"
  fi
  if "$DOCKER" inspect "$DB_CONTAINER" >/dev/null 2>&1; then
    "$DOCKER" start "$DB_CONTAINER" >/dev/null || die "Could not start the database container"
  else
    info "Creating the database (first run)"
    "$DOCKER" compose -f "$ROOT/docker-compose.yml" up -d db >/dev/null 2>&1 || die "Could not create the database"
  fi
  wait_for 60 db_healthy || die "Database did not become ready"
  ok "Database   running on :$DB_PORT"
}

# ---------------------------------------------------------------- backend (Go)
start_backend() {
  if [ -n "$(port_pids $API_PORT)" ]; then ok "Backend    already running on :$API_PORT"; return; fi
  command -v go >/dev/null 2>&1 || die "Go is not installed"
  info "Building backend"
  if ! (cd "$ROOT/backend" && go build -o bin/server .) >"$RUN/backend.log" 2>&1; then
    tail -n 20 "$RUN/backend.log"; die "Backend build failed (error above)"
  fi
  (cd "$ROOT/backend" && detach "$RUN/backend.log" ./bin/server)
  if ! wait_for 30 curl -sf "http://localhost:$API_PORT/api/health"; then
    tail -n 20 "$RUN/backend.log"; die "Backend did not start (log above)"
  fi
  ok "Backend    running on :$API_PORT"
}

# ---------------------------------------------------------------- frontend (Vite)
start_frontend() {
  if [ -n "$(port_pids $WEB_PORT)" ]; then ok "Frontend   already running on :$WEB_PORT"; return; fi
  command -v node >/dev/null 2>&1 || die "Node.js is not installed"
  : >"$RUN/frontend.log"
  if [ ! -x "$ROOT/frontend/node_modules/.bin/vite" ]; then
    info "Installing frontend packages (first run)"
    if ! (cd "$ROOT/frontend" && npm install) >>"$RUN/frontend.log" 2>&1; then
      tail -n 20 "$RUN/frontend.log"; die "npm install failed (error above)"
    fi
  fi
  (cd "$ROOT/frontend" && detach "$RUN/frontend.log" node_modules/.bin/vite)
  if ! wait_for 30 curl -sf -o /dev/null "http://localhost:$WEB_PORT/"; then
    tail -n 20 "$RUN/frontend.log"; die "Frontend did not start (log above)"
  fi
  ok "Frontend   running on :$WEB_PORT"
}

# ---------------------------------------------------------------- stop
stop_port() { # stop_port <label> <port>
  local label=$1 port=$2 pids n=10
  pids="$(port_pids "$port")"
  if [ -z "$pids" ]; then info "$label not running"; return; fi
  # shellcheck disable=SC2086
  kill $pids 2>/dev/null
  while [ -n "$(port_pids "$port")" ] && [ $n -gt 0 ]; do sleep 0.5; n=$((n - 1)); done
  pids="$(port_pids "$port")"
  # shellcheck disable=SC2086
  [ -n "$pids" ] && kill -9 $pids 2>/dev/null
  ok "$label stopped"
}

stop_app() {
  stop_port "Frontend  " $WEB_PORT
  stop_port "Backend   " $API_PORT
}

stop_db() {
  if find_docker && docker_up && [ "$("$DOCKER" inspect -f '{{.State.Running}}' "$DB_CONTAINER" 2>/dev/null)" = true ]; then
    "$DOCKER" stop "$DB_CONTAINER" >/dev/null && ok "Database   stopped (data is kept)"
  else
    info "Database   not running"
  fi
}

# ---------------------------------------------------------------- status / urls
urls() {
  local ip; ip="$(lan_ip)"
  printf '\n  %sOpen%s\n' "$B" "$N"
  printf '    Admin     http://localhost:%s/admin\n' "$WEB_PORT"
  printf '    Display   http://%s:%s/display   %s(TV, same Wi-Fi)%s\n' "$ip" "$WEB_PORT" "$D" "$N"
  printf '    Scanner   http://%s:%s/scanner   %s(Sunmi, same Wi-Fi)%s\n\n' "$ip" "$WEB_PORT" "$D" "$N"
}

status() {
  printf '\n  %sGimmick%s  %s%s%s\n' "$B" "$N" "$D" "$ROOT" "$N"
  if find_docker && docker_up && db_healthy; then ok "Database   running on :$DB_PORT"; else bad "Database   not running"; fi
  if curl -sf -o /dev/null "http://localhost:$API_PORT/api/health"; then ok "Backend    running on :$API_PORT"; else bad "Backend    not running"; fi
  if curl -sf -o /dev/null "http://localhost:$WEB_PORT/"; then ok "Frontend   running on :$WEB_PORT"; else bad "Frontend   not running"; fi
  urls
}

start() {
  mkdir -p "$RUN"
  start_db
  start_backend
  start_frontend
  urls
  printf '  %sStop with: gimmick stop   ·   Logs: gimmick logs%s\n\n' "$D" "$N"
}

logs() {
  local files=""
  case "${1:-all}" in
    backend | api) files="$RUN/backend.log" ;;
    frontend | web) files="$RUN/frontend.log" ;;
    all) files="$RUN/backend.log $RUN/frontend.log" ;;
    *) die "Unknown log: $1 (use backend or frontend)" ;;
  esac
  for f in $files; do [ -f "$f" ] || die "No log yet: run gimmick start first"; done
  # shellcheck disable=SC2086
  exec tail -n 40 -f $files
}

open_screen() {
  local s="${1:-admin}"
  case "$s" in admin | display | scanner) ;; *) die "Unknown screen: $s (use admin, display or scanner)" ;; esac
  open "http://localhost:$WEB_PORT/$s"
}

install() {
  local bin="$HOME/.local/bin" rc="$HOME/.zshrc"
  mkdir -p "$bin"
  ln -sf "$ROOT/gimmick.sh" "$bin/gimmick"
  ok "Linked $bin/gimmick → $ROOT/gimmick.sh"
  if ! grep -qs '\.local/bin' "$rc"; then
    printf '\n# gimmick command (and other personal scripts)\nexport PATH="$HOME/.local/bin:$PATH"\n' >>"$rc"
    ok "Added ~/.local/bin to PATH in $rc"
    printf '  %sOpen a new terminal tab (or run: source ~/.zshrc), then type: gimmick start%s\n' "$Y" "$N"
  else
    ok "~/.local/bin is already on PATH in $rc"
  fi
}

usage() {
  cat <<EOF

  ${B}gimmick${N}: run the Gimmick kiosk

    gimmick start              Start database, backend and frontend
    gimmick stop               Stop everything (items and images are kept)
    gimmick restart            Restart backend + frontend (after code changes)
    gimmick status             What's running + the URLs
    gimmick logs [backend|frontend]
    gimmick open [admin|display|scanner]

EOF
}

cmd="${1:-help}"
[ $# -gt 0 ] && shift
case "$cmd" in
  start) printf '\n  %sStarting Gimmick%s\n' "$B" "$N"; start ;;
  stop) printf '\n  %sStopping Gimmick%s\n' "$B" "$N"; stop_app; stop_db; echo ;;
  restart) printf '\n  %sRestarting Gimmick%s\n' "$B" "$N"; stop_app; start ;;
  status) status ;;
  logs) logs "${1:-all}" ;;
  open) open_screen "${1:-admin}" ;;
  install) install ;;
  help | -h | --help) usage ;;
  *) usage; exit 1 ;;
esac

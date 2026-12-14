package main

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"log"
	"net"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/coder/websocket"
)

// Roles a browser can connect as.
const (
	RoleScanner = "scanner" // screen 1: Sunmi Flex hand scanner
	RoleDisplay = "display" // screen 2: video player
	RoleAdmin   = "admin"   // screen 3: connection check + items
)

const (
	clientTimeout      = 15 * time.Second // drop clients we haven't heard from
	noDisplayHold      = 8 * time.Second  // how long the scanner shows the item if no display is online
	defaultScanHold    = 2500             // ms a hand must stay down (sent by the scanner)
	maxPlayingDuration = 10 * time.Minute // safety reset if a display never reports "ended"
	// Once one display has played the video to the end, how long the others
	// (started late, or buffering) still get to finish before it counts as done.
	finishGrace = 60 * time.Second
)

type Client struct {
	hub         *Hub
	conn        *websocket.Conn
	send        chan []byte
	ID          string    `json:"id"`
	Role        string    `json:"role"`
	IP          string    `json:"ip"`
	UserAgent   string    `json:"userAgent"`
	ConnectedAt time.Time `json:"connectedAt"`
	LastSeen    time.Time `json:"lastSeen"`
	RTT         int64     `json:"rtt"` // ms, reported by the client
}

type Playing struct {
	ScanID    string    `json:"scanId"`
	Item      *Item     `json:"item"`
	Source    string    `json:"source"`
	StartedAt time.Time `json:"startedAt"`

	// Displays still playing this video. It only counts as over once all of
	// them are done, so a screen that finishes first never cuts it short on another.
	playingOn map[*Client]struct{}
	completed bool // at least one display played it to the end
	grace     bool // the finishGrace timer is running
}

type Hub struct {
	s       *server
	mu      sync.Mutex
	clients map[*Client]struct{}
	playing *Playing
	timer   *time.Timer
}

func newHub(s *server) *Hub {
	return &Hub{s: s, clients: map[*Client]struct{}{}}
}

func randomID() string {
	b := make([]byte, 8)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}

func mustJSON(v any) []byte {
	b, _ := json.Marshal(v)
	return b
}

func clientIP(r *http.Request) string {
	if ip := r.Header.Get("X-Real-IP"); ip != "" {
		return ip
	}
	if xff := r.Header.Get("X-Forwarded-For"); xff != "" {
		return strings.TrimSpace(strings.Split(xff, ",")[0])
	}
	host, _, _ := net.SplitHostPort(r.RemoteAddr)
	return host
}

func (h *Hub) handleWS(w http.ResponseWriter, r *http.Request) {
	role := r.URL.Query().Get("role")
	if role != RoleScanner && role != RoleDisplay && role != RoleAdmin {
		http.Error(w, "role must be scanner, display or admin", http.StatusBadRequest)
		return
	}
	conn, err := websocket.Accept(w, r, nil)
	if err != nil {
		return
	}
	now := time.Now()
	c := &Client{
		hub: h, conn: conn, send: make(chan []byte, 64),
		ID: randomID(), Role: role, IP: clientIP(r), UserAgent: r.UserAgent(),
		ConnectedAt: now, LastSeen: now,
	}

	ctx, cancel := context.WithCancel(r.Context())
	defer cancel()
	go c.writeLoop(ctx)

	h.add(c)
	defer h.remove(c)
	c.readLoop(ctx)
}

func (c *Client) writeLoop(ctx context.Context) {
	for {
		select {
		case <-ctx.Done():
			return
		case msg := <-c.send:
			wctx, cancel := context.WithTimeout(ctx, 5*time.Second)
			err := c.conn.Write(wctx, websocket.MessageText, msg)
			cancel()
			if err != nil {
				c.conn.CloseNow()
				return
			}
		}
	}
}

func (c *Client) readLoop(ctx context.Context) {
	defer c.conn.CloseNow()
	for {
		_, data, err := c.conn.Read(ctx)
		if err != nil {
			return
		}
		var msg struct {
			Type   string `json:"type"`
			T      int64  `json:"t"`
			RTT    int64  `json:"rtt"`
			ScanID string `json:"scanId"`
			Hold   int64  `json:"hold"`
			// Completed is true when the display played the video to the end.
			Completed bool `json:"completed"`
		}
		if json.Unmarshal(data, &msg) != nil {
			continue
		}

		c.hub.mu.Lock()
		c.LastSeen = time.Now()
		c.hub.mu.Unlock()

		switch msg.Type {
		case "ping":
			c.hub.mu.Lock()
			c.RTT = msg.RTT
			c.hub.mu.Unlock()
			c.push(mustJSON(map[string]any{"type": "pong", "t": msg.T}))
		case "scan_start":
			if c.Role == RoleScanner {
				c.hub.scanning("start", msg.Hold)
			}
		case "scan_cancel":
			if c.Role == RoleScanner {
				c.hub.scanning("cancel", 0)
			}
		case "scan":
			if c.Role == RoleScanner || c.Role == RoleAdmin {
				c.hub.scan(c)
			}
		case "ended":
			if c.Role == RoleDisplay {
				c.hub.displayDone(c, msg.ScanID, msg.Completed, false)
			}
		case "stop":
			if c.Role == RoleAdmin {
				c.hub.clearIf("", "Stopped by admin")
			}
		case "reset":
			// The scanner can reset too, from its "Resetting system" screen.
			if c.Role == RoleAdmin || c.Role == RoleScanner {
				c.hub.reset(c.Role)
			}
		}
	}
}

// push queues a message without blocking; a client that can't keep up is dropped.
func (c *Client) push(msg []byte) {
	select {
	case c.send <- msg:
	default:
		c.conn.CloseNow()
	}
}

func (h *Hub) add(c *Client) {
	h.mu.Lock()
	h.clients[c] = struct{}{}
	// A display that opens mid-video plays it too (e.g. the TV page reloaded),
	// so wait for it as well, unless another screen already finished it.
	if c.Role == RoleDisplay && h.playing != nil && !h.playing.completed {
		h.playing.playingOn[c] = struct{}{}
	}
	state := h.stateMsgLocked()
	h.mu.Unlock()

	c.push(state)
	c.push(settingsMsg(h.s.displaySettings(context.Background())))
	if active, err := h.s.activeItem(context.Background()); err == nil {
		c.push(mustJSON(map[string]any{"type": "active", "item": active}))
	}
	h.logf("info", "%s connected (%s)", roleLabel(c.Role), c.IP)
	h.broadcastPresence()
}

func (h *Hub) remove(c *Client) {
	h.mu.Lock()
	delete(h.clients, c)
	h.mu.Unlock()
	h.logf("warn", "%s disconnected (%s)", roleLabel(c.Role), c.IP)
	if c.Role == RoleDisplay {
		h.displayDone(c, "", false, true)
	}
	h.broadcastPresence()
}

func roleLabel(role string) string {
	switch role {
	case RoleScanner:
		return "Sunmi scanner"
	case RoleDisplay:
		return "Video display"
	default:
		return "Admin"
	}
}

// broadcast sends to every client, or only to the given roles.
func (h *Hub) broadcast(msg []byte, roles ...string) {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.broadcastLocked(msg, roles...)
}

func (h *Hub) broadcastLocked(msg []byte, roles ...string) {
	for c := range h.clients {
		if len(roles) == 0 || contains(roles, c.Role) {
			c.push(msg)
		}
	}
}

func contains(list []string, v string) bool {
	for _, x := range list {
		if x == v {
			return true
		}
	}
	return false
}

func (h *Hub) broadcastPresence() {
	h.mu.Lock()
	defer h.mu.Unlock()
	list := make([]*Client, 0, len(h.clients))
	for c := range h.clients {
		list = append(list, c)
	}
	h.broadcastLocked(mustJSON(map[string]any{"type": "presence", "clients": list, "serverTime": time.Now()}))
}

func (h *Hub) logf(level, format string, args ...any) {
	text := fmt.Sprintf(format, args...)
	log.Printf("[%s] %s", level, text)
	h.broadcast(mustJSON(map[string]any{"type": "log", "level": level, "text": text, "time": time.Now()}), RoleAdmin)
}

func (h *Hub) stateMsgLocked() []byte {
	return mustJSON(map[string]any{"type": "state", "playing": h.playing})
}

// scanning relays a hand going down ("start") or lifting early ("cancel") to the
// displays, which mirror the scan live. Ignored while a video is playing.
func (h *Hub) scanning(state string, hold int64) {
	if hold < 500 || hold > 10000 {
		hold = defaultScanHold
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.playing != nil && state == "start" {
		return
	}
	h.broadcastLocked(mustJSON(map[string]any{"type": "scanning", "state": state, "hold": hold}), RoleDisplay)
}

// scan starts playing the active item on all displays.
func (h *Hub) scan(from *Client) {
	item, err := h.s.activeItem(context.Background())
	if err != nil {
		from.push(mustJSON(map[string]any{"type": "error", "message": "Server error"}))
		h.scanning("cancel", 0)
		h.logf("error", "Scan failed: %v", err)
		return
	}
	if item == nil {
		from.push(mustJSON(map[string]any{"type": "error", "message": "No item configured"}))
		h.scanning("cancel", 0)
		h.logf("warn", "Scan from %s, but no active item. Add one below.", roleLabel(from.Role))
		return
	}

	h.mu.Lock()
	p := &Playing{ScanID: randomID(), Item: item, Source: from.Role, StartedAt: time.Now(), playingOn: map[*Client]struct{}{}}
	for c := range h.clients {
		if c.Role == RoleDisplay {
			p.playingOn[c] = struct{}{}
		}
	}
	h.playing = p
	hold := maxPlayingDuration
	displayOnline := len(p.playingOn) > 0
	if !displayOnline {
		hold = noDisplayHold
	}
	if h.timer != nil {
		h.timer.Stop()
	}
	h.timer = time.AfterFunc(hold, func() { h.clearIf(p.ScanID, "Playback timed out") })
	h.broadcastLocked(h.stateMsgLocked())
	h.mu.Unlock()

	h.logf("info", "Scan from %s → playing \"%s\"", roleLabel(from.Role), item.Name)
	if !displayOnline {
		h.logf("warn", "No video display is connected, so nothing is playing")
	}
}

// reset puts every screen back to its ready state: stops the video and tells the
// scanner and displays to drop whatever they are showing (scan, after-video image).
func (h *Hub) reset(by string) {
	h.clearIf("", "Reset by "+by)
	h.broadcast(mustJSON(map[string]any{"type": "reset"}), RoleScanner, RoleDisplay)
	h.logf("info", "Screens reset by %s", by)
}

const reasonFinished = "Video finished"

// displayDone records that a display is no longer playing the current video:
// it played it to the end (completed), couldn't play it, or went away (gone).
// The video is over once no display is still playing it; until then the
// others keep playing (for at most finishGrace once one has finished).
func (h *Hub) displayDone(c *Client, scanID string, completed, gone bool) {
	h.mu.Lock()
	p := h.playing
	if p == nil || (scanID != "" && p.ScanID != scanID) {
		h.mu.Unlock()
		return
	}
	if _, ok := p.playingOn[c]; !ok {
		h.mu.Unlock()
		return
	}
	delete(p.playingOn, c)
	p.completed = p.completed || completed
	left := len(p.playingOn)

	if left == 0 && (p.completed || !gone) {
		reason := "Video could not play"
		if p.completed {
			reason = reasonFinished
		}
		name := h.stopLocked(reason)
		h.mu.Unlock()
		h.logf("info", "%s: \"%s\"", reason, name)
		return
	}
	// The last display went away without finishing: keep waiting, it may come
	// back (page reload) and play it again; the safety timer still applies.
	startGrace := left > 0 && p.completed && !p.grace
	if startGrace {
		p.grace = true
		if h.timer != nil {
			h.timer.Stop()
		}
		h.timer = time.AfterFunc(finishGrace, func() { h.clearIf(p.ScanID, reasonFinished) })
	}
	h.mu.Unlock()
	if startGrace {
		h.logf("info", "Video finished on one screen, waiting for %d more to finish", left)
	}
}

// clearIf stops playback. An empty scanID clears whatever is playing.
func (h *Hub) clearIf(scanID, reason string) {
	h.mu.Lock()
	if h.playing == nil || (scanID != "" && h.playing.ScanID != scanID) {
		h.mu.Unlock()
		return
	}
	name := h.stopLocked(reason)
	h.mu.Unlock()
	h.logf("info", "%s: \"%s\"", reason, name)
}

// stopLocked ends playback on every screen and returns the item's name.
func (h *Hub) stopLocked(reason string) string {
	name := h.playing.Item.Name
	h.playing = nil
	if h.timer != nil {
		h.timer.Stop()
		h.timer = nil
	}
	// "finished" tells the scanner the video played to the end, so the TV is
	// now showing the after-video image.
	h.broadcastLocked(mustJSON(map[string]any{"type": "state", "playing": nil, "finished": reason == reasonFinished}))
	return name
}

// isPlaying reports whether the given item is on the display right now.
func (h *Hub) isPlaying(itemID int64) bool {
	h.mu.Lock()
	defer h.mu.Unlock()
	return h.playing != nil && h.playing.Item.ID == itemID
}

// itemsChanged tells admins to reload and pushes the active item (displays preload its video).
func (h *Hub) itemsChanged() {
	h.broadcast(mustJSON(map[string]any{"type": "items_changed"}), RoleAdmin)
	if active, err := h.s.activeItem(context.Background()); err == nil {
		h.broadcast(mustJSON(map[string]any{"type": "active", "item": active}))
	}
}

// runHeartbeat drops silent clients and refreshes presence (last seen, latency) every 2s.
func (h *Hub) runHeartbeat() {
	t := time.NewTicker(2 * time.Second)
	defer t.Stop()
	for range t.C {
		h.mu.Lock()
		for c := range h.clients {
			if time.Since(c.LastSeen) > clientTimeout {
				c.conn.CloseNow()
			}
		}
		h.mu.Unlock()
		h.broadcastPresence()
	}
}

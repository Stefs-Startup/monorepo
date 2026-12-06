package syncmesh

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/cmp/exp-autocomplete-mesh/daemon/internal/core"
	"github.com/cmp/exp-autocomplete-mesh/daemon/internal/inference"
	"github.com/cmp/exp-autocomplete-mesh/daemon/internal/store"
)

const defaultChunkSize = 256 * 1024 // 256 KB streaming chunks

// P2PServer serves adapter manifests, chunked adapter payloads, and telemetry delta sync.
type P2PServer struct {
	engine inference.Engine
	wal    *store.WALStore
	mux    *http.ServeMux
}

// NewP2PServer constructs the HTTP P2P sync handler.
func NewP2PServer(engine inference.Engine, wal *store.WALStore) *P2PServer {
	s := &P2PServer{
		engine: engine,
		wal:    wal,
		mux:    http.NewServeMux(),
	}
	s.mux.HandleFunc("GET /v1/manifest", s.handleManifest)
	s.mux.HandleFunc("GET /v1/adapter/chunked", s.handleAdapterChunked)
	s.mux.HandleFunc("POST /v1/telemetry/delta", s.handlePostTelemetry)
	s.mux.HandleFunc("GET /v1/telemetry/delta", s.handleGetTelemetry)
	return s
}

// Handler returns the http.Handler for serving P2P sync endpoints.
func (s *P2PServer) Handler() http.Handler {
	return s.mux
}

func (s *P2PServer) handleManifest(w http.ResponseWriter, r *http.Request) {
	meta := s.engine.ActiveAdapter()
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(meta)
}

func (s *P2PServer) handleAdapterChunked(w http.ResponseWriter, r *http.Request) {
	snap := s.engine.ActiveSnapshot()
	if snap == nil {
		http.Error(w, "no active adapter snapshot", http.StatusNotFound)
		return
	}
	blob := snap.RawBlob
	w.Header().Set("Content-Type", "application/octet-stream")
	w.Header().Set("X-Adapter-Version", snap.Meta.Version)
	w.Header().Set("X-Adapter-SHA256", snap.Meta.SHA256)
	w.WriteHeader(http.StatusOK)

	flusher, _ := w.(http.Flusher)
	for offset := 0; offset < len(blob); offset += defaultChunkSize {
		end := offset + defaultChunkSize
		if end > len(blob) {
			end = len(blob)
		}
		if _, err := w.Write(blob[offset:end]); err != nil {
			return
		}
		if flusher != nil {
			flusher.Flush()
		}
	}
}

func (s *P2PServer) handlePostTelemetry(w http.ResponseWriter, r *http.Request) {
	if s.wal == nil {
		http.Error(w, "wal store not configured", http.StatusServiceUnavailable)
		return
	}
	body, err := io.ReadAll(io.LimitReader(r.Body, 4*1024*1024))
	if err != nil {
		http.Error(w, "read body failed", http.StatusBadRequest)
		return
	}
	trimmed := bytes.TrimSpace(body)
	if len(trimmed) == 0 {
		http.Error(w, "empty payload", http.StatusBadRequest)
		return
	}

	var deltas []core.TelemetryDelta
	if trimmed[0] == '[' {
		if err := json.Unmarshal(trimmed, &deltas); err != nil {
			http.Error(w, "invalid delta array json", http.StatusBadRequest)
			return
		}
	} else {
		var single core.TelemetryDelta
		if err := json.Unmarshal(trimmed, &single); err != nil {
			http.Error(w, "invalid delta json", http.StatusBadRequest)
			return
		}
		deltas = []core.TelemetryDelta{single}
	}

	accepted := 0
	for _, d := range deltas {
		if _, err := s.wal.AppendRedactedDelta(d); err != nil {
			http.Error(w, "wal append failed", http.StatusInternalServerError)
			return
		}
		accepted++
	}

	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]any{
		"ok":       true,
		"accepted": accepted,
	})
}

func (s *P2PServer) handleGetTelemetry(w http.ResponseWriter, r *http.Request) {
	if s.wal == nil {
		http.Error(w, "wal store not configured", http.StatusServiceUnavailable)
		return
	}
	var since int64
	if q := r.URL.Query().Get("since"); q != "" {
		v, err := strconv.ParseInt(q, 10, 64)
		if err != nil || v < 0 {
			http.Error(w, "invalid since cursor", http.StatusBadRequest)
			return
		}
		since = v
	}

	deltas, hi, err := s.wal.ReadSince(since, 500)
	if err != nil {
		http.Error(w, "wal read failed", http.StatusInternalServerError)
		return
	}
	if deltas == nil {
		deltas = []core.TelemetryDelta{}
	}

	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]any{
		"deltas": deltas,
		"cursor": hi,
	})
}

// P2PClient syncs adapters and telemetry deltas with a hub peer.
type P2PClient struct {
	httpClient *http.Client
}

// NewP2PClient creates a P2PClient with a reasonable transfer timeout.
func NewP2PClient(timeout time.Duration) *P2PClient {
	if timeout <= 0 {
		timeout = 10 * time.Second
	}
	return &P2PClient{
		httpClient: &http.Client{Timeout: timeout},
	}
}

// PullAndHotSwap polls the hub manifest, compares SHA-256, streams the chunked adapter
// on mismatch, verifies SHA-256, and executes an atomic hot-swap on engine.
func (c *P2PClient) PullAndHotSwap(ctx context.Context, hubURL string, engine inference.Engine) (core.AdapterMeta, bool, error) {
	base := strings.TrimRight(hubURL, "/")
	if base == "" {
		return core.AdapterMeta{}, false, fmt.Errorf("empty hub url")
	}

	manifestReq, err := http.NewRequestWithContext(ctx, http.MethodGet, base+"/v1/manifest", nil)
	if err != nil {
		return core.AdapterMeta{}, false, err
	}
	manifestResp, err := c.httpClient.Do(manifestReq)
	if err != nil {
		return core.AdapterMeta{}, false, fmt.Errorf("fetch manifest: %w", err)
	}
	defer manifestResp.Body.Close()

	if manifestResp.StatusCode != http.StatusOK {
		return core.AdapterMeta{}, false, fmt.Errorf("manifest status %d", manifestResp.StatusCode)
	}

	var meta core.AdapterMeta
	if err := json.NewDecoder(manifestResp.Body).Decode(&meta); err != nil {
		return core.AdapterMeta{}, false, fmt.Errorf("decode manifest: %w", err)
	}

	current := engine.ActiveAdapter()
	if current.SHA256 != "" && strings.EqualFold(current.SHA256, meta.SHA256) {
		return meta, false, nil
	}

	chunkReq, err := http.NewRequestWithContext(ctx, http.MethodGet, base+"/v1/adapter/chunked", nil)
	if err != nil {
		return core.AdapterMeta{}, false, err
	}
	chunkResp, err := c.httpClient.Do(chunkReq)
	if err != nil {
		return core.AdapterMeta{}, false, fmt.Errorf("fetch chunked adapter: %w", err)
	}
	defer chunkResp.Body.Close()

	if chunkResp.StatusCode != http.StatusOK {
		return core.AdapterMeta{}, false, fmt.Errorf("chunked adapter status %d", chunkResp.StatusCode)
	}

	var buf bytes.Buffer
	if meta.SizeBytes > 0 && meta.SizeBytes <= 256*1024*1024 {
		buf.Grow(int(meta.SizeBytes))
	}
	if _, err := io.Copy(&buf, io.LimitReader(chunkResp.Body, 256*1024*1024)); err != nil {
		return core.AdapterMeta{}, false, fmt.Errorf("stream adapter: %w", err)
	}

	snap, err := core.ParseAdapterSnapshot(meta, buf.Bytes())
	if err != nil {
		return core.AdapterMeta{}, false, fmt.Errorf("verify adapter: %w", err)
	}

	if err := engine.HotSwapAdapter(snap); err != nil {
		return core.AdapterMeta{}, false, fmt.Errorf("hot-swap adapter: %w", err)
	}
	return meta, true, nil
}

// PushTelemetry uploads unsynced WAL deltas to the hub and checkpoints the cursor.
func (c *P2PClient) PushTelemetry(ctx context.Context, hubURL string, wal *store.WALStore) (int, error) {
	if wal == nil {
		return 0, nil
	}
	base := strings.TrimRight(hubURL, "/")
	if base == "" {
		return 0, fmt.Errorf("empty hub url")
	}

	since := wal.Cursor()
	deltas, hi, err := wal.ReadSince(since, 500)
	if err != nil {
		return 0, err
	}
	if len(deltas) == 0 {
		return 0, nil
	}

	payload, err := json.Marshal(deltas)
	if err != nil {
		return 0, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, base+"/v1/telemetry/delta", bytes.NewReader(payload))
	if err != nil {
		return 0, err
	}
	req.Header.Set("Content-Type", "application/json")

	resp, err := c.httpClient.Do(req)
	if err != nil {
		return 0, err
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		return 0, fmt.Errorf("push telemetry status %d", resp.StatusCode)
	}
	if err := wal.SaveCursor(hi); err != nil {
		return len(deltas), err
	}
	return len(deltas), nil
}

package ipc

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"os"
	"sync"
	"sync/atomic"
	"time"

	"github.com/cmp/exp-autocomplete-mesh/daemon/internal/core"
	"github.com/cmp/exp-autocomplete-mesh/daemon/internal/inference"
	"github.com/cmp/exp-autocomplete-mesh/daemon/internal/store"
	syncmesh "github.com/cmp/exp-autocomplete-mesh/daemon/internal/sync"
)

const DefaultSocketPath = "/tmp/sovereign-autocomplete.sock"

// Request represents an incoming NDJSON command over the Unix Domain Socket.
type Request struct {
	ID              string `json:"id"`
	Op              string `json:"op"`
	Prefix          string `json:"prefix,omitempty"`
	Completion      string `json:"completion,omitempty"`
	Reason          string `json:"reason,omitempty"`
	Text            string `json:"text,omitempty"`
	AppBundleID     string `json:"app_bundle_id,omitempty"`
	MaxTokens       int    `json:"max_tokens,omitempty"`
	FieldLabel      string `json:"field_label,omitempty"`
	Placeholder     string `json:"placeholder,omitempty"`
	WindowTitle     string `json:"window_title,omitempty"`
	OCRContext      string `json:"ocr_context,omitempty"`
	ActivityContext string `json:"activity_context,omitempty"`
	HubURL          string `json:"hub_url,omitempty"`
}

// Response represents an outgoing NDJSON response over the Unix Domain Socket.
type Response struct {
	ID               string   `json:"id"`
	OK               bool     `json:"ok"`
	Error            *string  `json:"error"`
	Suggestion       *string  `json:"suggestion,omitempty"`
	Completion       *string  `json:"completion,omitempty"`
	LatencyMs        *float64 `json:"latency_ms,omitempty"`
	BudgetExceeded   *bool    `json:"budget_exceeded,omitempty"`
	Recorded         *bool    `json:"recorded,omitempty"`
	Status           string   `json:"status,omitempty"`
	AdapterVersion   string   `json:"adapter_version,omitempty"`
	AdapterSHA256    string   `json:"adapter_sha256,omitempty"`
	AdapterSizeBytes *int64   `json:"adapter_size_bytes,omitempty"`
	Engine           string   `json:"engine,omitempty"`
	Role             string   `json:"role,omitempty"`
	WALEntries       *int64   `json:"wal_entries,omitempty"`
	WALCursor        *int64   `json:"wal_cursor,omitempty"`
	RequestsServed   *int64   `json:"requests_served,omitempty"`
	UptimeMs         *int64   `json:"uptime_ms,omitempty"`
	Swapped          *bool    `json:"swapped,omitempty"`
}

// Server is the Unix Domain Socket NDJSON IPC server.
type Server struct {
	socketPath string
	engine     inference.Engine
	wal        *store.WALStore
	p2pClient  *syncmesh.P2PClient
	role       string
	engineName string
	startedAt  time.Time
	requests   atomic.Int64

	mu       sync.Mutex
	listener net.Listener
	stopCh   chan struct{}
	conns    map[net.Conn]struct{}
	wg       sync.WaitGroup
}

// NewServer constructs an IPC Server.
func NewServer(socketPath string, engine inference.Engine, wal *store.WALStore, p2pClient *syncmesh.P2PClient, role, engineName string) *Server {
	if socketPath == "" {
		socketPath = DefaultSocketPath
	}
	if p2pClient == nil {
		p2pClient = syncmesh.NewP2PClient(10 * time.Second)
	}
	if role == "" {
		role = "desktop"
	}
	if engineName == "" {
		engineName = "local-fast"
	}
	return &Server{
		socketPath: socketPath,
		engine:     engine,
		wal:        wal,
		p2pClient:  p2pClient,
		role:       role,
		engineName: engineName,
		startedAt:  time.Now(),
	}
}

// Start binds the Unix Domain Socket with dirty-state stale-socket recovery
// and begins accepting connections until ctx is canceled or Close is called.
func (s *Server) Start(ctx context.Context) error {
	if err := recoverStaleSocket(s.socketPath); err != nil {
		return err
	}

	var lc net.ListenConfig
	ln, err := lc.Listen(ctx, "unix", s.socketPath)
	if err != nil {
		return fmt.Errorf("listen unix %s: %w", s.socketPath, err)
	}
	_ = os.Chmod(s.socketPath, 0o600)

	s.mu.Lock()
	s.listener = ln
	s.stopCh = make(chan struct{})
	s.conns = make(map[net.Conn]struct{})
	stopCh := s.stopCh
	s.mu.Unlock()

	s.wg.Add(1)
	go func() {
		defer s.wg.Done()
		select {
		case <-ctx.Done():
		case <-stopCh:
		}
		_ = ln.Close()
	}()

	s.wg.Add(1)
	go func() {
		defer s.wg.Done()
		for {
			conn, err := ln.Accept()
			if err != nil {
				if errors.Is(err, net.ErrClosed) || ctx.Err() != nil {
					return
				}
				select {
				case <-stopCh:
					return
				default:
					continue
				}
			}
			s.mu.Lock()
			if s.conns != nil {
				s.conns[conn] = struct{}{}
			}
			s.mu.Unlock()

			s.wg.Add(1)
			go func(c net.Conn) {
				defer s.wg.Done()
				defer func() {
					s.mu.Lock()
					delete(s.conns, c)
					s.mu.Unlock()
				}()
				s.handleConn(ctx, c)
			}(conn)
		}
	}()

	return nil
}

// Close stops the IPC listener, closes active connections, waits for goroutines, and removes the socket file.
func (s *Server) Close() error {
	s.mu.Lock()
	ln := s.listener
	s.listener = nil
	if s.stopCh != nil {
		select {
		case <-s.stopCh:
		default:
			close(s.stopCh)
		}
	}
	for c := range s.conns {
		_ = c.Close()
	}
	s.mu.Unlock()

	if ln != nil {
		_ = ln.Close()
	}
	s.wg.Wait()
	_ = os.Remove(s.socketPath)
	return nil
}

// recoverStaleSocket checks if socketPath exists; if a live daemon is listening,
// it refuses to clobber it. Otherwise it removes the stale socket file.
func recoverStaleSocket(socketPath string) error {
	info, err := os.Lstat(socketPath)
	if err != nil {
		if os.IsNotExist(err) {
			return nil
		}
		return fmt.Errorf("stat socket %s: %w", socketPath, err)
	}

	if info.Mode()&os.ModeSocket != 0 {
		conn, dialErr := net.DialTimeout("unix", socketPath, 150*time.Millisecond)
		if dialErr == nil {
			_ = conn.Close()
			return fmt.Errorf("live daemon already listening on %s", socketPath)
		}
	}

	if rmErr := os.Remove(socketPath); rmErr != nil && !os.IsNotExist(rmErr) {
		return fmt.Errorf("remove stale socket %s: %w", socketPath, rmErr)
	}
	return nil
}

func (s *Server) handleConn(ctx context.Context, conn net.Conn) {
	defer conn.Close()
	reader := bufio.NewReader(conn)
	writer := bufio.NewWriter(conn)

	for {
		line, err := reader.ReadBytes('\n')
		if len(line) > 0 {
			resp := s.dispatchLine(ctx, line)
			encoded, mErr := json.Marshal(resp)
			if mErr == nil {
				encoded = append(encoded, '\n')
				_, _ = writer.Write(encoded)
				_ = writer.Flush()
			}
		}
		if err != nil {
			if err != io.EOF {
				return
			}
			return
		}
	}
}

func (s *Server) dispatchLine(ctx context.Context, line []byte) Response {
	var req Request
	if err := json.Unmarshal(line, &req); err != nil {
		return errResponse("", fmt.Sprintf("invalid json: %v", err))
	}

	switch req.Op {
	case "complete":
		s.requests.Add(1)
		cResp, err := s.engine.Complete(ctx, core.CompletionRequest{
			ID:              req.ID,
			Prefix:          req.Prefix,
			AppBundleID:     req.AppBundleID,
			MaxTokens:       req.MaxTokens,
			FieldLabel:      req.FieldLabel,
			Placeholder:     req.Placeholder,
			WindowTitle:     req.WindowTitle,
			OCRContext:      req.OCRContext,
			ActivityContext: req.ActivityContext,
			RequestedAt:     time.Now(),
		})
		if err != nil {
			return errResponse(req.ID, err.Error())
		}
		sug := cResp.Suggestion
		comp := cResp.Suggestion
		lat := cResp.LatencyMs
		exceeded := cResp.BudgetExceeded
		return Response{
			ID:             req.ID,
			OK:             true,
			Error:          nil,
			Suggestion:     &sug,
			Completion:     &comp,
			LatencyMs:      &lat,
			BudgetExceeded: &exceeded,
			AdapterVersion: cResp.AdapterVersion,
			Engine:         cResp.Engine,
		}

	case "accept":
		if s.wal == nil {
			return errResponse(req.ID, "wal store unavailable")
		}
		delta, err := s.wal.Append(req.ID, req.Prefix, req.Completion, req.AppBundleID, time.Now().UnixMilli())
		if err != nil {
			return errResponse(req.ID, err.Error())
		}
		s.engine.LearnAccepted(delta.PrefixContext, delta.AcceptedCompletion, delta.AppBundleID)
		rec := true
		cur := delta.Seq
		return Response{
			ID:        req.ID,
			OK:        true,
			Error:     nil,
			Recorded:  &rec,
			WALCursor: &cur,
		}

	case "reject":
		if s.wal == nil {
			return errResponse(req.ID, "wal store unavailable")
		}
		delta, err := s.wal.AppendFeedback(req.ID, "reject", req.Prefix, "", req.Completion, req.Reason, req.AppBundleID, time.Now().UnixMilli())
		if err != nil {
			return errResponse(req.ID, err.Error())
		}
		s.engine.LearnRejected(delta.PrefixContext, delta.RejectedCompletion, delta.RejectReason, delta.AppBundleID)
		rec := true
		cur := delta.Seq
		return Response{
			ID:        req.ID,
			OK:        true,
			Error:     nil,
			Recorded:  &rec,
			WALCursor: &cur,
		}

	case "observe":
		if s.wal == nil {
			return errResponse(req.ID, "wal store unavailable")
		}
		delta, err := s.wal.AppendFeedback(req.ID, "observe", req.Text, "", "", "", req.AppBundleID, time.Now().UnixMilli())
		if err != nil {
			return errResponse(req.ID, err.Error())
		}
		s.engine.ObserveTypedText(delta.PrefixContext, delta.AppBundleID)
		rec := true
		cur := delta.Seq
		return Response{
			ID:        req.ID,
			OK:        true,
			Error:     nil,
			Recorded:  &rec,
			WALCursor: &cur,
		}

	case "health", "status":
		meta := s.engine.ActiveAdapter()
		var entries, cursor int64
		if s.wal != nil {
			entries = s.wal.EntryCount()
			cursor = s.wal.Cursor()
		}
		reqs := s.requests.Load()
		uptime := time.Since(s.startedAt).Milliseconds()
		sz := meta.SizeBytes
		return Response{
			ID:               req.ID,
			OK:               true,
			Error:            nil,
			Status:           "ok",
			AdapterVersion:   meta.Version,
			AdapterSHA256:    meta.SHA256,
			AdapterSizeBytes: &sz,
			Engine:           s.engineName,
			Role:             s.role,
			WALEntries:       &entries,
			WALCursor:        &cursor,
			RequestsServed:   &reqs,
			UptimeMs:         &uptime,
		}

	case "swap_adapter":
		if req.HubURL == "" {
			return errResponse(req.ID, "hub_url is required for swap_adapter")
		}
		meta, swapped, err := s.p2pClient.PullAndHotSwap(ctx, req.HubURL, s.engine)
		if err != nil {
			return errResponse(req.ID, err.Error())
		}
		return Response{
			ID:             req.ID,
			OK:             true,
			Error:          nil,
			AdapterVersion: meta.Version,
			AdapterSHA256:  meta.SHA256,
			Swapped:        &swapped,
		}

	default:
		return errResponse(req.ID, fmt.Sprintf("unsupported op: %q", req.Op))
	}
}

func errResponse(id, msg string) Response {
	return Response{
		ID:    id,
		OK:    false,
		Error: &msg,
	}
}

package ipc

import (
	"bufio"
	"context"
	"encoding/json"
	"fmt"
	"net"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/cmp/exp-autocomplete-mesh/daemon/internal/inference"
	"github.com/cmp/exp-autocomplete-mesh/daemon/internal/store"
)

func sendNDJSON(t *testing.T, sockPath string, req Request) Response {
	t.Helper()
	conn, err := net.DialTimeout("unix", sockPath, time.Second)
	if err != nil {
		t.Fatalf("dial unix %s: %v", sockPath, err)
	}
	defer conn.Close()

	b, _ := json.Marshal(req)
	b = append(b, '\n')
	if _, err := conn.Write(b); err != nil {
		t.Fatalf("write request: %v", err)
	}

	line, err := bufio.NewReader(conn).ReadBytes('\n')
	if err != nil {
		t.Fatalf("read response: %v", err)
	}
	var resp Response
	if err := json.Unmarshal(line, &resp); err != nil {
		t.Fatalf("unmarshal response %q: %v", string(line), err)
	}
	return resp
}

func TestIPCOpsAndRoundTripLatency(t *testing.T) {
	dir := t.TempDir()
	sockPath := filepath.Join(dir, "test.sock")

	wal, err := store.OpenWALStore(dir)
	if err != nil {
		t.Fatalf("open wal: %v", err)
	}
	defer wal.Close()

	eng := inference.NewLocalFastEngine(nil)
	srv := NewServer(sockPath, eng, wal, nil, "desktop", "local-fast")

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	if err := srv.Start(ctx); err != nil {
		t.Fatalf("start ipc server: %v", err)
	}
	defer srv.Close()

	// 1. Health
	h := sendNDJSON(t, sockPath, Request{ID: "h1", Op: "health"})
	if !h.OK || h.Status != "ok" || h.Error != nil {
		t.Fatalf("unexpected health response: %+v", h)
	}

	// 2. Complete (< 60ms spec budget under -race; warm up connection/scheduler first)
	_ = sendNDJSON(t, sockPath, Request{
		ID:          "c0",
		Op:          "complete",
		Prefix:      "if err != nil",
		AppBundleID: "com.apple.dt.Xcode",
		MaxTokens:   32,
	})
	start := time.Now()
	c := sendNDJSON(t, sockPath, Request{
		ID:          "c1",
		Op:          "complete",
		Prefix:      "if err != nil",
		AppBundleID: "com.apple.dt.Xcode",
		MaxTokens:   32,
	})
	rtt := time.Since(start)
	if !c.OK || c.Suggestion == nil || *c.Suggestion == "" {
		t.Fatalf("unexpected complete response: %+v", c)
	}
	if rtt > 60*time.Millisecond {
		t.Fatalf("IPC complete round-trip took %v, expected < 60ms", rtt)
	}
	t.Logf("Unix socket IPC complete round-trip: %v", rtt)

	// 3. Accept with PII -> redacted in WAL
	a := sendNDJSON(t, sockPath, Request{
		ID:          "a1",
		Op:          "accept",
		Prefix:      "Bearer secret_token_xyz user@example.com",
		Completion:  "sk-proj-secret12345678",
		AppBundleID: "com.apple.dt.Xcode",
	})
	if !a.OK || a.Recorded == nil || !*a.Recorded {
		t.Fatalf("unexpected accept response: %+v", a)
	}

	walBytes, err := os.ReadFile(filepath.Join(dir, "deltas.wal.jsonl"))
	if err != nil {
		t.Fatalf("read wal: %v", err)
	}
	if strings.Contains(string(walBytes), "secret_token_xyz") || strings.Contains(string(walBytes), "user@example.com") {
		t.Fatalf("PII leaked to WAL: %s", string(walBytes))
	}

	// 4. Status
	st := sendNDJSON(t, sockPath, Request{ID: "s1", Op: "status"})
	if !st.OK || st.WALEntries == nil || *st.WALEntries != 1 {
		t.Fatalf("unexpected status response: %+v", st)
	}

	// 5. Accept custom phrase -> immediate online learning in complete
	aLearn := sendNDJSON(t, sockPath, Request{
		ID:          "a2",
		Op:          "accept",
		Prefix:      "custom mesh greeting: ",
		Completion:  "hello from sovereign daemon!",
		AppBundleID: "com.apple.Notes",
	})
	if !aLearn.OK || aLearn.Recorded == nil || !*aLearn.Recorded {
		t.Fatalf("unexpected accept learn response: %+v", aLearn)
	}
	cLearn := sendNDJSON(t, sockPath, Request{
		ID:          "c2",
		Op:          "complete",
		Prefix:      "custom mesh greeting: ",
		AppBundleID: "com.apple.Notes",
		MaxTokens:   32,
	})
	if !cLearn.OK || cLearn.Suggestion == nil || *cLearn.Suggestion != "hello from sovereign daemon!" {
		t.Fatalf("expected online-learned completion, got %+v", cLearn)
	}

	// 6. Reject suppresses suggestion & logs PII-redacted feedback to WAL
	rReject := sendNDJSON(t, sockPath, Request{
		ID:          "r1",
		Op:          "reject",
		Prefix:      "custom mesh greeting: ",
		Completion:  "hello from sovereign daemon! secret@example.com",
		Reason:      "escape",
		AppBundleID: "com.apple.Notes",
	})
	if !rReject.OK || rReject.Recorded == nil || !*rReject.Recorded {
		t.Fatalf("unexpected reject response: %+v", rReject)
	}
	rExact := sendNDJSON(t, sockPath, Request{
		ID:          "r2",
		Op:          "reject",
		Prefix:      "custom mesh greeting: ",
		Completion:  "hello from sovereign daemon!",
		Reason:      "override",
		AppBundleID: "com.apple.Notes",
	})
	if !rExact.OK {
		t.Fatalf("unexpected second reject response: %+v", rExact)
	}
	cAfterReject := sendNDJSON(t, sockPath, Request{
		ID:          "c3",
		Op:          "complete",
		Prefix:      "custom mesh greeting: ",
		AppBundleID: "com.apple.Notes",
		MaxTokens:   32,
	})
	if !cAfterReject.OK || cAfterReject.Suggestion == nil || *cAfterReject.Suggestion != "" {
		t.Fatalf("expected rejected completion to be suppressed, got %+v", cAfterReject)
	}

	// 7. Observe manually completed sentence promotes into personal cache after 2 occurrences
	for i := 1; i <= 2; i++ {
		o := sendNDJSON(t, sockPath, Request{
			ID:          fmt.Sprintf("o%d", i),
			Op:          "observe",
			Text:        "Shipping local-first tiny transformer pipeline now.",
			AppBundleID: "com.apple.Notes",
		})
		if !o.OK || o.Recorded == nil || !*o.Recorded {
			t.Fatalf("unexpected observe response: %+v", o)
		}
	}
	cObs := sendNDJSON(t, sockPath, Request{
		ID:          "c4",
		Op:          "complete",
		Prefix:      "Shipping local-first tiny ",
		AppBundleID: "com.apple.Notes",
		MaxTokens:   32,
	})
	if !cObs.OK || cObs.Suggestion == nil || *cObs.Suggestion != "transformer pipeline now." {
		t.Fatalf("expected observed sentence completion, got %+v", cObs)
	}

	walBytesAfter, err := os.ReadFile(filepath.Join(dir, "deltas.wal.jsonl"))
	if err != nil {
		t.Fatalf("read wal after reject/observe: %v", err)
	}
	if strings.Contains(string(walBytesAfter), "secret@example.com") {
		t.Fatalf("PII leaked to WAL on reject: %s", string(walBytesAfter))
	}
}

func TestStaleSocketRecoveryAndLiveDaemonProtection(t *testing.T) {
	dir, err := os.MkdirTemp("/tmp", "ipc-stale-*")
	if err != nil {
		t.Fatalf("mkdirtemp: %v", err)
	}
	t.Cleanup(func() { _ = os.RemoveAll(dir) })
	sockPath := filepath.Join(dir, "stale.sock")

	// Create a stale socket file by binding and closing without removing, or creating a dummy socket
	ln, err := net.Listen("unix", sockPath)
	if err != nil {
		t.Fatalf("create dummy unix socket: %v", err)
	}
	// Close the underlying fd via syscall/listener without unlinking if possible, or write a stale file:
	_ = ln.Close()
	if err := os.WriteFile(sockPath, []byte("stale"), 0o600); err != nil {
		t.Fatalf("write stale socket marker: %v", err)
	}

	eng := inference.NewLocalFastEngine(nil)
	srv1 := NewServer(sockPath, eng, nil, nil, "desktop", "local-fast")
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	// Should recover from stale socket and start cleanly
	if err := srv1.Start(ctx); err != nil {
		t.Fatalf("expected stale socket recovery to succeed, got: %v", err)
	}
	defer srv1.Close()

	// Second server on the same live socket MUST refuse to clobber it
	srv2 := NewServer(sockPath, eng, nil, nil, "desktop", "local-fast")
	if err := srv2.Start(ctx); err == nil {
		_ = srv2.Close()
		t.Fatalf("expected second server to refuse clobbering live socket")
	} else if !strings.Contains(err.Error(), fmt.Sprintf("live daemon already listening on %s", sockPath)) {
		t.Fatalf("unexpected error: %v", err)
	}
}

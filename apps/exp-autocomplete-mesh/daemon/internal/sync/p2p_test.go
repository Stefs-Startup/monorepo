package syncmesh

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/cmp/exp-autocomplete-mesh/daemon/internal/core"
	"github.com/cmp/exp-autocomplete-mesh/daemon/internal/inference"
	"github.com/cmp/exp-autocomplete-mesh/daemon/internal/store"
)

func TestP2P20MBChunkedSyncPerformanceAndHotSwap(t *testing.T) {
	// Build a 20MB adapter payload on the hub
	const twentyMB = 20 * 1024 * 1024
	blob := make([]byte, twentyMB)
	for i := range blob {
		blob[i] = byte(i % 251)
	}
	hubSnap := &core.AdapterSnapshot{
		Meta: core.AdapterMeta{
			Version:     "v2.0.0-20mb",
			SHA256:      core.ComputeSHA256(blob),
			SizeBytes:   int64(len(blob)),
			CreatedAtMs: time.Now().UnixMilli(),
		},
		Entries: core.DefaultBaseEntries(),
		RawBlob: blob,
	}

	hubEngine := inference.NewLocalFastEngine(hubSnap)
	hubServer := NewP2PServer(hubEngine, nil)
	ts := httptest.NewServer(hubServer.Handler())
	defer ts.Close()

	desktopEngine := inference.NewLocalFastEngine(nil)
	client := NewP2PClient(5 * time.Second)

	start := time.Now()
	meta, swapped, err := client.PullAndHotSwap(context.Background(), ts.URL, desktopEngine)
	elapsed := time.Since(start)

	if err != nil {
		t.Fatalf("PullAndHotSwap failed: %v", err)
	}
	if !swapped {
		t.Fatalf("expected swapped=true")
	}
	if meta.SHA256 != hubSnap.Meta.SHA256 {
		t.Fatalf("sha256 mismatch after sync")
	}
	if desktopEngine.ActiveAdapter().Version != "v2.0.0-20mb" {
		t.Fatalf("expected v2.0.0-20mb, got %s", desktopEngine.ActiveAdapter().Version)
	}
	if elapsed > 500*time.Millisecond {
		t.Fatalf("20MB chunked sync took %v, exceeding 500ms budget", elapsed)
	}
	t.Logf("20MB chunked adapter P2P sync + SHA-256 verify + atomic swap completed in %v", elapsed)

	// Second pull should be a no-op (swapped=false) because SHA-256 matches
	_, swappedAgain, err := client.PullAndHotSwap(context.Background(), ts.URL, desktopEngine)
	if err != nil {
		t.Fatalf("second PullAndHotSwap failed: %v", err)
	}
	if swappedAgain {
		t.Fatalf("expected swapped=false when SHA-256 matches")
	}
}

func TestP2PRejectsSHA256Mismatch(t *testing.T) {
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/v1/manifest":
			_ = json.NewEncoder(w).Encode(core.AdapterMeta{
				Version:   "v9.9.9-bad",
				SHA256:    "0000000000000000000000000000000000000000000000000000000000000000",
				SizeBytes: 5,
			})
		case "/v1/adapter/chunked":
			_, _ = w.Write([]byte("hello"))
		}
	}))
	defer ts.Close()

	eng := inference.NewLocalFastEngine(nil)
	client := NewP2PClient(2 * time.Second)
	_, _, err := client.PullAndHotSwap(context.Background(), ts.URL, eng)
	if err == nil {
		t.Fatalf("expected SHA-256 mismatch error")
	}
}

func TestP2PTelemetryDeltaPushAndPull(t *testing.T) {
	desktopWAL, err := store.OpenWALStore(t.TempDir())
	if err != nil {
		t.Fatalf("open desktop wal: %v", err)
	}
	defer desktopWAL.Close()

	hubWAL, err := store.OpenWALStore(t.TempDir())
	if err != nil {
		t.Fatalf("open hub wal: %v", err)
	}
	defer hubWAL.Close()

	_, _ = desktopWAL.Append("d1", "Bearer secret_abc", "ok", "com.apple.dt.Xcode", 1000)

	hubEngine := inference.NewLocalFastEngine(nil)
	hubSrv := httptest.NewServer(NewP2PServer(hubEngine, hubWAL).Handler())
	defer hubSrv.Close()

	client := NewP2PClient(2 * time.Second)
	pushed, err := client.PushTelemetry(context.Background(), hubSrv.URL, desktopWAL)
	if err != nil {
		t.Fatalf("push telemetry: %v", err)
	}
	if pushed != 1 {
		t.Fatalf("expected 1 pushed delta, got %d", pushed)
	}
	if desktopWAL.Cursor() != 1 {
		t.Fatalf("expected desktop cursor 1, got %d", desktopWAL.Cursor())
	}

	// Verify hub WAL has the delta
	resp, err := http.Get(hubSrv.URL + "/v1/telemetry/delta?since=0")
	if err != nil {
		t.Fatalf("get telemetry: %v", err)
	}
	defer resp.Body.Close()
	var body struct {
		Deltas []core.TelemetryDelta `json:"deltas"`
		Cursor int64                 `json:"cursor"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&body); err != nil {
		t.Fatalf("decode telemetry: %v", err)
	}
	if len(body.Deltas) != 1 || body.Cursor != 1 {
		t.Fatalf("unexpected hub telemetry response: %+v", body)
	}
}

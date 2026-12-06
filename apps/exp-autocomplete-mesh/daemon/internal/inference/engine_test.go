package inference

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/cmp/exp-autocomplete-mesh/daemon/internal/core"
)

func TestConcurrentCompletionsDuringAtomicHotSwaps(t *testing.T) {
	eng := NewLocalFastEngine(nil)

	const readers = 120
	const iterationsPerReader = 50
	const swaps = 10

	var wg sync.WaitGroup
	var errCount atomic.Int64
	var emptyCount atomic.Int64
	stop := make(chan struct{})

	// Launch 120 concurrent completion goroutines
	for i := 0; i < readers; i++ {
		wg.Add(1)
		go func(workerID int) {
			defer wg.Done()
			for j := 0; j < iterationsPerReader; j++ {
				select {
				case <-stop:
					return
				default:
				}
				resp, err := eng.Complete(context.Background(), core.CompletionRequest{
					ID:          fmt.Sprintf("w%d-%d", workerID, j),
					Prefix:      "if err != nil",
					RequestedAt: time.Now(),
				})
				if err != nil {
					errCount.Add(1)
					continue
				}
				if resp.Suggestion == "" {
					emptyCount.Add(1)
				}
			}
		}(i)
	}

	// Execute 10 back-to-back atomic adapter hot-swaps concurrently
	for s := 1; s <= swaps; s++ {
		entries := append(core.DefaultBaseEntries(), core.AdapterWeightEntry{
			Prefix:     "if err != nil",
			Completion: fmt.Sprintf(" {\n\treturn fmt.Errorf(\"swap-v%d: %%w\", err)\n}", s),
			Weight:     10.0,
		})
		raw, _ := json.Marshal(entries)
		snap := &core.AdapterSnapshot{
			Meta: core.AdapterMeta{
				Version:     fmt.Sprintf("v1.0.%d", s),
				SHA256:      core.ComputeSHA256(raw),
				SizeBytes:   int64(len(raw)),
				CreatedAtMs: time.Now().UnixMilli(),
			},
			Entries: entries,
			RawBlob: raw,
		}
		if err := eng.HotSwapAdapter(snap); err != nil {
			t.Fatalf("hot-swap %d failed: %v", s, err)
		}
		time.Sleep(500 * time.Microsecond)
	}

	close(stop)
	wg.Wait()

	if errCount.Load() != 0 {
		t.Fatalf("expected 0 dropped/errored completions, got %d", errCount.Load())
	}
	if emptyCount.Load() != 0 {
		t.Fatalf("expected 0 empty completions, got %d", emptyCount.Load())
	}
	if got := eng.ActiveAdapter().Version; got != "v1.0.10" {
		t.Fatalf("expected final adapter version v1.0.10, got %s", got)
	}
}

func TestOllamaFallbackOnTimeoutAndError(t *testing.T) {
	// 1. Slow server -> timeout -> automatic fallback to LocalFastEngine
	slowSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		time.Sleep(80 * time.Millisecond)
		_ = json.NewEncoder(w).Encode(ollamaGenerateResp{Response: "too-late"})
	}))
	defer slowSrv.Close()

	eng := NewOllamaEngine(nil, slowSrv.URL, "qwen2.5-coder:1.5b", 15*time.Millisecond)
	resp, err := eng.Complete(context.Background(), core.CompletionRequest{
		ID:          "fallback-1",
		Prefix:      "if err != nil",
		RequestedAt: time.Now(),
	})
	if err != nil {
		t.Fatalf("expected fallback to succeed, got %v", err)
	}
	if resp.Engine != "local-fast" {
		t.Fatalf("expected fallback engine local-fast, got %s", resp.Engine)
	}
	if resp.Suggestion == "" {
		t.Fatalf("expected non-empty fallback suggestion")
	}

	// 2. Fast healthy Ollama server -> uses Ollama response
	fastSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewEncoder(w).Encode(ollamaGenerateResp{Response: " {\n\treturn nil\n}"})
	}))
	defer fastSrv.Close()

	engFast := NewOllamaEngine(nil, fastSrv.URL, "qwen2.5-coder:1.5b", 200*time.Millisecond)
	respFast, err := engFast.Complete(context.Background(), core.CompletionRequest{
		ID:          "ollama-1",
		Prefix:      "if err != nil",
		RequestedAt: time.Now(),
	})
	if err != nil {
		t.Fatalf("expected ollama to succeed, got %v", err)
	}
	if respFast.Engine != "ollama:qwen2.5-coder:1.5b" {
		t.Fatalf("expected ollama engine, got %s", respFast.Engine)
	}

	// 3. Low-confidence logprobs -> abstains cleanly ("") without fallback boilerplate
	lowConfSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewEncoder(w).Encode(ollamaGenerateResp{
			Response: " 2018 random guess",
			Logprobs: []core.TokenLogprob{
				{Token: " 2018", Logprob: -3.10},
				{Token: " random", Logprob: -2.40},
			},
		})
	}))
	defer lowConfSrv.Close()

	engAbstain := NewOllamaEngine(nil, lowConfSrv.URL, "smollm2:135m", 200*time.Millisecond)
	respAbstain, err := engAbstain.Complete(context.Background(), core.CompletionRequest{
		ID:          "abstain-1",
		Prefix:      "I think we should ship the ",
		RequestedAt: time.Now(),
	})
	if err != nil {
		t.Fatalf("expected abstain to succeed without error, got %v", err)
	}
	if respAbstain.Suggestion != "" {
		t.Fatalf("expected empty abstention on low confidence, got %q", respAbstain.Suggestion)
	}
}

func TestOnlineLearningAndWALReplay(t *testing.T) {
	eng := NewLocalFastEngine(nil)

	// Before learning, custom phrase returns empty
	before, err := eng.Complete(context.Background(), core.CompletionRequest{
		ID:          "learn-before",
		Prefix:      "deploying sovereign mesh to ",
		AppBundleID: "com.apple.Terminal",
	})
	if err != nil {
		t.Fatalf("complete before: %v", err)
	}
	if before.Suggestion != "" {
		t.Fatalf("expected empty suggestion before learning, got %q", before.Suggestion)
	}

	// Learn accepted phrase
	eng.LearnAccepted("deploying sovereign mesh to ", "production cluster via Tailscale", "com.apple.Terminal")

	after, err := eng.Complete(context.Background(), core.CompletionRequest{
		ID:          "learn-after",
		Prefix:      "deploying sovereign mesh to ",
		AppBundleID: "com.apple.Terminal",
	})
	if err != nil {
		t.Fatalf("complete after: %v", err)
	}
	if after.Suggestion != "production cluster via Tailscale" {
		t.Fatalf("expected learned suggestion, got %q", after.Suggestion)
	}

	// Simulate restart with WAL replay
	engRestarted := NewLocalFastEngine(nil)
	engRestarted.ReplayWAL([]core.TelemetryDelta{
		{
			Seq:                1,
			ID:                 "wal-1",
			PrefixContext:      "deploying sovereign mesh to ",
			AcceptedCompletion: "production cluster via Tailscale",
			AppBundleID:        "com.apple.Terminal",
			TimestampMs:        1700000000000,
		},
	})
	replayed, err := engRestarted.Complete(context.Background(), core.CompletionRequest{
		ID:          "learn-replayed",
		Prefix:      "deploying sovereign mesh to ",
		AppBundleID: "com.apple.Terminal",
	})
	if err != nil {
		t.Fatalf("complete replayed: %v", err)
	}
	if replayed.Suggestion != "production cluster via Tailscale" {
		t.Fatalf("expected replayed suggestion, got %q", replayed.Suggestion)
	}

	// Reject immediately suppresses that exact (prefix, suggestion)
	eng.LearnRejected("deploying sovereign mesh to ", "production cluster via Tailscale", "escape", "com.apple.Terminal")
	suppressed, err := eng.Complete(context.Background(), core.CompletionRequest{
		ID:          "learn-suppressed",
		Prefix:      "deploying sovereign mesh to ",
		AppBundleID: "com.apple.Terminal",
	})
	if err != nil {
		t.Fatalf("complete after reject: %v", err)
	}
	if suppressed.Suggestion != "" {
		t.Fatalf("expected suppressed suggestion after LearnRejected, got %q", suppressed.Suggestion)
	}

	// Passive manual observation promotes after 2 occurrences and replays across restarts
	eng.ObserveTypedText("Checking Kubernetes pod status in production cluster.", "com.apple.Terminal")
	eng.ObserveTypedText("Checking Kubernetes pod status in production cluster.", "com.apple.Terminal")
	obsResp, err := eng.Complete(context.Background(), core.CompletionRequest{
		ID:          "observe-after",
		Prefix:      "Checking Kubernetes pod ",
		AppBundleID: "com.apple.Terminal",
	})
	if err != nil {
		t.Fatalf("complete observed: %v", err)
	}
	if obsResp.Suggestion != "status in production cluster." {
		t.Fatalf("expected observed phrase completion, got %q", obsResp.Suggestion)
	}
}

func TestOllamaConditionedWithOCRProseAndRejectSuppression(t *testing.T) {
	var capturedPrompt string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body ollamaGenerateReq
		_ = json.NewDecoder(r.Body).Decode(&body)
		capturedPrompt = body.Prompt
		_ = json.NewEncoder(w).Encode(ollamaGenerateResp{
			Response: " tomorrow morning.",
			Logprobs: []core.TokenLogprob{
				{Token: " tomorrow", Logprob: -0.4},
				{Token: " morning.", Logprob: -0.3},
			},
		})
	}))
	defer srv.Close()

	eng := NewOllamaEngine(nil, srv.URL, "smollm2:135m", 200*time.Millisecond)
	resp, err := eng.Complete(context.Background(), core.CompletionRequest{
		ID:          "ocr-prose-1",
		Prefix:      "Let us sync ",
		OCRContext:  "Reply | Can we review the rollout timeline this week?",
		AppBundleID: "com.google.Chrome",
	})
	if err != nil {
		t.Fatalf("complete with ocr: %v", err)
	}
	if resp.Suggestion != "tomorrow morning." {
		t.Fatalf("expected tomorrow morning., got %q", resp.Suggestion)
	}
	expectedPrompt := "Can we review the rollout timeline this week?\n\nLet us sync"
	if capturedPrompt != expectedPrompt {
		t.Fatalf("expected natural prose conditioned prompt %q, got %q", expectedPrompt, capturedPrompt)
	}

	// Rejecting the suggestion must suppress it on the very next call
	eng.LearnRejected("Let us sync ", "tomorrow morning.", "escape", "com.google.Chrome")
	resp2, err := eng.Complete(context.Background(), core.CompletionRequest{
		ID:          "ocr-prose-2",
		Prefix:      "Let us sync ",
		OCRContext:  "Reply | Can we review the rollout timeline this week?",
		AppBundleID: "com.google.Chrome",
	})
	if err != nil {
		t.Fatalf("complete after reject: %v", err)
	}
	if resp2.Suggestion != "" {
		t.Fatalf("expected rejected completion to be suppressed, got %q", resp2.Suggestion)
	}
}

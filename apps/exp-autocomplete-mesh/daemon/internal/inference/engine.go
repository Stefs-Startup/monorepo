package inference

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/cmp/exp-autocomplete-mesh/daemon/internal/core"
)

// Engine defines the inference contract for completion and lock-free adapter hot-swapping.
type Engine interface {
	Complete(ctx context.Context, req core.CompletionRequest) (core.CompletionResponse, error)
	HotSwapAdapter(snapshot *core.AdapterSnapshot) error
	LearnAccepted(prefix, completion, appBundleID string)
	LearnRejected(prefix, rejectedCompletion, reason, appBundleID string)
	ObserveTypedText(text, appBundleID string)
	ReplayWAL(deltas []core.TelemetryDelta)
	ActiveAdapter() core.AdapterMeta
	ActiveSnapshot() *core.AdapterSnapshot
}

// LocalFastEngine is a lock-free, sub-2ms completion engine backed by atomic.Pointer.
type LocalFastEngine struct {
	snapshot        atomic.Pointer[core.AdapterSnapshot]
	swapMu          sync.Mutex // serializes writers (HotSwapAdapter/LearnAccepted) without blocking readers
	budgetMs        float64
	profileProvider func() *core.PersonalProfile
	feedback        *core.FeedbackTracker
}

// SetProfileProvider attaches an optional local PersonalProfile provider for form-field completion.
func (e *LocalFastEngine) SetProfileProvider(fn func() *core.PersonalProfile) {
	e.swapMu.Lock()
	e.profileProvider = fn
	e.swapMu.Unlock()
}

// NewLocalFastEngine initializes a LocalFastEngine with an optional initial snapshot.
func NewLocalFastEngine(initial *core.AdapterSnapshot) *LocalFastEngine {
	if initial == nil {
		initial = core.NewBaseSnapshot()
	}
	e := &LocalFastEngine{
		budgetMs: core.DefaultLatencyBudgetMs,
		feedback: core.NewFeedbackTracker(),
	}
	e.snapshot.Store(initial)
	return e
}

// Complete performs deterministic prefix-trie/LoRA-weight scoring using the current atomic snapshot.
func (e *LocalFastEngine) Complete(ctx context.Context, req core.CompletionRequest) (core.CompletionResponse, error) {
	if err := ctx.Err(); err != nil {
		return core.CompletionResponse{}, err
	}
	start := req.RequestedAt
	if start.IsZero() {
		start = time.Now()
	}

	snap := e.snapshot.Load()
	if snap == nil {
		return core.CompletionResponse{}, fmt.Errorf("no active adapter snapshot")
	}

	var suggestion string
	if req.FieldLabel != "" || req.Placeholder != "" || req.OCRContext != "" || req.ActivityContext != "" || req.WindowTitle != "" {
		var profile *core.PersonalProfile
		if e.profileProvider != nil {
			profile = e.profileProvider()
		}
		suggestion = core.MatchFieldAndActivityCompletion(profile, req)
	}
	if suggestion == "" {
		suggestion = core.ScoreCompletion(snap, req.Prefix, req.AppBundleID, req.MaxTokens)
	}
	if suggestion != "" && e.feedback != nil && e.feedback.IsSuppressed(req.Prefix, suggestion, req.AppBundleID, time.Now()) {
		suggestion = ""
	}
	latencyMs, exceeded := core.EvaluateLatencyBudget(start, time.Now(), e.budgetMs)

	return core.CompletionResponse{
		ID:             req.ID,
		Suggestion:     suggestion,
		LatencyMs:      latencyMs,
		AdapterVersion: snap.Meta.Version,
		Engine:         "local-fast",
		BudgetExceeded: exceeded,
	}, nil
}

// HotSwapAdapter atomically replaces the active adapter snapshot with zero lock contention for readers.
func (e *LocalFastEngine) HotSwapAdapter(snapshot *core.AdapterSnapshot) error {
	if snapshot == nil {
		return fmt.Errorf("cannot hot-swap nil adapter snapshot")
	}
	if len(snapshot.RawBlob) > 0 && snapshot.Meta.SHA256 != "" {
		if err := core.VerifyManifest(snapshot.Meta, snapshot.RawBlob); err != nil {
			return fmt.Errorf("hot-swap manifest verification failed: %w", err)
		}
	}
	e.swapMu.Lock()
	e.snapshot.Store(snapshot)
	e.swapMu.Unlock()
	return nil
}

// LearnAccepted merges an accepted (prefix, completion, appBundleID) into the active snapshot.
func (e *LocalFastEngine) LearnAccepted(prefix, completion, appBundleID string) {
	if e.feedback != nil {
		e.feedback.RecordAccept(appBundleID)
	}
	e.swapMu.Lock()
	defer e.swapMu.Unlock()
	cur := e.snapshot.Load()
	next := core.LearnFromDelta(cur, prefix, completion, appBundleID)
	e.snapshot.Store(next)
}

// LearnRejected records a cancelled or overridden completion so it is suppressed in cooldown
// and down-weighted in the active snapshot.
func (e *LocalFastEngine) LearnRejected(prefix, rejectedCompletion, reason, appBundleID string) {
	if e.feedback != nil {
		e.feedback.RecordReject(prefix, rejectedCompletion, reason, appBundleID, time.Now())
	}
	e.swapMu.Lock()
	defer e.swapMu.Unlock()
	cur := e.snapshot.Load()
	next := core.PenalizeRejected(cur, prefix, rejectedCompletion, appBundleID)
	e.snapshot.Store(next)
}

// ObserveTypedText ingests a manually completed sentence (already PII-redacted on persist)
// into the dynamic phrase cache.
func (e *LocalFastEngine) ObserveTypedText(text, appBundleID string) {
	e.swapMu.Lock()
	defer e.swapMu.Unlock()
	cur := e.snapshot.Load()
	next := core.LearnFromObservedText(cur, text, appBundleID)
	e.snapshot.Store(next)
}

// ReplayWAL applies persisted telemetry deltas into the active snapshot on startup.
func (e *LocalFastEngine) ReplayWAL(deltas []core.TelemetryDelta) {
	if len(deltas) == 0 {
		return
	}
	e.swapMu.Lock()
	defer e.swapMu.Unlock()
	cur := e.snapshot.Load()
	for _, d := range deltas {
		switch d.EventType {
		case "reject":
			if e.feedback != nil {
				e.feedback.RecordReject(d.PrefixContext, d.RejectedCompletion, d.RejectReason, d.AppBundleID, time.UnixMilli(d.TimestampMs))
			}
			cur = core.PenalizeRejected(cur, d.PrefixContext, d.RejectedCompletion, d.AppBundleID)
		case "observe":
			cur = core.LearnFromObservedText(cur, d.PrefixContext, d.AppBundleID)
		default:
			if e.feedback != nil {
				e.feedback.RecordAccept(d.AppBundleID)
			}
			cur = core.LearnFromDelta(cur, d.PrefixContext, d.AcceptedCompletion, d.AppBundleID)
		}
	}
	e.snapshot.Store(cur)
}

// ActiveAdapter returns the metadata of the currently active adapter snapshot.
func (e *LocalFastEngine) ActiveAdapter() core.AdapterMeta {
	snap := e.snapshot.Load()
	if snap == nil {
		return core.AdapterMeta{}
	}
	return snap.Meta
}

// ActiveSnapshot returns the current immutable adapter snapshot pointer.
func (e *LocalFastEngine) ActiveSnapshot() *core.AdapterSnapshot {
	return e.snapshot.Load()
}

// OllamaEngine queries a local Ollama /api/generate endpoint with a strict timeout
// and automatically falls back to LocalFastEngine if Ollama is unavailable, has no model,
// or exceeds the timeout.
type OllamaEngine struct {
	fallback *LocalFastEngine
	client   *http.Client
	baseURL  string
	model    string
	timeout  time.Duration
}

// NewOllamaEngine creates an OllamaEngine wrapping a LocalFastEngine fallback.
func NewOllamaEngine(fallback *LocalFastEngine, baseURL, model string, timeout time.Duration) *OllamaEngine {
	if fallback == nil {
		fallback = NewLocalFastEngine(nil)
	}
	if timeout <= 0 {
		timeout = 250 * time.Millisecond
	}
	return &OllamaEngine{
		fallback: fallback,
		// Explicit Proxy: nil ensures localhost Ollama calls never hit system HTTP proxies.
		client: &http.Client{
			Timeout:   timeout,
			Transport: &http.Transport{Proxy: nil},
		},
		baseURL: strings.TrimRight(baseURL, "/"),
		model:   strings.TrimSpace(model),
		timeout: timeout,
	}
}

type ollamaGenerateReq struct {
	Model     string         `json:"model"`
	Prompt    string         `json:"prompt"`
	Raw       bool           `json:"raw"`
	Stream    bool           `json:"stream"`
	Logprobs  bool           `json:"logprobs,omitempty"`
	KeepAlive string         `json:"keep_alive,omitempty"`
	Options   map[string]any `json:"options,omitempty"`
}

type ollamaGenerateResp struct {
	Response string              `json:"response"`
	Logprobs []core.TokenLogprob `json:"logprobs,omitempty"`
	Error    string              `json:"error,omitempty"`
}

// Complete tries profile/field matches first (<1ms), then queries Ollama with raw inline completion
// within the strict timeout, falling back to LocalFastEngine on any failure.
func (o *OllamaEngine) Complete(ctx context.Context, req core.CompletionRequest) (core.CompletionResponse, error) {
	if o.baseURL == "" || o.model == "" {
		return o.fallback.Complete(ctx, req)
	}
	start := req.RequestedAt
	if start.IsZero() {
		start = time.Now()
	}

	// Fast-path <1ms deterministic field-profile & active-entity matches
	if req.FieldLabel != "" || req.Placeholder != "" || req.OCRContext != "" || req.ActivityContext != "" || req.WindowTitle != "" {
		var profile *core.PersonalProfile
		if o.fallback.profileProvider != nil {
			profile = o.fallback.profileProvider()
		}
		if hit := core.MatchFieldAndActivityCompletion(profile, req); hit != "" {
			if o.fallback.feedback == nil || !o.fallback.feedback.IsSuppressed(req.Prefix, hit, req.AppBundleID, time.Now()) {
				latencyMs, exceeded := core.EvaluateLatencyBudget(start, time.Now(), o.fallback.budgetMs)
				return core.CompletionResponse{
					ID:             req.ID,
					Suggestion:     hit,
					LatencyMs:      latencyMs,
					AdapterVersion: o.fallback.ActiveAdapter().Version,
					Engine:         "local-fast",
					BudgetExceeded: exceeded,
				}, nil
			}
		}
	}

	// Fast-path <1ms deterministic personal dynamic cache (accepted WAL deltas, weight >= 2.4)
	if snap := o.fallback.ActiveSnapshot(); snap != nil {
		if hit := core.ScorePersonalCompletion(snap, req.Prefix, req.AppBundleID, req.MaxTokens, 2.4); hit != "" {
			if o.fallback.feedback == nil || !o.fallback.feedback.IsSuppressed(req.Prefix, hit, req.AppBundleID, time.Now()) {
				latencyMs, exceeded := core.EvaluateLatencyBudget(start, time.Now(), o.fallback.budgetMs)
				return core.CompletionResponse{
					ID:             req.ID,
					Suggestion:     hit,
					LatencyMs:      latencyMs,
					AdapterVersion: snap.Meta.Version,
					Engine:         "local-fast",
					BudgetExceeded: exceeded,
				}, nil
			}
		}
	}

	// Never call Ollama on empty or <3-char inputs (prevents pre-typing hallucinations in empty boxes)
	if len(strings.TrimSpace(req.Prefix)) < 3 {
		if req.FieldLabel == "" && req.Placeholder == "" && req.OCRContext == "" {
			return o.fallback.Complete(ctx, req)
		}
		latencyMs, exceeded := core.EvaluateLatencyBudget(start, time.Now(), o.fallback.budgetMs)
		return core.CompletionResponse{
			ID:             req.ID,
			Suggestion:     "",
			LatencyMs:      latencyMs,
			AdapterVersion: o.fallback.ActiveAdapter().Version,
			Engine:         "ollama:" + o.model,
			BudgetExceeded: exceeded,
		}, nil
	}

	reqCtx, cancel := context.WithTimeout(ctx, o.timeout)
	defer cancel()

	// Strip trailing whitespace before BPE tokenization and prepend clean OCR prose context
	// as natural preceding paragraphs (without code comment markers).
	promptText, hadTrailingSpace := core.BuildConditionedPrompt(req.OCRContext, req.Prefix)

	maxTokens := req.MaxTokens
	if maxTokens <= 0 || maxTokens > 16 {
		maxTokens = 14
	}
	bodyBytes, err := json.Marshal(ollamaGenerateReq{
		Model:     o.model,
		Prompt:    promptText,
		Raw:       true,
		Stream:    false,
		Logprobs:  true,
		KeepAlive: "30m",
		Options: map[string]any{
			"num_predict":    maxTokens,
			"temperature":    0.1,
			"top_p":          0.85,
			"repeat_penalty": 1.15,
			"stop":           []string{"\n", "\r", "<|endoftext|>", "<|im_end|>"},
		},
	})
	if err != nil {
		return o.fallback.Complete(ctx, req)
	}

	httpReq, err := http.NewRequestWithContext(reqCtx, http.MethodPost, o.baseURL+"/api/generate", bytes.NewReader(bodyBytes))
	if err != nil {
		return o.fallback.Complete(ctx, req)
	}
	httpReq.Header.Set("Content-Type", "application/json")

	resp, err := o.client.Do(httpReq)
	if err != nil {
		return o.fallback.Complete(ctx, req)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		_, _ = io.Copy(io.Discard, resp.Body)
		return o.fallback.Complete(ctx, req)
	}

	var parsed ollamaGenerateResp
	if err := json.NewDecoder(io.LimitReader(resp.Body, 1<<20)).Decode(&parsed); err != nil {
		return o.fallback.Complete(ctx, req)
	}
	if parsed.Error != "" {
		return o.fallback.Complete(ctx, req)
	}

	var cleaned string
	if len(parsed.Logprobs) > 0 {
		confCfg := core.DefaultConfidenceConfig()
		if o.fallback.feedback != nil {
			confCfg = o.fallback.feedback.AdjustedConfidenceConfig(confCfg, req.AppBundleID)
		}
		filtered, _, accepted := core.FilterByConfidence(
			parsed.Logprobs,
			req.Prefix,
			hadTrailingSpace,
			confCfg,
		)
		if !accepted {
			// Abstain silently when transformer confidence is below threshold (Smart Compose gating)
			latencyMs, exceeded := core.EvaluateLatencyBudget(start, time.Now(), o.fallback.budgetMs)
			return core.CompletionResponse{
				ID:             req.ID,
				Suggestion:     "",
				LatencyMs:      latencyMs,
				AdapterVersion: o.fallback.ActiveAdapter().Version,
				Engine:         "ollama:" + o.model,
				BudgetExceeded: exceeded,
			}, nil
		}
		cleaned = filtered
	} else {
		cleaned = cleanInlineSuggestion(parsed.Response, req.Prefix)
		if cleaned == "" {
			return o.fallback.Complete(ctx, req)
		}
	}

	if cleaned != "" && o.fallback.feedback != nil && o.fallback.feedback.IsSuppressed(req.Prefix, cleaned, req.AppBundleID, time.Now()) {
		cleaned = ""
	}

	latencyMs, exceeded := core.EvaluateLatencyBudget(start, time.Now(), o.fallback.budgetMs)
	return core.CompletionResponse{
		ID:             req.ID,
		Suggestion:     cleaned,
		LatencyMs:      latencyMs,
		AdapterVersion: o.fallback.ActiveAdapter().Version,
		Engine:         "ollama:" + o.model,
		BudgetExceeded: exceeded,
	}, nil
}

// Warmup asynchronously pre-loads the Ollama model into memory so the first keystroke is fast.
func (o *OllamaEngine) Warmup(ctx context.Context) {
	if o.baseURL == "" || o.model == "" {
		return
	}
	warmCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	body, err := json.Marshal(ollamaGenerateReq{
		Model:     o.model,
		Prompt:    " ",
		Raw:       true,
		Stream:    false,
		KeepAlive: "30m",
		Options:   map[string]any{"num_predict": 1},
	})
	if err != nil {
		return
	}
	req, err := http.NewRequestWithContext(warmCtx, http.MethodPost, o.baseURL+"/api/generate", bytes.NewReader(body))
	if err != nil {
		return
	}
	req.Header.Set("Content-Type", "application/json")
	warmClient := &http.Client{Timeout: 5 * time.Second, Transport: &http.Transport{Proxy: nil}}
	if resp, err := warmClient.Do(req); err == nil {
		_, _ = io.Copy(io.Discard, resp.Body)
		_ = resp.Body.Close()
	}
}

// HotSwapAdapter delegates atomic hot-swap to the underlying LocalFastEngine.
func (o *OllamaEngine) HotSwapAdapter(snapshot *core.AdapterSnapshot) error {
	return o.fallback.HotSwapAdapter(snapshot)
}

// LearnAccepted delegates online learning to the underlying LocalFastEngine.
func (o *OllamaEngine) LearnAccepted(prefix, completion, appBundleID string) {
	o.fallback.LearnAccepted(prefix, completion, appBundleID)
}

// LearnRejected delegates cancellation/override learning to the underlying LocalFastEngine.
func (o *OllamaEngine) LearnRejected(prefix, rejectedCompletion, reason, appBundleID string) {
	o.fallback.LearnRejected(prefix, rejectedCompletion, reason, appBundleID)
}

// ObserveTypedText delegates passive phrase observation to the underlying LocalFastEngine.
func (o *OllamaEngine) ObserveTypedText(text, appBundleID string) {
	o.fallback.ObserveTypedText(text, appBundleID)
}

// ReplayWAL delegates WAL replay to the underlying LocalFastEngine.
func (o *OllamaEngine) ReplayWAL(deltas []core.TelemetryDelta) {
	o.fallback.ReplayWAL(deltas)
}

// ActiveAdapter returns the active adapter metadata.
func (o *OllamaEngine) ActiveAdapter() core.AdapterMeta {
	return o.fallback.ActiveAdapter()
}

// ActiveSnapshot returns the active adapter snapshot.
func (o *OllamaEngine) ActiveSnapshot() *core.AdapterSnapshot {
	return o.fallback.ActiveSnapshot()
}

func cleanInlineSuggestion(raw, prefix string) string {
	raw = strings.TrimLeft(raw, "\r\n")
	if raw == "" {
		return ""
	}
	// Strip anything after a newline so inline ghost text stays single-line and clean
	if idx := strings.IndexAny(raw, "\r\n"); idx >= 0 {
		raw = raw[:idx]
	}
	if strings.TrimSpace(raw) == "" {
		return ""
	}
	// Avoid leading space duplication when prefix already ends with whitespace
	if len(prefix) > 0 && (prefix[len(prefix)-1] == ' ' || prefix[len(prefix)-1] == '\t') {
		raw = strings.TrimLeft(raw, " \t")
	}
	// Stop cleanly at the end of the current sentence (Cotypist style)
	for i := 0; i < len(raw); i++ {
		if raw[i] == '.' || raw[i] == '!' || raw[i] == '?' {
			if i+1 == len(raw) || raw[i+1] == ' ' {
				raw = raw[:i+1]
				break
			}
		}
	}
	if len(raw) > 72 {
		raw = raw[:72]
		if sp := strings.LastIndexByte(raw, ' '); sp > 20 {
			raw = raw[:sp]
		}
	}
	return strings.TrimRight(raw, " \t")
}

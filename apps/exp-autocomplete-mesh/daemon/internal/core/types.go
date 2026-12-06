package core

import "time"

// DefaultLatencyBudgetMs is the end-to-end completion latency budget in milliseconds.
const DefaultLatencyBudgetMs = 60.0

// CompletionRequest represents a pure domain completion request.
type CompletionRequest struct {
	ID              string
	Prefix          string
	AppBundleID     string
	MaxTokens       int
	FieldLabel      string
	Placeholder     string
	WindowTitle     string
	OCRContext      string
	ActivityContext string
	RequestedAt     time.Time
}

// CompletionResponse represents a pure domain completion response.
type CompletionResponse struct {
	ID             string
	Suggestion     string
	LatencyMs      float64
	AdapterVersion string
	Engine         string
	BudgetExceeded bool
}

// EvaluateLatencyBudget computes elapsed milliseconds and whether the budget was exceeded.
func EvaluateLatencyBudget(start, end time.Time, budgetMs float64) (latencyMs float64, exceeded bool) {
	if budgetMs <= 0 {
		budgetMs = DefaultLatencyBudgetMs
	}
	latencyMs = float64(end.Sub(start).Microseconds()) / 1000.0
	if latencyMs < 0 {
		latencyMs = 0
	}
	return latencyMs, latencyMs > budgetMs
}

// AdapterMeta describes an adapter artifact's identity and integrity metadata.
type AdapterMeta struct {
	Version     string `json:"version"`
	SHA256      string `json:"sha256"`
	SizeBytes   int64  `json:"size_bytes"`
	CreatedAtMs int64  `json:"created_at_ms"`
}

// AdapterWeightEntry represents a single LoRA-style weighted completion rule.
type AdapterWeightEntry struct {
	Prefix     string  `json:"prefix"`
	Completion string  `json:"completion"`
	Weight     float64 `json:"weight"`
	AppFilter  string  `json:"app_filter,omitempty"`
}

// AdapterSnapshot is an immutable point-in-time adapter state suitable for atomic swapping.
type AdapterSnapshot struct {
	Meta    AdapterMeta
	Entries []AdapterWeightEntry
	RawBlob []byte
}

// TelemetryDelta represents a user feedback event (accept, reject, or observe) persisted to the WAL.
type TelemetryDelta struct {
	Seq                int64  `json:"seq"`
	ID                 string `json:"id"`
	EventType          string `json:"event_type,omitempty"`
	PrefixContext      string `json:"prefix_context"`
	AcceptedCompletion string `json:"accepted_completion"`
	RejectedCompletion string `json:"rejected_completion,omitempty"`
	RejectReason       string `json:"reject_reason,omitempty"`
	AppBundleID        string `json:"app_bundle_id"`
	TimestampMs        int64  `json:"timestamp_ms"`
}

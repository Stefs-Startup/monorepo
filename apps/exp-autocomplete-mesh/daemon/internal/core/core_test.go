package core

import (
	"encoding/json"
	"strings"
	"testing"
	"time"
)

func TestRedactPII(t *testing.T) {
	cases := []struct {
		name     string
		input    string
		mustHide []string
		mustKeep []string
	}{
		{
			name:     "bearer token",
			input:    "Authorization: Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.abc.def",
			mustHide: []string{"eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9"},
			mustKeep: []string{"Authorization: Bearer [REDACTED]"},
		},
		{
			name:     "ya29 oauth token",
			input:    "token=ya29.a0AfH6SMB_example_secret_token12345",
			mustHide: []string{"ya29.a0AfH6SMB_example_secret_token12345"},
			mustKeep: []string{"token=[REDACTED]"},
		},
		{
			name:     "sk api keys",
			input:    "OPENAI_API_KEY=sk-proj-1234567890abcdef and sk-ant-api03-abcdef123456",
			mustHide: []string{"sk-proj-1234567890abcdef", "sk-ant-api03-abcdef123456"},
			mustKeep: []string{"OPENAI_API_KEY=[REDACTED]"},
		},
		{
			name:     "email addresses",
			input:    "Contact alice.smith+work@example.com or bob@company.io",
			mustHide: []string{"alice.smith+work@example.com", "bob@company.io"},
			mustKeep: []string{"Contact [REDACTED] or [REDACTED]"},
		},
		{
			name:     "safe code untouched",
			input:    "if err != nil {\n\treturn err\n}",
			mustHide: nil,
			mustKeep: []string{"if err != nil {\n\treturn err\n}"},
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got := RedactPII(tc.input)
			for _, h := range tc.mustHide {
				if strings.Contains(got, h) {
					t.Fatalf("expected %q to be redacted, got %q", h, got)
				}
			}
			for _, k := range tc.mustKeep {
				if !strings.Contains(got, k) {
					t.Fatalf("expected %q to be preserved, got %q", k, got)
				}
			}
		})
	}
}

func TestScoreCompletionAndMerge(t *testing.T) {
	base := NewBaseSnapshot()
	got := ScoreCompletion(base, "if err != nil", "", 64)
	if !strings.Contains(got, "return err") {
		t.Fatalf("expected return err completion, got %q", got)
	}

	// Partial prefix overlap
	partial := ScoreCompletion(base, "if err !=", "", 64)
	if !strings.HasPrefix(partial, " nil") {
		t.Fatalf("expected partial prefix completion starting with ' nil', got %q", partial)
	}

	// Merge overlay weights
	overlay := []AdapterWeightEntry{
		{Prefix: "if err != nil", Completion: " {\n\treturn fmt.Errorf(\"custom: %w\", err)\n}", Weight: 5.0},
	}
	merged := MergeAdapterWeights(base.Entries, overlay)
	snap := &AdapterSnapshot{Meta: base.Meta, Entries: merged}
	gotMerged := ScoreCompletion(snap, "if err != nil", "", 64)
	if !strings.Contains(gotMerged, "custom:") {
		t.Fatalf("expected overlay completion to win, got %q", gotMerged)
	}
}

func TestScoreCompletionUnmatchedGibberishReturnsEmpty(t *testing.T) {
	base := NewBaseSnapshot()
	for _, gibberish := range []string{"zxqjv999", "qwrtypz", "123456789", "   "} {
		if got := ScoreCompletion(base, gibberish, "com.apple.Notes", 32); got != "" {
			t.Fatalf("expected empty completion for unmatched input %q, got %q", gibberish, got)
		}
	}
}

func TestScoreCompletionProseAndCode(t *testing.T) {
	base := NewBaseSnapshot()
	cases := []struct {
		prefix   string
		contains string
	}{
		{"Thank you for reaching out", "get back to you"},
		{"func handleRequest", "context.Context"},
		{"I think we", "good shape"},
		{"Looking forw", "hearing from you"},
		{"thank you for ", "reaching out"},
	}
	for _, tc := range cases {
		got := ScoreCompletion(base, tc.prefix, "", 64)
		if got == "" || !strings.Contains(strings.ToLower(got), strings.ToLower(tc.contains)) {
			t.Fatalf("prefix %q: expected completion containing %q, got %q", tc.prefix, tc.contains, got)
		}
	}
}

func TestVerifyManifestAndMismatch(t *testing.T) {
	payload, _ := json.Marshal([]AdapterWeightEntry{{Prefix: "x := ", Completion: "1", Weight: 1.0}})
	meta := AdapterMeta{
		Version:     "v1.0.1",
		SHA256:      ComputeSHA256(payload),
		SizeBytes:   int64(len(payload)),
		CreatedAtMs: time.Now().UnixMilli(),
	}
	if err := VerifyManifest(meta, payload); err != nil {
		t.Fatalf("expected valid manifest, got %v", err)
	}

	corrupted := append([]byte(nil), payload...)
	corrupted[0] ^= 0xff
	if err := VerifyManifest(meta, corrupted); err == nil {
		t.Fatalf("expected sha256 mismatch error on corrupted payload")
	}

	if _, err := ParseAdapterSnapshot(meta, corrupted); err == nil {
		t.Fatalf("expected ParseAdapterSnapshot to reject corrupted payload")
	}
}

func TestEvaluateLatencyBudget(t *testing.T) {
	start := time.Now()
	end := start.Add(12 * time.Millisecond)
	ms, exceeded := EvaluateLatencyBudget(start, end, DefaultLatencyBudgetMs)
	if exceeded {
		t.Fatalf("12ms should not exceed 60ms budget")
	}
	if ms < 11.9 || ms > 12.1 {
		t.Fatalf("unexpected latencyMs: %v", ms)
	}

	_, exceeded = EvaluateLatencyBudget(start, start.Add(75*time.Millisecond), DefaultLatencyBudgetMs)
	if !exceeded {
		t.Fatalf("75ms should exceed 60ms budget")
	}
}

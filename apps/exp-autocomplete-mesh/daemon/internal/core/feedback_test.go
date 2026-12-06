package core

import (
	"strings"
	"testing"
	"time"
)

func TestExtractCleanOCRProseFiltersChromeAndPreservesProse(t *testing.T) {
	raw := "@dhornperry • 2 months ago | Reply | 708 | 164 replies | Those two guys quit weed after this story | Share | Maybe we can meet tomorrow"
	clean := ExtractCleanOCRProse(raw, 320)

	if !strings.Contains(clean, "Those two guys quit weed after this story") {
		t.Fatalf("expected clean prose line to be preserved, got %q", clean)
	}
	if !strings.Contains(clean, "Maybe we can meet tomorrow") {
		t.Fatalf("expected second clean prose line to be preserved, got %q", clean)
	}
	for _, unwanted := range []string{"Reply", "708", "164 replies", "@dhornperry", "Share"} {
		if strings.Contains(clean, unwanted) {
			t.Fatalf("expected UI chrome %q to be filtered out, got %q", unwanted, clean)
		}
	}
}

func TestBuildConditionedPromptUsesNaturalProseAndRedactsPII(t *testing.T) {
	ocr := "Reply | Contact user@example.com for access | Can we deploy the service before Friday?"
	prompt, hadSpace := BuildConditionedPrompt(ocr, "Yes, I will ")

	if !hadSpace {
		t.Fatalf("expected hadSpace=true for trailing space prefix")
	}
	if strings.Contains(prompt, "// Context") {
		t.Fatalf("must not prepend // Context code comment marker: %q", prompt)
	}
	if strings.Contains(prompt, "user@example.com") {
		t.Fatalf("must redact PII from OCR context before building prompt: %q", prompt)
	}
	if !strings.Contains(prompt, "Can we deploy the service before Friday?\n\nYes, I will") {
		t.Fatalf("expected natural preceding paragraph prompt, got %q", prompt)
	}

	// Should deduplicate active prefix line if OCR already captured it
	dupOCR := "Previous message looks great. | Yes, I will"
	dedupPrompt, _ := BuildConditionedPrompt(dupOCR, "Yes, I will ")
	if strings.Count(dedupPrompt, "Yes, I will") != 1 {
		t.Fatalf("expected OCR copy of current line to be deduplicated, got %q", dedupPrompt)
	}
}

func TestFeedbackTrackerSuppressionAndAdaptiveConfidence(t *testing.T) {
	ft := NewFeedbackTracker()
	now := time.Now()

	// Exact prefix+suggestion suppression on single reject (15m cooldown)
	ft.RecordReject("Maybe ", "we should wait.", "escape", "com.google.Chrome", now)
	if !ft.IsSuppressed("Maybe ", "we should wait.", "com.google.Chrome", now.Add(5*time.Minute)) {
		t.Fatalf("expected exact pair to be suppressed within 15m")
	}
	if ft.IsSuppressed("Maybe ", "we should wait.", "com.google.Chrome", now.Add(16*time.Minute)) {
		t.Fatalf("expected cooldown to expire after 15m")
	}

	// Cross-prefix per-app suppression after >= 2 explicit escape rejects of same suggestion head
	ft.RecordReject("Totally different ", "I will handle this later.", "escape", "com.apple.Notes", now)
	if ft.IsSuppressed("Another prefix ", "I will handle this later.", "com.apple.Notes", now.Add(time.Minute)) {
		t.Fatalf("single reject should not suppress unrelated prefix in same app")
	}
	ft.RecordReject("Second prefix ", "I will handle this later.", "escape", "com.apple.Notes", now.Add(2*time.Minute))
	if !ft.IsSuppressed("Third prefix ", "I will handle this later.", "com.apple.Notes", now.Add(3*time.Minute)) {
		t.Fatalf("2+ escape rejects in same app should suppress repeated suggestion head")
	}

	// Normal typing overrides ("override") must suppress only exact cooldown, NOT tighten confidence
	base := DefaultConfidenceConfig()
	ftOverrideApp := NewFeedbackTracker()
	for i := 0; i < 6; i++ {
		ftOverrideApp.RecordReject("p", "s", "override", "app.typing", now)
	}
	afterOverrides := ftOverrideApp.AdjustedConfidenceConfig(base, "app.typing")
	if afterOverrides != base {
		t.Fatalf("expected typing overrides not to tighten confidence thresholds: got=%+v want=%+v", afterOverrides, base)
	}

	// Adaptive confidence: high explicit escape reject rate tightens thresholds; high accept rate loosens them
	ftRejectApp := NewFeedbackTracker()
	for i := 0; i < 4; i++ {
		ftRejectApp.RecordReject("p", "s", "escape", "app.noisy", now)
	}
	tight := ftRejectApp.AdjustedConfidenceConfig(base, "app.noisy")
	if tight.MinFirstTokenLogprob <= base.MinFirstTokenLogprob || tight.MinMeanLogprob <= base.MinMeanLogprob {
		t.Fatalf("expected high reject rate to tighten confidence thresholds: base=%+v tight=%+v", base, tight)
	}

	ftAcceptApp := NewFeedbackTracker()
	for i := 0; i < 4; i++ {
		ftAcceptApp.RecordAccept("app.aligned")
	}
	relaxed := ftAcceptApp.AdjustedConfidenceConfig(base, "app.aligned")
	if relaxed.MinFirstTokenLogprob >= base.MinFirstTokenLogprob || relaxed.MinMeanLogprob >= base.MinMeanLogprob {
		t.Fatalf("expected high accept rate to relax confidence thresholds: base=%+v relaxed=%+v", base, relaxed)
	}
}

func TestPenalizeRejectedAndLearnFromObservedText(t *testing.T) {
	snap := NewBaseSnapshot()
	// Verify default entry exists and scores positively before penalty
	if got := ScoreCompletion(snap, "Thank you for ", "com.apple.Notes", 24); got == "" {
		t.Fatalf("expected base completion before penalty")
	}

	penalized := PenalizeRejected(snap, "Thank you for ", "reaching out. I will review this and follow up shortly.", "com.apple.Notes")
	// Repeating penalty drops weight below 0 (actually floored at 0; base match score still uses prefix len unless suppressed,
	// so check that entry weight actually decreased by 1.5).
	var foundDecreased bool
	for _, e := range penalized.Entries {
		if e.Prefix == "Thank you for " && strings.HasPrefix(e.Completion, "reaching out") && e.Weight < 1.6 {
			foundDecreased = true
		}
	}
	if !foundDecreased {
		t.Fatalf("expected PenalizeRejected to reduce matching entry weight")
	}

	// Two observations of the same manual phrase promote it into personal dynamic cache (>= 2.4)
	obs1 := LearnFromObservedText(snap, "Deploying our sovereign mesh node right now.", "com.apple.Terminal")
	if got := ScorePersonalCompletion(obs1, "Deploying our sovereign ", "com.apple.Terminal", 24, 2.4); got != "" {
		t.Fatalf("single observation should stay below 2.4 personal cache threshold, got %q", got)
	}
	obs2 := LearnFromObservedText(obs1, "Deploying our sovereign mesh node right now.", "com.apple.Terminal")
	if got := ScorePersonalCompletion(obs2, "Deploying our sovereign ", "com.apple.Terminal", 24, 2.4); got != "mesh node right now." {
		t.Fatalf("expected 2 observations to promote phrase into personal cache, got %q", got)
	}

	// PII observation must not pollute personal cache
	piiObs := LearnFromObservedText(obs2, "Send secret key Bearer tok_12345 to me@example.com right away.", "com.apple.Terminal")
	piiObs = LearnFromObservedText(piiObs, "Send secret key Bearer tok_12345 to me@example.com right away.", "com.apple.Terminal")
	if got := ScorePersonalCompletion(piiObs, "Send secret key ", "com.apple.Terminal", 24, 2.4); got != "" {
		t.Fatalf("expected PII-redacted observation not to promote into personal cache, got %q", got)
	}
}

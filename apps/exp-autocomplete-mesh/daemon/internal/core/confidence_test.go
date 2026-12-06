package core

import "testing"

func TestFilterByConfidence(t *testing.T) {
	cfg := DefaultConfidenceConfig()

	t.Run("accepts confident sentence ending and stops at period", func(t *testing.T) {
		tokens := []TokenLogprob{
			{Token: " from", Logprob: -0.44},
			{Token: " you", Logprob: -0.35},
			{Token: ".", Logprob: -0.60},
			{Token: " Let", Logprob: -1.10},
		}
		got, meanProb, ok := FilterByConfidence(tokens, "Looking forward to hearing ", true, cfg)
		if !ok {
			t.Fatalf("expected accepted=true")
		}
		if got != "from you." {
			t.Fatalf("got %q, want %q", got, "from you.")
		}
		if meanProb < 0.45 {
			t.Fatalf("expected high meanProb, got %f", meanProb)
		}
	})

	t.Run("rejects low first-token confidence hallucination", func(t *testing.T) {
		tokens := []TokenLogprob{
			{Token: " 2018", Logprob: -3.09},
			{Token: " model", Logprob: -1.10},
		}
		got, _, ok := FilterByConfidence(tokens, "I think we should ship the ", true, cfg)
		if ok || got != "" {
			t.Fatalf("expected rejection, got ok=%v %q", ok, got)
		}
	})

	t.Run("rejects low mean logprob across sequence", func(t *testing.T) {
		tokens := []TokenLogprob{
			{Token: " 10", Logprob: -1.51},
			{Token: ".256", Logprob: -2.40},
			{Token: "783", Logprob: -2.50},
		}
		got, _, ok := FilterByConfidence(tokens, "zxqjv999 ", true, cfg)
		if ok || got != "" {
			t.Fatalf("expected rejection for low mean logprob, got ok=%v %q", ok, got)
		}
	})

	t.Run("truncates mid-sequence when tail token drops below MinTokenLogprob", func(t *testing.T) {
		tokens := []TokenLogprob{
			{Token: " the", Logprob: -0.40},
			{Token: " meeting", Logprob: -0.55},
			{Token: " tomorrow", Logprob: -0.70},
			{Token: " zzzgarbage", Logprob: -4.20},
		}
		got, _, ok := FilterByConfidence(tokens, "Let's move ", true, cfg)
		if !ok {
			t.Fatalf("expected accepted prefix before garbage tail")
		}
		if got != "the meeting tomorrow" {
			t.Fatalf("got %q, want %q", got, "the meeting tomorrow")
		}
	})

	t.Run("rejects mid-word continuation when user typed trailing space", func(t *testing.T) {
		tokens := []TokenLogprob{
			{Token: "ing", Logprob: -0.30},
			{Token: " soon.", Logprob: -0.40},
		}
		got, _, ok := FilterByConfidence(tokens, "test ", true, cfg)
		if ok || got != "" {
			t.Fatalf("expected rejection on non-space token after trailing space, got ok=%v %q", ok, got)
		}
	})

	t.Run("accepts everyday SmolLM2-135M English continuation at calibrated thresholds", func(t *testing.T) {
		tokens := []TokenLogprob{
			{Token: " be", Logprob: -2.46},
			{Token: " happy", Logprob: -0.60},
			{Token: " to", Logprob: -0.25},
			{Token: " help.", Logprob: -0.49},
		}
		got, _, ok := FilterByConfidence(tokens, "Yes, I will ", true, cfg)
		if !ok || got != "be happy to help." {
			t.Fatalf("expected natural continuation to pass calibrated threshold, got ok=%v %q", ok, got)
		}
	})

	t.Run("skips leading newline artifacts", func(t *testing.T) {
		tokens := []TokenLogprob{
			{Token: "\n", Logprob: -0.20},
			{Token: " have", Logprob: -0.50},
			{Token: " any", Logprob: -0.55},
			{Token: " questions.", Logprob: -0.60},
		}
		got, _, ok := FilterByConfidence(tokens, "Please let me know if you ", true, cfg)
		if !ok || got != "have any questions." {
			t.Fatalf("got ok=%v %q, want %q", ok, got, "have any questions.")
		}
	})
}

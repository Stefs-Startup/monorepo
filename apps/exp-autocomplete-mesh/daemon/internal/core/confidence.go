package core

import (
	"math"
	"strings"
)

// TokenLogprob pairs a decoded subword token with its model log probability.
type TokenLogprob struct {
	Token   string  `json:"token"`
	Logprob float64 `json:"logprob"`
}

// ConfidenceConfig parameterizes Gmail Smart Compose-style confidence gating
// over length-normalized log probabilities.
type ConfidenceConfig struct {
	MinFirstTokenLogprob float64
	MinTokenLogprob      float64
	MinMeanLogprob       float64
	MaxChars             int
}

// DefaultConfidenceConfig returns empirically calibrated thresholds for
// tiny base/continuation transformers (e.g., SmolLM2-135M).
func DefaultConfidenceConfig() ConfidenceConfig {
	return ConfidenceConfig{
		MinFirstTokenLogprob: -2.75,
		MinTokenLogprob:      -3.6,
		MinMeanLogprob:       -2.05,
		MaxChars:             84,
	}
}

// FilterByConfidence applies Smart Compose-style per-token and length-normalized
// mean logprob gating, trims BPE whitespace cleanly, and truncates at the end of
// the current sentence. If confidence is below threshold, accepted is false and "" is returned.
func FilterByConfidence(
	tokens []TokenLogprob,
	rawPrefix string,
	hadTrailingSpace bool,
	cfg ConfidenceConfig,
) (suggestion string, meanProb float64, accepted bool) {
	if len(tokens) == 0 {
		return "", 0, false
	}

	var kept []TokenLogprob
	for _, tok := range tokens {
		// Skip leading newline artifacts before content starts
		if len(kept) == 0 && strings.Trim(tok.Token, "\r\n") == "" {
			continue
		}
		// Stop at any internal newline
		if strings.ContainsAny(tok.Token, "\r\n") {
			if before, _, ok := strings.Cut(tok.Token, "\n"); ok && before != "" {
				if tok.Logprob >= cfg.MinTokenLogprob {
					kept = append(kept, TokenLogprob{Token: before, Logprob: tok.Logprob})
				}
			}
			break
		}

		// When the user already typed a trailing space and we stripped it for BPE tokenization,
		// the model's very first token must begin with whitespace (a new word boundary),
		// otherwise it is continuing the previous word mid-word.
		if len(kept) == 0 && hadTrailingSpace && !strings.HasPrefix(tok.Token, " ") && !strings.HasPrefix(tok.Token, "\t") {
			return "", 0, false
		}

		if len(kept) == 0 && tok.Logprob < cfg.MinFirstTokenLogprob {
			return "", 0, false
		}
		if tok.Logprob < cfg.MinTokenLogprob {
			break
		}

		kept = append(kept, tok)

		// Stop cleanly at end-of-sentence punctuation
		trimmed := strings.TrimSpace(tok.Token)
		if strings.HasSuffix(trimmed, ".") || strings.HasSuffix(trimmed, "!") || strings.HasSuffix(trimmed, "?") {
			break
		}
	}

	if len(kept) == 0 {
		return "", 0, false
	}

	var sumLogprob float64
	var b strings.Builder
	for _, tok := range kept {
		sumLogprob += tok.Logprob
		b.WriteString(tok.Token)
	}

	meanLogprob := sumLogprob / float64(len(kept))
	meanProb = math.Exp(meanLogprob)
	if meanLogprob < cfg.MinMeanLogprob {
		return "", meanProb, false
	}

	out := b.String()
	if hadTrailingSpace {
		out = strings.TrimLeft(out, " \t")
	}
	if len(rawPrefix) > 0 && (rawPrefix[len(rawPrefix)-1] == ' ' || rawPrefix[len(rawPrefix)-1] == '\t') {
		out = strings.TrimLeft(out, " \t")
	}

	// Cut cleanly at first sentence boundary followed by space or end
	for i := 0; i < len(out); i++ {
		if out[i] == '.' || out[i] == '!' || out[i] == '?' {
			if i+1 == len(out) || out[i+1] == ' ' {
				out = out[:i+1]
				break
			}
		}
	}

	maxChars := cfg.MaxChars
	if maxChars <= 0 {
		maxChars = 84
	}
	if len(out) > maxChars {
		out = out[:maxChars]
		if sp := strings.LastIndexByte(out, ' '); sp > 16 {
			out = out[:sp]
		}
	}

	out = strings.TrimRight(out, " \t")
	if len(strings.TrimSpace(out)) < 2 {
		return "", meanProb, false
	}

	return out, meanProb, true
}

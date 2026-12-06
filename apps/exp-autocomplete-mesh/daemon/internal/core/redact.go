package core

import "regexp"

const RedactedPlaceholder = "[REDACTED]"

var (
	// Order matters: more specific token patterns before generic patterns.
	bearerPattern = regexp.MustCompile(`(?i)\bBearer\s+[A-Za-z0-9\-._~+/]+=*`)
	ya29Pattern   = regexp.MustCompile(`\bya29\.[A-Za-z0-9\-_]+`)
	skPattern     = regexp.MustCompile(`\bsk-(?:proj-|ant-|live-|test-)?[A-Za-z0-9\-_]{8,}`)
	emailPattern  = regexp.MustCompile(`\b[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}\b`)
)

// RedactPII strips sensitive credentials (Bearer tokens, ya29.* OAuth tokens,
// sk-* API keys, and email addresses) from s before telemetry persistence.
func RedactPII(s string) string {
	if s == "" {
		return ""
	}
	out := bearerPattern.ReplaceAllString(s, "Bearer "+RedactedPlaceholder)
	out = ya29Pattern.ReplaceAllString(out, RedactedPlaceholder)
	out = skPattern.ReplaceAllString(out, RedactedPlaceholder)
	out = emailPattern.ReplaceAllString(out, RedactedPlaceholder)
	return out
}

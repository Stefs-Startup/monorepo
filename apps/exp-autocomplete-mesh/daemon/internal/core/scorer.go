package core

import (
	"encoding/json"
	"strings"
	"time"
)

// DefaultBaseEntries provides 90+ deterministic everyday prose, Slack/chat, email,
// notes, and code (Go, Swift, TypeScript, Python, SQL) completions.
func DefaultBaseEntries() []AdapterWeightEntry {
	return []AdapterWeightEntry{
		// Everyday Email & Business Prose
		{Prefix: "Thank you for ", Completion: "reaching out. I will review this and follow up shortly.", Weight: 1.6},
		{Prefix: "Thank you for reaching out", Completion: ". I'll take a look and get back to you soon.", Weight: 1.8},
		{Prefix: "Thanks for ", Completion: "the quick update! Let me know if anything else comes up.", Weight: 1.6},
		{Prefix: "Thanks for your ", Completion: "patience while we sort this out.", Weight: 1.5},
		{Prefix: "Best regards,", Completion: "\nStefan", Weight: 1.5},
		{Prefix: "Please let me ", Completion: "know if you have any questions or need additional context.", Weight: 1.5},
		{Prefix: "Please let me know ", Completion: "if this works for you or if you'd like to adjust the schedule.", Weight: 1.7},
		{Prefix: "Let me know ", Completion: "what you think and we can go from there.", Weight: 1.6},
		{Prefix: "Looking forward ", Completion: "to hearing from you.", Weight: 1.9},
		{Prefix: "Looking forward to ", Completion: "chatting soon!", Weight: 1.8},
		{Prefix: "Just wanted to ", Completion: "follow up on this and see where things stand.", Weight: 1.6},
		{Prefix: "Just checking in ", Completion: "to see if you had a chance to review.", Weight: 1.5},
		{Prefix: "Happy to ", Completion: "help! Let me know what you need.", Weight: 1.5},
		{Prefix: "Happy to jump on ", Completion: "a quick call if that's easier.", Weight: 1.6},
		{Prefix: "I would ", Completion: "recommend we start with the simplest approach first.", Weight: 1.5},
		{Prefix: "I would love to ", Completion: "hear your thoughts on this.", Weight: 1.6},
		{Prefix: "I think ", Completion: "we should ship the minimal version first and iterate.", Weight: 1.6},
		{Prefix: "I think we ", Completion: "are in good shape to move forward.", Weight: 1.7},
		{Prefix: "I'll ", Completion: "take a look at this right away.", Weight: 1.4},
		{Prefix: "I'll follow up ", Completion: "once I have more details.", Weight: 1.5},
		{Prefix: "Can you ", Completion: "share a bit more context on what you're seeing?", Weight: 1.5},
		{Prefix: "Could you ", Completion: "send over the latest link when you get a chance?", Weight: 1.5},
		{Prefix: "Would you ", Completion: "mind taking a quick look at this?", Weight: 1.4},
		{Prefix: "We should ", Completion: "align on the next steps before making any changes.", Weight: 1.5},
		{Prefix: "The issue is ", Completion: "that the current state isn't being refreshed after an update.", Weight: 1.6},
		{Prefix: "The reason ", Completion: "this happens is due to a timing mismatch.", Weight: 1.4},
		{Prefix: "Working on ", Completion: "this now and will update you shortly.", Weight: 1.5},
		{Prefix: "For context, ", Completion: "we noticed this behavior during local testing.", Weight: 1.4},
		{Prefix: "In short, ", Completion: "everything is passing and ready for review.", Weight: 1.4},
		{Prefix: "As a next step, ", Completion: "let's verify this end-to-end.", Weight: 1.4},

		// Slack / Chat / Casual
		{Prefix: "Sounds good", Completion: "! Let's do it.", Weight: 1.6},
		{Prefix: "Makes sense", Completion: " to me — thanks for explaining.", Weight: 1.6},
		{Prefix: "Good morning", Completion: "! Hope your day is off to a great start.", Weight: 1.5},
		{Prefix: "Good afternoon", Completion: "! Quick question for you:", Weight: 1.4},
		{Prefix: "Hey ", Completion: "team, quick update on this:", Weight: 1.4},
		{Prefix: "Hi ", Completion: "there! Just wanted to share a quick update.", Weight: 1.4},
		{Prefix: "Got it, ", Completion: "thanks for the heads up!", Weight: 1.5},
		{Prefix: "No worries", Completion: " at all — take your time.", Weight: 1.5},
		{Prefix: "On my way", Completion: " now, be there in a few minutes.", Weight: 1.4},
		{Prefix: "That works ", Completion: "for me! See you then.", Weight: 1.5},
		{Prefix: "Quick question: ", Completion: "do we have an ETA on this?", Weight: 1.4},
		{Prefix: "Heads up: ", Completion: "I'm about to push an update.", Weight: 1.4},
		{Prefix: "Awesome, ", Completion: "thank you so much!", Weight: 1.4},
		{Prefix: "Sorry for the ", Completion: "delay in getting back to you.", Weight: 1.5},

		// Notes / Planning / Docs
		{Prefix: "TODO: ", Completion: "Verify edge cases and add unit tests.", Weight: 1.4},
		{Prefix: "Summary: ", Completion: "All checks pass with zero regressions.", Weight: 1.4},
		{Prefix: "Next steps:", Completion: "\n- Verify locally\n- Run full test suite\n- Share results", Weight: 1.4},
		{Prefix: "Note: ", Completion: "This runs 100% locally without external network calls.", Weight: 1.4},

		// Go
		{Prefix: "func main() {", Completion: "\n\tfmt.Println(\"hello, sovereign mesh\")\n}", Weight: 1.5},
		{Prefix: "func main()", Completion: " {\n\tfmt.Println(\"hello, sovereign mesh\")\n}", Weight: 1.4},
		{Prefix: "func handleRequest", Completion: "(ctx context.Context) error {\n\treturn nil\n}", Weight: 1.7},
		{Prefix: "func ", Completion: "handleRequest(ctx context.Context) error {\n\treturn nil\n}", Weight: 1.2},
		{Prefix: "if err != nil", Completion: " {\n\treturn err\n}", Weight: 1.8},
		{Prefix: "if err != nil {", Completion: "\n\treturn fmt.Errorf(\"%w\", err)\n}", Weight: 1.7},
		{Prefix: "for _, ", Completion: "item := range items {\n\t\n}", Weight: 1.3},
		{Prefix: "import (", Completion: "\n\t\"context\"\n\t\"fmt\"\n)", Weight: 1.2},
		{Prefix: "import ", Completion: "\"fmt\"", Weight: 1.1},
		{Prefix: "return ", Completion: "nil, fmt.Errorf(\"not implemented\")", Weight: 1.1},
		{Prefix: "ctx, cancel := ", Completion: "context.WithTimeout(context.Background(), 5*time.Second)\ndefer cancel()", Weight: 1.6},
		{Prefix: "defer ", Completion: "resp.Body.Close()", Weight: 1.4},
		{Prefix: "switch ", Completion: "err := recover(); err {\ncase nil:\ndefault:\n}", Weight: 1.1},
		{Prefix: "t.Run(", Completion: "\"case\", func(t *testing.T) {\n\t\n})", Weight: 1.3},

		// Swift
		{Prefix: "let ", Completion: "result = try await performTask()", Weight: 1.2, AppFilter: "com.apple.dt.Xcode"},
		{Prefix: "guard let ", Completion: "value = optionalValue else { return }", Weight: 1.6},
		{Prefix: "if let ", Completion: "value = optionalValue {\n\t\n}", Weight: 1.4},
		{Prefix: "struct ", Completion: "Config: Codable, Sendable {\n\tlet enabled: Bool\n}", Weight: 1.3},
		{Prefix: "private func ", Completion: "configureUI() {\n\t\n}", Weight: 1.3},
		{Prefix: "DispatchQueue.main.async ", Completion: "{\n\tself.updateUI()\n}", Weight: 1.4},

		// TypeScript / JavaScript
		{Prefix: "console.log(", Completion: "\"debug:\", value);", Weight: 1.4},
		{Prefix: "async function ", Completion: "fetchData(url: string): Promise<Response> {\n  return fetch(url);\n}", Weight: 1.3},
		{Prefix: "const ", Completion: "response = await fetch(endpoint);", Weight: 1.2},
		{Prefix: "export async function ", Completion: "handler(req: Request): Promise<Response> {\n  return Response.json({ ok: true });\n}", Weight: 1.3},
		{Prefix: "try {", Completion: "\n  await runTask();\n} catch (err) {\n  console.error(err);\n}", Weight: 1.3},
		{Prefix: "interface ", Completion: "Props {\n  id: string;\n}", Weight: 1.2},

		// Python
		{Prefix: "def ", Completion: "process_batch(items: list[str]) -> list[str]:\n    return [item.strip() for item in items]", Weight: 1.3},
		{Prefix: "if __name__ == ", Completion: "\"__main__\":\n    main()", Weight: 1.6},
		{Prefix: "with open(", Completion: "path, \"r\", encoding=\"utf-8\") as f:\n    data = f.read()", Weight: 1.4},
		{Prefix: "try:", Completion: "\n    result = execute()\nexcept Exception as exc:\n    raise RuntimeError(exc) from exc", Weight: 1.3},

		// SQL
		{Prefix: "SELECT ", Completion: "id, created_at FROM events WHERE status = 'active' ORDER BY created_at DESC LIMIT 50;", Weight: 1.4},
		{Prefix: "INSERT INTO ", Completion: "events (id, payload, created_at) VALUES ($1, $2, NOW());", Weight: 1.3},
		{Prefix: "UPDATE ", Completion: "events SET status = 'processed' WHERE id = $1;", Weight: 1.3},
		{Prefix: "CREATE TABLE IF NOT EXISTS ", Completion: "events (\n  id TEXT PRIMARY KEY,\n  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()\n);", Weight: 1.3},
	}
}

// NewBaseSnapshot builds the initial immutable adapter snapshot with a verified SHA-256.
func NewBaseSnapshot() *AdapterSnapshot {
	entries := DefaultBaseEntries()
	raw, _ := json.Marshal(entries)
	return &AdapterSnapshot{
		Meta: AdapterMeta{
			Version:     "v1.0.0-base",
			SHA256:      ComputeSHA256(raw),
			SizeBytes:   int64(len(raw)),
			CreatedAtMs: time.Now().UnixMilli(),
		},
		Entries: entries,
		RawBlob: raw,
	}
}

// MergeAdapterWeights combines base entries with overlay entries, boosting matching
// (prefix, completion, appFilter) rules and appending new rules.
func MergeAdapterWeights(base, overlay []AdapterWeightEntry) []AdapterWeightEntry {
	type key struct {
		prefix     string
		completion string
		appFilter  string
	}
	merged := make(map[key]AdapterWeightEntry, len(base)+len(overlay))
	order := make([]key, 0, len(base)+len(overlay))

	for _, e := range base {
		k := key{e.Prefix, e.Completion, e.AppFilter}
		if _, exists := merged[k]; !exists {
			order = append(order, k)
		}
		merged[k] = e
	}
	for _, e := range overlay {
		k := key{e.Prefix, e.Completion, e.AppFilter}
		if existing, exists := merged[k]; exists {
			existing.Weight += e.Weight
			merged[k] = existing
		} else {
			order = append(order, k)
			merged[k] = e
		}
	}

	out := make([]AdapterWeightEntry, 0, len(order))
	for _, k := range order {
		out = append(out, merged[k])
	}
	return out
}

// LearnFromDelta returns a new immutable AdapterSnapshot with the accepted
// (prefix, completion, appBundleID) pair merged in for immediate online learning.
func LearnFromDelta(snapshot *AdapterSnapshot, prefix, completion, appBundleID string) *AdapterSnapshot {
	if snapshot == nil {
		snapshot = NewBaseSnapshot()
	}
	cleanPrefix := RedactPII(prefix)
	cleanCompletion := RedactPII(completion)
	if cleanPrefix == "" || cleanCompletion == "" {
		return snapshot
	}
	// Keep the trailing line or up to 64 chars as the learned prefix key.
	if idx := strings.LastIndexByte(cleanPrefix, '\n'); idx >= 0 && idx+1 < len(cleanPrefix) {
		cleanPrefix = cleanPrefix[idx+1:]
	}
	if len(cleanPrefix) > 64 {
		cleanPrefix = cleanPrefix[len(cleanPrefix)-64:]
	}
	if len(cleanPrefix) < 2 {
		return snapshot
	}

	overlay := []AdapterWeightEntry{{
		Prefix:     cleanPrefix,
		Completion: cleanCompletion,
		Weight:     2.5,
		AppFilter:  appBundleID,
	}}
	merged := MergeAdapterWeights(snapshot.Entries, overlay)
	return &AdapterSnapshot{
		Meta:    snapshot.Meta,
		Entries: merged,
		RawBlob: snapshot.RawBlob,
	}
}

// ParseAdapterSnapshot parses a serialized adapter payload (JSON array of AdapterWeightEntry,
// or binary blob with fallback) into an AdapterSnapshot.
func ParseAdapterSnapshot(meta AdapterMeta, payload []byte) (*AdapterSnapshot, error) {
	if err := VerifyManifest(meta, payload); err != nil {
		return nil, err
	}
	entries := DefaultBaseEntries()
	var parsed []AdapterWeightEntry
	if err := json.Unmarshal(payload, &parsed); err == nil && len(parsed) > 0 {
		entries = MergeAdapterWeights(entries, parsed)
	}
	return &AdapterSnapshot{
		Meta:    meta,
		Entries: entries,
		RawBlob: payload,
	}, nil
}

// ScoreCompletion selects the highest-scoring suffix completion for prefix and appBundleID.
// It is pure, allocation-light, and executes in sub-millisecond time.
// Returns "" when no candidate matches with score > 0.0.
func ScoreCompletion(snapshot *AdapterSnapshot, prefix, appBundleID string, maxTokens int) string {
	if snapshot == nil || prefix == "" {
		return ""
	}
	tail := prefix
	if len(tail) > 160 {
		tail = tail[len(tail)-160:]
	}
	lowerTail := strings.ToLower(tail)

	trimmedTail := tail
	if idx := strings.LastIndexByte(tail, '\n'); idx >= 0 {
		trimmedTail = tail[idx+1:]
	}
	lowerTrimmedTail := strings.ToLower(trimmedTail)

	lastWord := ""
	if spaceIdx := strings.LastIndexByte(trimmedTail, ' '); spaceIdx >= 0 && spaceIdx+1 < len(trimmedTail) {
		lastWord = trimmedTail[spaceIdx+1:]
	}
	lowerLastWord := strings.ToLower(lastWord)

	bestScore := 0.0
	bestCompletion := ""

	for _, entry := range snapshot.Entries {
		if entry.Prefix == "" || entry.Completion == "" {
			continue
		}
		if entry.AppFilter != "" && appBundleID != "" && entry.AppFilter != appBundleID {
			continue
		}

		score := 0.0
		candidate := ""
		lowerEntryPrefix := strings.ToLower(entry.Prefix)

		switch {
		case strings.HasSuffix(tail, entry.Prefix):
			// Exact suffix match
			score = 100.0 + float64(len(entry.Prefix))*2.0 + entry.Weight
			candidate = entry.Completion
		case strings.HasSuffix(lowerTail, lowerEntryPrefix):
			// Case-insensitive suffix match
			score = 85.0 + float64(len(entry.Prefix))*1.8 + entry.Weight
			candidate = entry.Completion
		case len(lowerTrimmedTail) >= 3 && len(lowerTrimmedTail) < len(entry.Prefix) && strings.HasPrefix(lowerEntryPrefix, lowerTrimmedTail):
			// Partial line-prefix match (e.g. "Looking forw" -> "ard to hearing from you.")
			score = 55.0 + float64(len(lowerTrimmedTail)) + entry.Weight
			candidate = entry.Prefix[len(lowerTrimmedTail):] + entry.Completion
		case len(lowerLastWord) >= 3 && len(lowerLastWord) < len(entry.Prefix) && strings.HasPrefix(lowerEntryPrefix, lowerLastWord):
			// Last-word partial prefix match after space (e.g. "Hey, forw" or "Hello, thank" -> partial word)
			score = 30.0 + float64(len(lowerLastWord)) + entry.Weight
			candidate = entry.Prefix[len(lowerLastWord):] + entry.Completion
		}

		if score <= 0.0 || candidate == "" {
			continue
		}
		if entry.AppFilter != "" && entry.AppFilter == appBundleID {
			score += 10.0
		}

		if score > bestScore {
			bestScore = score
			bestCompletion = candidate
		}
	}

	if bestScore <= 0.0 || bestCompletion == "" {
		return ""
	}
	return truncateByTokens(bestCompletion, maxTokens)
}

// ScorePersonalCompletion returns a completion only from user-learned/adapter entries
// whose weight >= minWeight (e.g., 2.4 for accepted WAL deltas), skipping static base entries.
func ScorePersonalCompletion(snapshot *AdapterSnapshot, prefix, appBundleID string, maxTokens int, minWeight float64) string {
	if snapshot == nil || prefix == "" {
		return ""
	}
	var personal []AdapterWeightEntry
	for _, e := range snapshot.Entries {
		if e.Weight >= minWeight {
			personal = append(personal, e)
		}
	}
	if len(personal) == 0 {
		return ""
	}
	return ScoreCompletion(&AdapterSnapshot{Entries: personal}, prefix, appBundleID, maxTokens)
}

func truncateByTokens(s string, maxTokens int) string {
	if maxTokens <= 0 {
		return s
	}
	maxChars := maxTokens * 4
	if len(s) <= maxChars {
		return s
	}
	return s[:maxChars]
}

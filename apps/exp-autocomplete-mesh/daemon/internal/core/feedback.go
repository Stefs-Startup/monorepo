package core

import (
	"regexp"
	"strings"
	"sync"
	"time"
	"unicode"
)

var (
	uiChromeExactPattern = regexp.MustCompile(`(?i)^(reply|replies|like|likes|share|subscribe|subscribed|search|cancel|send|save|edit|delete|copy|close|done|skip|next|back|hide|show|view|more|menu|home|settings)$`)
	uiChromeStatsPattern = regexp.MustCompile(`(?i)^(\d+\s*(replies?|likes?|comments?|views?|shares?|mins?|hrs?|hours?|days?|weeks?|months?|years?)(\s+ago)?|\d+:\d+|\d+[kmb]?(\s+ago)?)$`)
)

// PrepareBPEPrompt strips trailing spaces/tabs from prefix so BPE tokenizers emit
// clean space-prefixed word tokens rather than digit/list artifacts.
func PrepareBPEPrompt(prefix string) (trimmed string, hadTrailingSpace bool) {
	trimmed = strings.TrimRight(prefix, " \t")
	if trimmed == "" {
		return prefix, false
	}
	return trimmed, len(trimmed) < len(prefix)
}

// ExtractCleanOCRProse extracts clean natural-language prose lines from raw OCR snippets,
// filtering out short labels, UI chrome buttons, counters/timestamps, and @handles.
func ExtractCleanOCRProse(ocrContext string, maxChars int) string {
	if maxChars <= 0 {
		maxChars = 320
	}
	if strings.TrimSpace(ocrContext) == "" {
		return ""
	}

	rawParts := strings.FieldsFunc(ocrContext, func(r rune) bool {
		return r == '\n' || r == '\r' || r == '|'
	})

	seen := make(map[string]struct{}, len(rawParts))
	var cleanLines []string

	for _, part := range rawParts {
		line := strings.Join(strings.Fields(part), " ")
		if len(line) < 12 {
			continue
		}
		if strings.HasPrefix(line, "@") && !strings.Contains(line, " ") {
			continue
		}
		if uiChromeExactPattern.MatchString(line) || uiChromeStatsPattern.MatchString(line) {
			continue
		}
		// Skip timestamp/attribution lines like "@user • 6 months ago"
		lower := strings.ToLower(line)
		if strings.HasPrefix(lower, "@") && strings.Contains(lower, " ago") && len(strings.Fields(line)) <= 6 {
			continue
		}

		words := strings.Fields(line)
		if len(words) < 2 {
			continue
		}

		letterOrSpace := 0
		totalRunes := 0
		for _, r := range line {
			totalRunes++
			if unicode.IsLetter(r) || unicode.IsSpace(r) || r == '.' || r == ',' || r == '\'' || r == '"' || r == '?' || r == '!' || r == '-' || r == ':' {
				letterOrSpace++
			}
		}
		if totalRunes == 0 || float64(totalRunes-letterOrSpace)/float64(totalRunes) > 0.35 {
			continue
		}

		if _, dup := seen[lower]; dup {
			continue
		}
		seen[lower] = struct{}{}
		cleanLines = append(cleanLines, line)
	}

	if len(cleanLines) == 0 {
		return ""
	}

	joined := strings.Join(cleanLines, "\n")
	if len(joined) > maxChars {
		joined = joined[:maxChars]
		if sp := strings.LastIndexAny(joined, " \n"); sp > maxChars/2 {
			joined = strings.TrimSpace(joined[:sp])
		}
	}
	return strings.TrimSpace(joined)
}

// BuildConditionedPrompt builds a raw continuation prompt for tiny base transformers
// by prepending clean redacted prose context as natural preceding paragraphs (no code markers).
func BuildConditionedPrompt(ocrContext, prefix string) (prompt string, hadTrailingSpace bool) {
	trimmedPrefix, hadTrailingSpace := PrepareBPEPrompt(prefix)
	if strings.TrimSpace(ocrContext) == "" {
		return trimmedPrefix, hadTrailingSpace
	}

	redactedOCR := RedactPII(ocrContext)
	prose := ExtractCleanOCRProse(redactedOCR, 320)
	if prose == "" {
		return trimmedPrefix, hadTrailingSpace
	}

	// Avoid duplicating the active line if OCR already captured the user's current prefix verbatim.
	cleanTrimmed := strings.TrimSpace(trimmedPrefix)
	if cleanTrimmed != "" && strings.Contains(strings.ToLower(prose), strings.ToLower(cleanTrimmed)) {
		lines := strings.Split(prose, "\n")
		kept := make([]string, 0, len(lines))
		lowerTrimmed := strings.ToLower(cleanTrimmed)
		for _, ln := range lines {
			if strings.Contains(strings.ToLower(ln), lowerTrimmed) {
				continue
			}
			kept = append(kept, ln)
		}
		prose = strings.TrimSpace(strings.Join(kept, "\n"))
		if prose == "" {
			return trimmedPrefix, hadTrailingSpace
		}
	}

	return prose + "\n\n" + trimmedPrefix, hadTrailingSpace
}

// PenalizeRejected reduces weights on snapshot entries matching the rejected (prefix, completion)
// pair so cancelled or overridden completions immediately stop surfacing.
func PenalizeRejected(snapshot *AdapterSnapshot, prefix, rejected, appBundleID string) *AdapterSnapshot {
	if snapshot == nil {
		return NewBaseSnapshot()
	}
	cleanPrefix := strings.ToLower(strings.TrimSpace(RedactPII(prefix)))
	cleanRejected := strings.ToLower(strings.TrimSpace(RedactPII(rejected)))
	if cleanRejected == "" {
		return snapshot
	}

	if idx := strings.LastIndexByte(cleanPrefix, '\n'); idx >= 0 && idx+1 < len(cleanPrefix) {
		cleanPrefix = strings.TrimSpace(cleanPrefix[idx+1:])
	}
	if len(cleanPrefix) > 64 {
		cleanPrefix = cleanPrefix[len(cleanPrefix)-64:]
	}

	nextEntries := make([]AdapterWeightEntry, len(snapshot.Entries))
	copy(nextEntries, snapshot.Entries)
	changed := false

	for i, e := range nextEntries {
		if e.AppFilter != "" && appBundleID != "" && e.AppFilter != appBundleID {
			continue
		}
		entryPref := strings.ToLower(strings.TrimSpace(e.Prefix))
		entryComp := strings.ToLower(strings.TrimSpace(e.Completion))
		if entryComp == "" {
			continue
		}
		compMatch := entryComp == cleanRejected || strings.HasPrefix(entryComp, cleanRejected) || strings.HasPrefix(cleanRejected, entryComp)
		prefMatch := cleanPrefix == "" || strings.HasSuffix(cleanPrefix, entryPref) || strings.HasSuffix(entryPref, cleanPrefix)
		if compMatch && prefMatch {
			nextWeight := e.Weight - 1.5
			if nextWeight < 0 {
				nextWeight = 0
			}
			if nextWeight != e.Weight {
				nextEntries[i].Weight = nextWeight
				changed = true
			}
		}
	}

	if !changed {
		return snapshot
	}
	return &AdapterSnapshot{
		Meta:    snapshot.Meta,
		Entries: nextEntries,
		RawBlob: snapshot.RawBlob,
	}
}

// LearnFromObservedText extracts recurring phrase pairs from completed user sentences.
// A single observation adds weight 1.8 (warming the base scorer); two observations reach 3.6
// and promote into the <1ms personal dynamic cache (threshold 2.4).
func LearnFromObservedText(snapshot *AdapterSnapshot, text, appBundleID string) *AdapterSnapshot {
	if snapshot == nil {
		snapshot = NewBaseSnapshot()
	}
	clean := strings.TrimSpace(RedactPII(text))
	if len(clean) < 18 || len(clean) > 200 || strings.Contains(clean, "[REDACTED") {
		return snapshot
	}

	words := strings.Fields(clean)
	if len(words) < 4 {
		return snapshot
	}

	var overlay []AdapterWeightEntry
	addSplit := func(splitIdx int) {
		if splitIdx <= 0 || splitIdx >= len(words) {
			return
		}
		pref := strings.Join(words[:splitIdx], " ") + " "
		comp := strings.Join(words[splitIdx:], " ")
		if len(pref) >= 4 && len(comp) >= 4 {
			overlay = append(overlay, AdapterWeightEntry{
				Prefix:     pref,
				Completion: comp,
				Weight:     1.8,
				AppFilter:  appBundleID,
			})
		}
	}

	addSplit(3)
	if half := len(words) / 2; len(words) >= 8 && half != 3 {
		addSplit(half)
	}
	if len(overlay) == 0 {
		return snapshot
	}

	merged := MergeAdapterWeights(snapshot.Entries, overlay)
	return &AdapterSnapshot{
		Meta:    snapshot.Meta,
		Entries: merged,
		RawBlob: snapshot.RawBlob,
	}
}

type rejectEntry struct {
	count      int
	lastSeenAt time.Time
}

type appStats struct {
	accepts int
	rejects int
}

// FeedbackTracker tracks short-term rejection cooldowns and per-app accept/reject ratios
// to suppress repeated bad suggestions and adapt confidence thresholds automatically.
type FeedbackTracker struct {
	mu           sync.RWMutex
	exactRejects map[string]time.Time
	appRejects   map[string]rejectEntry
	appStats     map[string]appStats
}

// NewFeedbackTracker initializes an empty FeedbackTracker.
func NewFeedbackTracker() *FeedbackTracker {
	return &FeedbackTracker{
		exactRejects: make(map[string]time.Time),
		appRejects:   make(map[string]rejectEntry),
		appStats:     make(map[string]appStats),
	}
}

// RecordAccept increments the positive feedback count for appBundleID.
func (f *FeedbackTracker) RecordAccept(appBundleID string) {
	if f == nil {
		return
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	st := f.appStats[appBundleID]
	st.accepts++
	f.appStats[appBundleID] = st
}

// RecordReject records a user cancellation or override for suppression cooldown and per-app gating.
// Normal typing overrides ("override") only suppress the exact rejected phrase in cooldown;
// explicit cancellations ("escape") also track per-app repeat suppression and tighten confidence.
func (f *FeedbackTracker) RecordReject(prefix, suggestion, reason, appBundleID string, now time.Time) {
	if f == nil {
		return
	}
	if now.IsZero() {
		now = time.Now()
	}
	exactKey, appKey := makeRejectKeys(prefix, suggestion, appBundleID)

	f.mu.Lock()
	defer f.mu.Unlock()

	if exactKey != "" {
		if len(f.exactRejects) >= 256 {
			for k, ts := range f.exactRejects {
				if now.Sub(ts) > 15*time.Minute {
					delete(f.exactRejects, k)
				}
			}
			if len(f.exactRejects) >= 256 {
				f.exactRejects = make(map[string]time.Time)
			}
		}
		f.exactRejects[exactKey] = now
	}

	if reason == "override" {
		return
	}

	if appKey != "" {
		if len(f.appRejects) >= 256 {
			for k, entry := range f.appRejects {
				if now.Sub(entry.lastSeenAt) > 30*time.Minute {
					delete(f.appRejects, k)
				}
			}
			if len(f.appRejects) >= 256 {
				f.appRejects = make(map[string]rejectEntry)
			}
		}
		entry := f.appRejects[appKey]
		if now.Sub(entry.lastSeenAt) > 30*time.Minute {
			entry.count = 0
		}
		entry.count++
		entry.lastSeenAt = now
		f.appRejects[appKey] = entry
	}

	st := f.appStats[appBundleID]
	st.rejects++
	f.appStats[appBundleID] = st
}

// IsSuppressed reports true if this exact (prefix, suggestion) was rejected within 15 minutes
// or if this suggestion head was rejected >= 2 times in the same app within 30 minutes.
func (f *FeedbackTracker) IsSuppressed(prefix, suggestion, appBundleID string, now time.Time) bool {
	if f == nil || strings.TrimSpace(suggestion) == "" {
		return false
	}
	if now.IsZero() {
		now = time.Now()
	}
	exactKey, appKey := makeRejectKeys(prefix, suggestion, appBundleID)

	f.mu.RLock()
	defer f.mu.RUnlock()

	if exactKey != "" {
		if ts, ok := f.exactRejects[exactKey]; ok && now.Sub(ts) <= 15*time.Minute {
			return true
		}
	}
	if appKey != "" {
		if entry, ok := f.appRejects[appKey]; ok && entry.count >= 2 && now.Sub(entry.lastSeenAt) <= 30*time.Minute {
			return true
		}
	}
	return false
}

// AdjustedConfidenceConfig tunes logprob confidence thresholds per app based on accept/reject feedback.
func (f *FeedbackTracker) AdjustedConfidenceConfig(base ConfidenceConfig, appBundleID string) ConfidenceConfig {
	if f == nil {
		return base
	}
	f.mu.RLock()
	st := f.appStats[appBundleID]
	f.mu.RUnlock()

	total := st.accepts + st.rejects
	if total < 3 {
		return base
	}

	rejectRate := float64(st.rejects) / float64(total)
	acceptRate := float64(st.accepts) / float64(total)

	cfg := base
	if st.rejects >= 3 && rejectRate > 0.65 {
		cfg.MinFirstTokenLogprob += 0.20
		if cfg.MinFirstTokenLogprob > -2.35 {
			cfg.MinFirstTokenLogprob = -2.35
		}
		cfg.MinMeanLogprob += 0.15
		if cfg.MinMeanLogprob > -1.85 {
			cfg.MinMeanLogprob = -1.85
		}
	} else if st.accepts >= 3 && acceptRate > 0.60 {
		cfg.MinFirstTokenLogprob -= 0.15
		if cfg.MinFirstTokenLogprob < -2.95 {
			cfg.MinFirstTokenLogprob = -2.95
		}
		cfg.MinMeanLogprob -= 0.10
		if cfg.MinMeanLogprob < -2.20 {
			cfg.MinMeanLogprob = -2.20
		}
	}
	return cfg
}

func makeRejectKeys(prefix, suggestion, appBundleID string) (exactKey string, appKey string) {
	cleanSug := strings.ToLower(strings.TrimSpace(RedactPII(suggestion)))
	if cleanSug == "" {
		return "", ""
	}
	sugHead := cleanSug
	if len(sugHead) > 36 {
		sugHead = sugHead[:36]
	}

	cleanPref := strings.ToLower(strings.TrimSpace(RedactPII(prefix)))
	if idx := strings.LastIndexByte(cleanPref, '\n'); idx >= 0 && idx+1 < len(cleanPref) {
		cleanPref = strings.TrimSpace(cleanPref[idx+1:])
	}
	if len(cleanPref) > 32 {
		cleanPref = cleanPref[len(cleanPref)-32:]
	}

	if cleanPref != "" {
		exactKey = appBundleID + "|" + cleanPref + "|" + sugHead
	}
	appKey = appBundleID + "|" + sugHead
	return exactKey, appKey
}

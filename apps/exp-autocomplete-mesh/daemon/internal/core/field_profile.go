package core

import (
	"regexp"
	"strings"
)

// PersonalProfile holds local-only user facts for form-field completion.
// Stored solely in the local 0600 profile.json and never uploaded to any cloud.
type PersonalProfile struct {
	FullName     string            `json:"full_name"`
	FirstName    string            `json:"first_name"`
	LastName     string            `json:"last_name"`
	Email        string            `json:"email"`
	Phone        string            `json:"phone"`
	GitHub       string            `json:"github"`
	LinkedIn     string            `json:"linkedin"`
	Website      string            `json:"website"`
	Company      string            `json:"company"`
	Role         string            `json:"role"`
	City         string            `json:"city"`
	CustomFields map[string]string `json:"custom_fields,omitempty"`
}

var (
	ticketPattern = regexp.MustCompile(`\b[A-Z]{2,6}-\d+\b`)
	urlPattern    = regexp.MustCompile(`https?://[^\s\)\]>,"']+`)
	handlePattern = regexp.MustCompile(`@[a-zA-Z0-9][a-zA-Z0-9._-]{1,38}`)
)

type fieldRule struct {
	keywords []string
	value    func(p *PersonalProfile) string
}

var semanticFieldRules = []fieldRule{
	{keywords: []string{"email", "e-mail", "mail address"}, value: func(p *PersonalProfile) string { return p.Email }},
	{keywords: []string{"first name", "given name", "fname"}, value: func(p *PersonalProfile) string { return p.FirstName }},
	{keywords: []string{"last name", "family name", "surname", "lname"}, value: func(p *PersonalProfile) string { return p.LastName }},
	{keywords: []string{"full name", "your name", "name"}, value: func(p *PersonalProfile) string { return p.FullName }},
	{keywords: []string{"phone", "mobile", "telephone", "cell"}, value: func(p *PersonalProfile) string { return p.Phone }},
	{keywords: []string{"github"}, value: func(p *PersonalProfile) string { return p.GitHub }},
	{keywords: []string{"linkedin"}, value: func(p *PersonalProfile) string { return p.LinkedIn }},
	{keywords: []string{"website", "portfolio", "homepage", "personal site", "url"}, value: func(p *PersonalProfile) string { return p.Website }},
	{keywords: []string{"company", "organization", "org", "employer"}, value: func(p *PersonalProfile) string { return p.Company }},
	{keywords: []string{"job title", "role", "position", "occupation"}, value: func(p *PersonalProfile) string { return p.Role }},
	{keywords: []string{"city", "location", "hometown"}, value: func(p *PersonalProfile) string { return p.City }},
}

// MatchFieldAndActivityCompletion attempts to fulfill a completion using form-field
// semantics (AX labels, placeholders, OCR labels) + PersonalProfile or volatile
// active window/OCR working memory (ticket IDs, URLs, handles).
func MatchFieldAndActivityCompletion(profile *PersonalProfile, req CompletionRequest) string {
	// 1. Check custom & semantic profile fields against form metadata / OCR labels.
	if profile != nil {
		labelSignal := normalizeFieldSignal(req.FieldLabel, req.Placeholder, req.OCRContext)
		if labelSignal != "" {
			if val := matchProfileValue(profile, labelSignal); val != "" {
				if completion := remainingSuffix(req.Prefix, val); completion != "" {
					return truncateByTokens(completion, req.MaxTokens)
				}
			}
		}
	}

	// 2. Active working-memory entities (tickets, URLs, @handles) from ActivityContext, OCRContext, WindowTitle.
	entities := extractContextEntities(req.ActivityContext, req.OCRContext, req.WindowTitle)
	if len(entities) > 0 {
		labelLower := strings.ToLower(strings.TrimSpace(req.FieldLabel + " " + req.Placeholder + " " + req.OCRContext))
		trimmedPrefix := strings.TrimSpace(req.Prefix)

		// Empty field labeled for ticket/issue/reference/subject/URL can suggest the most recent active entity.
		if trimmedPrefix == "" && labelLower != "" {
			if candidate := matchEmptyEntityField(labelLower, entities, req.WindowTitle); candidate != "" {
				return truncateByTokens(candidate, req.MaxTokens)
			}
		}

		// Partial prefix matching against any active entity (e.g. "STE-" -> "68", "https://lin" -> "...").
		if token := trailingToken(req.Prefix); len(token) >= 2 {
			for _, entity := range entities {
				if rem := remainingSuffix(token, entity); rem != "" {
					return truncateByTokens(rem, req.MaxTokens)
				}
			}
		}
	}

	return ""
}

func normalizeFieldSignal(fieldLabel, placeholder, ocrContext string) string {
	parts := make([]string, 0, 3)
	for _, s := range []string{fieldLabel, placeholder, ocrContext} {
		trimmed := strings.TrimSpace(s)
		if trimmed != "" {
			parts = append(parts, trimmed)
		}
	}
	if len(parts) == 0 {
		return ""
	}
	joined := strings.ToLower(strings.Join(parts, " "))
	replacer := strings.NewReplacer("*", " ", ":", " ", "_", " ", "-", " ", "(", " ", ")", " ")
	return strings.Join(strings.Fields(replacer.Replace(joined)), " ")
}

func matchProfileValue(profile *PersonalProfile, signal string) string {
	for key, val := range profile.CustomFields {
		normKey := strings.ToLower(strings.TrimSpace(key))
		if normKey != "" && strings.TrimSpace(val) != "" && strings.Contains(signal, normKey) {
			return strings.TrimSpace(val)
		}
	}
	for _, rule := range semanticFieldRules {
		for _, kw := range rule.keywords {
			if containsKeyword(signal, kw) {
				if val := strings.TrimSpace(rule.value(profile)); val != "" {
					return val
				}
			}
		}
	}
	return ""
}

func containsKeyword(signal, kw string) bool {
	if signal == kw {
		return true
	}
	if strings.Contains(kw, " ") {
		return strings.Contains(signal, kw)
	}
	for _, tok := range strings.Fields(signal) {
		if tok == kw {
			return true
		}
	}
	return false
}

func remainingSuffix(prefix, target string) string {
	target = strings.TrimSpace(target)
	if target == "" {
		return ""
	}
	if prefix == "" {
		return target
	}
	lowerPrefix := strings.ToLower(prefix)
	lowerTarget := strings.ToLower(target)
	if strings.HasPrefix(lowerTarget, lowerPrefix) && len(prefix) < len(target) {
		return target[len(prefix):]
	}
	return ""
}

func extractContextEntities(sources ...string) []string {
	seen := make(map[string]struct{})
	var out []string
	add := func(s string) {
		s = strings.TrimRight(strings.TrimSpace(s), ".,;:")
		if s == "" {
			return
		}
		if _, ok := seen[s]; ok {
			return
		}
		seen[s] = struct{}{}
		out = append(out, s)
	}

	for _, src := range sources {
		if src == "" {
			continue
		}
		for _, m := range ticketPattern.FindAllString(src, 8) {
			add(m)
		}
		for _, m := range urlPattern.FindAllString(src, 8) {
			add(m)
		}
		for _, m := range handlePattern.FindAllString(src, 8) {
			add(m)
		}
	}
	return out
}

func matchEmptyEntityField(labelLower string, entities []string, windowTitle string) string {
	switch {
	case strings.Contains(labelLower, "ticket") || strings.Contains(labelLower, "issue"):
		for _, e := range entities {
			if ticketPattern.MatchString(e) {
				return e
			}
		}
	case strings.Contains(labelLower, "url") || strings.Contains(labelLower, "link"):
		for _, e := range entities {
			if strings.HasPrefix(e, "http") {
				return e
			}
		}
	case strings.Contains(labelLower, "subject") || strings.Contains(labelLower, "title"):
		if title := strings.TrimSpace(windowTitle); title != "" && len(title) <= 80 {
			return title
		}
	}
	return ""
}

func trailingToken(prefix string) string {
	if prefix == "" {
		return ""
	}
	idx := strings.LastIndexAny(prefix, " \t\n\r")
	if idx < 0 {
		return prefix
	}
	return prefix[idx+1:]
}

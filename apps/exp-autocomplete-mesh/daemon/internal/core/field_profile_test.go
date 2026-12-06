package core

import "testing"

func testProfile() *PersonalProfile {
	return &PersonalProfile{
		FullName:  "Stefan Cross",
		FirstName: "Stefan",
		LastName:  "Cross",
		Email:     "stefan@example.org",
		Phone:     "+1-555-0199",
		GitHub:    "https://github.com/sheldoncrosss",
		LinkedIn:  "https://linkedin.com/in/sheldoncrosss",
		Website:   "https://stefan.dev",
		Company:   "Company of One",
		Role:      "Staff Engineer",
		City:      "San Francisco",
		CustomFields: map[string]string{
			"discord handle": "@sheldoncross",
		},
	}
}

func TestMatchEmptyFormFields(t *testing.T) {
	p := testProfile()

	cases := []struct {
		name string
		req  CompletionRequest
		want string
	}{
		{
			name: "empty email field via OCR label only",
			req: CompletionRequest{
				Prefix:     "",
				OCRContext: "Email Address *",
			},
			want: "stefan@example.org",
		},
		{
			name: "empty first name via AX placeholder",
			req: CompletionRequest{
				Prefix:      "",
				Placeholder: "Enter your first name",
			},
			want: "Stefan",
		},
		{
			name: "empty full name via AX label",
			req: CompletionRequest{
				Prefix:     "",
				FieldLabel: "Full Name:",
			},
			want: "Stefan Cross",
		},
		{
			name: "empty custom field",
			req: CompletionRequest{
				Prefix:     "",
				FieldLabel: "Discord Handle",
			},
			want: "@sheldoncross",
		},
		{
			name: "partial prefix inside form field trims overlap",
			req: CompletionRequest{
				Prefix:     "stef",
				FieldLabel: "Email Address",
			},
			want: "an@example.org",
		},
		{
			name: "exact value already typed returns empty",
			req: CompletionRequest{
				Prefix:     "stefan@example.org",
				FieldLabel: "Email Address",
			},
			want: "",
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got := MatchFieldAndActivityCompletion(p, tc.req)
			if got != tc.want {
				t.Fatalf("got %q, want %q", got, tc.want)
			}
		})
	}
}

func TestMatchActivePersonalContextEntities(t *testing.T) {
	p := testProfile()

	gotTicket := MatchFieldAndActivityCompletion(p, CompletionRequest{
		Prefix:          "Linking STE-",
		ActivityContext: "Linear: STE-68 Sovereign Cross-Platform Autocomplete Mesh",
	})
	if gotTicket != "68" {
		t.Fatalf("expected ticket suffix %q, got %q", "68", gotTicket)
	}

	gotEmptyTicket := MatchFieldAndActivityCompletion(p, CompletionRequest{
		Prefix:          "",
		OCRContext:      "Ticket ID",
		ActivityContext: "Linear: STE-68 Sovereign Cross-Platform Autocomplete Mesh",
	})
	if gotEmptyTicket != "STE-68" {
		t.Fatalf("expected empty ticket field completion %q, got %q", "STE-68", gotEmptyTicket)
	}

	gotURL := MatchFieldAndActivityCompletion(p, CompletionRequest{
		Prefix:     "See https://lin",
		OCRContext: "Issue URL https://linear.app/stefswork/issue/STE-68",
	})
	if gotURL != "ear.app/stefswork/issue/STE-68" {
		t.Fatalf("expected URL suffix, got %q", gotURL)
	}
}

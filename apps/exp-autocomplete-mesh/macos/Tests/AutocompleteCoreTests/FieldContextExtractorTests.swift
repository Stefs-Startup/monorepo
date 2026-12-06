import Testing
@testable import AutocompleteCore

@Suite("FieldContextExtractor Tests")
struct FieldContextExtractorTests {
    @Test("Combines AX label, placeholder, window title, and OCR lines cleanly")
    func combinesAXAndOCRSignals() {
        let ctx = FieldContextExtractor.extract(
            axTitle: "Email",
            axDescription: "email",
            axPlaceholder: "you@company.com",
            axTitleElementText: "Email Address*",
            windowTitle: "  Sign Up — Acme Portal \n ",
            nearbyLabels: ["*", "Email Address*", "Work Contact"],
            ocrLines: ["Email Address*", "Work Contact", "Submit"]
        )

        #expect(ctx.fieldLabel == "Email Address* Email")
        #expect(ctx.placeholder == "you@company.com")
        #expect(ctx.windowTitle == "Sign Up — Acme Portal")
        #expect(ctx.ocrSnippet == "Email Address* | Work Contact | Submit")
        #expect(ctx.hasFieldSignal)
    }

    @Test("Empty inputs report no field signal")
    func emptyInputs() {
        let ctx = FieldContextExtractor.extract(
            axTitle: "   ",
            axDescription: nil,
            axPlaceholder: "",
            axTitleElementText: nil,
            windowTitle: "Notes",
            nearbyLabels: ["*"],
            ocrLines: []
        )

        #expect(ctx.fieldLabel == "")
        #expect(ctx.placeholder == "")
        #expect(ctx.ocrSnippet == "")
        #expect(!ctx.hasFieldSignal)
    }

    @Test("extractCompletedSentence isolates latest completed natural sentence")
    func extractsCompletedSentence() {
        #expect(FieldContextExtractor.extractCompletedSentence(from: "Too short.") == nil)
        #expect(FieldContextExtractor.extractCompletedSentence(from: "Still typing this sentence") == nil)
        #expect(
            FieldContextExtractor.extractCompletedSentence(from: "First done. Can we meet tomorrow afternoon? ")
            == "Can we meet tomorrow afternoon?"
        )
        #expect(
            FieldContextExtractor.extractCompletedSentence(from: "Let us deploy this update now", submitted: true)
            == "Let us deploy this update now"
        )
    }
}

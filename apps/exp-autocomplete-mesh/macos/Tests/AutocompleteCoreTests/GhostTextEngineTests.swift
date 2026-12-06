import CoreGraphics
import Testing
@testable import AutocompleteCore

@Suite("GhostTextEngineTests")
struct GhostTextEngineTests {
    @Test("trimOverlap removes matching prefix suffix from suggestion")
    func trimOverlapRemovesMatchingPrefixSuffix() {
        #expect(
            GhostTextEngine.trimOverlap(prefix: "func hel", suggestion: "hello()") == "lo()"
        )
        #expect(
            GhostTextEngine.trimOverlap(prefix: "let value = foo.", suggestion: "foo.bar()") == "bar()"
        )
        #expect(
            GhostTextEngine.trimOverlap(prefix: "return ", suggestion: "nil") == "nil"
        )
        #expect(
            GhostTextEngine.trimOverlap(prefix: "exact", suggestion: "exact") == ""
        )
    }

    @Test("Debounce window and empty prefix gating")
    func debounceWindowAndEmptyPrefix() {
        var engine = GhostTextEngine(debounceWindowMs: 40)
        #expect(!engine.shouldRequestCompletion(prefix: "\n  \n", nowMs: 100))
        #expect(engine.shouldRequestCompletion(prefix: "let x", nowMs: 100))

        engine.handle(.inputChanged(
            prefix: "let x",
            appBundleId: "com.test.app",
            caretPoint: CGPoint(x: 100, y: 200),
            timestampMs: 1000
        ))

        #expect(!engine.shouldRequestCompletion(prefix: "let x", nowMs: 1020))
        #expect(engine.shouldRequestCompletion(prefix: "let x", nowMs: 1040))
    }

    @Test("State machine suggest and accept lifecycle")
    func stateMachineSuggestAndAcceptLifecycle() throws {
        var engine = GhostTextEngine()
        #expect(engine.state == .idle)

        let effects1 = engine.handle(.completionReceived(
            prefix: "ret",
            rawSuggestion: "return true",
            caretPoint: CGPoint(x: 300, y: 400),
            latencyMs: 3.5,
            adapterVersion: "v1.0.0",
            appBundleId: "com.apple.dt.Xcode",
            timestampMs: 2000
        ))

        #expect(effects1 == [
            .showOverlay(suggestion: "urn true", caretPoint: CGPoint(x: 300, y: 400))
        ])

        guard case let .suggesting(ctx) = engine.state else {
            Issue.record("Expected suggesting state")
            return
        }
        #expect(ctx.suggestion == "urn true")
        #expect(ctx.withinLatencyBudget)
        #expect(engine.metrics.totalCompletions == 1)
        #expect(engine.metrics.budgetViolations == 0)

        let effects2 = engine.handle(.acceptPressed(timestampMs: 2100))
        #expect(effects2 == [
            .hideOverlay,
            .insertText("urn true"),
            .sendAcceptTelemetry(
                prefix: "ret",
                completion: "urn true",
                appBundleId: "com.apple.dt.Xcode"
            ),
        ])
        guard case let .accepted(accepted) = engine.state else {
            Issue.record("Expected accepted state")
            return
        }
        #expect(accepted.completion == "urn true")
    }

    @Test("State machine dismiss and latency violation tracking")
    func stateMachineDismissAndLatencyViolationTracking() {
        var engine = GhostTextEngine()
        _ = engine.handle(.completionReceived(
            prefix: "hello ",
            rawSuggestion: "world",
            caretPoint: CGPoint(x: 50, y: 50),
            latencyMs: 75.0,
            adapterVersion: "v1.0.0",
            appBundleId: "com.test.app",
            timestampMs: 500
        ))

        guard case let .suggesting(ctx) = engine.state else {
            Issue.record("Expected suggesting state")
            return
        }
        #expect(!ctx.withinLatencyBudget)
        #expect(engine.metrics.budgetViolations == 1)
        #expect(engine.metrics.maxLatencyMs == 75.0)

        let dismissEffects = engine.handle(.dismissPressed)
        #expect(dismissEffects == [
            .hideOverlay,
            .sendRejectTelemetry(
                prefix: "hello ",
                completion: "world",
                reason: "escape",
                appBundleId: "com.test.app"
            ),
        ])
        #expect(engine.state == .dismissed(.userEscape))
    }

    @Test("Type-through keeps suggestion steady without flicker and hides on divergence")
    func typeThroughKeepsOverlaySteady() {
        var engine = GhostTextEngine()
        _ = engine.handle(.completionReceived(
            prefix: "Thank you ",
            rawSuggestion: "for reaching out",
            caretPoint: CGPoint(x: 100, y: 200),
            latencyMs: 5.0,
            adapterVersion: "v1.0.0",
            appBundleId: "com.apple.Notes",
            timestampMs: 1000
        ))

        let typeEffects = engine.handle(.inputChanged(
            prefix: "Thank you for ",
            appBundleId: "com.apple.Notes",
            caretPoint: CGPoint(x: 120, y: 200),
            timestampMs: 1050
        ))
        #expect(typeEffects == [
            .showOverlay(suggestion: "reaching out", caretPoint: CGPoint(x: 120, y: 200))
        ])
        if case let .suggesting(ctx) = engine.state {
            #expect(ctx.suggestion == "reaching out")
        } else {
            Issue.record("Expected suggesting state after matching type-through")
        }

        let divergeEffects = engine.handle(.inputChanged(
            prefix: "Thank you for x",
            appBundleId: "com.apple.Notes",
            caretPoint: CGPoint(x: 125, y: 200),
            timestampMs: 1100
        ))
        #expect(divergeEffects == [
            .hideOverlay,
            .sendRejectTelemetry(
                prefix: "Thank you for ",
                completion: "reaching out",
                reason: "override",
                appBundleId: "com.apple.Notes"
            ),
        ])
        #expect(engine.state == .dismissed(.inputChanged))

        // Backspace or switching apps hides overlay without reporting an override rejection
        _ = engine.handle(.completionReceived(
            prefix: "Hello ",
            rawSuggestion: "world",
            caretPoint: CGPoint(x: 10, y: 10),
            latencyMs: 4.0,
            adapterVersion: "v1.0.0",
            appBundleId: "com.apple.Notes",
            timestampMs: 1200
        ))
        let switchEffects = engine.handle(.inputChanged(
            prefix: "Other ",
            appBundleId: "com.google.Chrome",
            caretPoint: CGPoint(x: 20, y: 20),
            timestampMs: 1250
        ))
        #expect(switchEffects == [.hideOverlay])
    }

    @Test("realignSuggestion aligns in-flight responses against ongoing typing")
    func realignSuggestionHandlesInFlightTyping() {
        #expect(
            GhostTextEngine.realignSuggestion(
                requestPrefix: "Yes, I ",
                currentPrefix: "Yes, I ",
                suggestion: "will help you."
            ) == "will help you."
        )
        #expect(
            GhostTextEngine.realignSuggestion(
                requestPrefix: "Yes, I ",
                currentPrefix: "Yes, I will ",
                suggestion: "will help you."
            ) == "help you."
        )
        #expect(
            GhostTextEngine.realignSuggestion(
                requestPrefix: "Yes, I ",
                currentPrefix: "Yes, I will help you.",
                suggestion: "will help you."
            ) == nil
        )
        #expect(
            GhostTextEngine.realignSuggestion(
                requestPrefix: "Yes, I ",
                currentPrefix: "Yes, I want ",
                suggestion: "will help you."
            ) == nil
        )
    }
}

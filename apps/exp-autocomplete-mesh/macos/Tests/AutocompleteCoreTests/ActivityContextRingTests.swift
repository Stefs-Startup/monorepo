import Testing
@testable import AutocompleteCore

@Suite("ActivityContextRing Tests")
struct ActivityContextRingTests {
    @Test("Ignores excluded sensitive apps")
    func ignoresExcludedApps() {
        var ring = ActivityContextRing(maxEntries: 4)
        ring.record(
            appBundleId: "com.1password.1password",
            windowTitle: "Vault Item",
            snippet: "super-secret-password",
            timestampMs: 100
        )
        #expect(ring.snapshots.isEmpty)
        #expect(ring.compactSummary() == "")
    }

    @Test("Deduplicates window titles and enforces ring capacity")
    func deduplicatesAndEvicts() {
        var ring = ActivityContextRing(maxEntries: 2, maxSnippetChars: 40)
        ring.record(appBundleId: "com.linear", windowTitle: "STE-68", snippet: "Autocomp", timestampMs: 1)
        ring.record(appBundleId: "com.apple.Notes", windowTitle: "Notes", snippet: "Draft", timestampMs: 2)
        ring.record(appBundleId: "com.linear", windowTitle: "STE-68", snippet: "Updated STE-68", timestampMs: 3)

        #expect(ring.snapshots.count == 2)
        #expect(ring.snapshots.last?.snippet == "Updated STE-68")
        #expect(ring.compactSummary().contains("STE-68: Updated STE-68"))
    }
}

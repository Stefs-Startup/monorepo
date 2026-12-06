import Foundation

public struct ActivitySnapshot: Equatable, Sendable {
    public let appBundleId: String
    public let windowTitle: String
    public let snippet: String
    public let timestampMs: Int64

    public init(
        appBundleId: String,
        windowTitle: String,
        snippet: String,
        timestampMs: Int64
    ) {
        self.appBundleId = appBundleId
        self.windowTitle = windowTitle
        self.snippet = snippet
        self.timestampMs = timestampMs
    }
}

/// Strictly bounded volatile-RAM ring of recent non-excluded active window contexts.
/// Never persisted to disk.
public struct ActivityContextRing: Equatable, Sendable {
    public private(set) var snapshots: [ActivitySnapshot] = []
    public let maxEntries: Int
    public let maxSnippetChars: Int

    public init(maxEntries: Int = 8, maxSnippetChars: Int = 220) {
        self.maxEntries = max(1, maxEntries)
        self.maxSnippetChars = max(32, maxSnippetChars)
    }

    public mutating func record(
        appBundleId: String,
        windowTitle: String,
        snippet: String,
        timestampMs: Int64,
        excludedBundleIDs: Set<String> = SensitiveAppOption.defaultExcludedBundleIDs
    ) {
        guard !appBundleId.isEmpty else { return }
        if OnboardingState.shouldSuppressCapture(bundleId: appBundleId, excludedBundleIDs: excludedBundleIDs) {
            return
        }

        let cleanTitle = windowTitle.trimmingCharacters(in: .whitespacesAndNewlines)
        let cleanSnippet = snippet
            .components(separatedBy: .whitespacesAndNewlines)
            .filter { !$0.isEmpty }
            .joined(separator: " ")
        guard !cleanTitle.isEmpty || !cleanSnippet.isEmpty else { return }

        let boundedSnippet = cleanSnippet.count > maxSnippetChars
            ? String(cleanSnippet.prefix(maxSnippetChars))
            : cleanSnippet

        // Deduplicate by (appBundleId, windowTitle) and promote to newest
        snapshots.removeAll { $0.appBundleId == appBundleId && $0.windowTitle == cleanTitle }
        snapshots.append(ActivitySnapshot(
            appBundleId: appBundleId,
            windowTitle: cleanTitle,
            snippet: boundedSnippet,
            timestampMs: timestampMs
        ))

        if snapshots.count > maxEntries {
            snapshots.removeFirst(snapshots.count - maxEntries)
        }
    }

    public mutating func clear() {
        snapshots.removeAll()
    }

    public func compactSummary(maxChars: Int = 480) -> String {
        guard !snapshots.isEmpty, maxChars > 0 else { return "" }
        var lines: [String] = []
        for snap in snapshots.reversed() {
            var line = snap.windowTitle
            if !snap.snippet.isEmpty {
                line = line.isEmpty ? snap.snippet : "\(line): \(snap.snippet)"
            }
            if !line.isEmpty {
                lines.append(line)
            }
        }
        let joined = lines.joined(separator: " | ")
        if joined.count <= maxChars {
            return joined
        }
        return String(joined.prefix(maxChars))
    }
}

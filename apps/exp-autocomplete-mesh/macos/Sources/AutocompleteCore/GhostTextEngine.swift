import CoreGraphics
import Foundation

public struct SuggestionContext: Equatable, Sendable {
    public let prefix: String
    public let suggestion: String
    public let caretPoint: CGPoint
    public let latencyMs: Double
    public let withinLatencyBudget: Bool
    public let adapterVersion: String
    public let appBundleId: String
    public let timestampMs: Int64

    public init(
        prefix: String,
        suggestion: String,
        caretPoint: CGPoint,
        latencyMs: Double,
        withinLatencyBudget: Bool,
        adapterVersion: String,
        appBundleId: String,
        timestampMs: Int64
    ) {
        self.prefix = prefix
        self.suggestion = suggestion
        self.caretPoint = caretPoint
        self.latencyMs = latencyMs
        self.withinLatencyBudget = withinLatencyBudget
        self.adapterVersion = adapterVersion
        self.appBundleId = appBundleId
        self.timestampMs = timestampMs
    }
}

public struct AcceptedContext: Equatable, Sendable {
    public let prefix: String
    public let completion: String
    public let appBundleId: String
    public let timestampMs: Int64

    public init(
        prefix: String,
        completion: String,
        appBundleId: String,
        timestampMs: Int64
    ) {
        self.prefix = prefix
        self.completion = completion
        self.appBundleId = appBundleId
        self.timestampMs = timestampMs
    }
}

public enum DismissReason: String, Equatable, Sendable {
    case userEscape
    case inputChanged
    case emptySuggestion
    case reset
}

public enum GhostTextState: Equatable, Sendable {
    case idle
    case suggesting(SuggestionContext)
    case accepted(AcceptedContext)
    case dismissed(DismissReason)
}

public enum GhostTextEvent: Equatable, Sendable {
    case inputChanged(prefix: String, appBundleId: String, caretPoint: CGPoint, timestampMs: Int64)
    case completionReceived(
        prefix: String,
        rawSuggestion: String,
        caretPoint: CGPoint,
        latencyMs: Double,
        adapterVersion: String,
        appBundleId: String,
        timestampMs: Int64
    )
    case acceptPressed(timestampMs: Int64)
    case dismissPressed
    case reset
}

public enum GhostTextEffect: Equatable, Sendable {
    case showOverlay(suggestion: String, caretPoint: CGPoint)
    case hideOverlay
    case insertText(String)
    case sendAcceptTelemetry(prefix: String, completion: String, appBundleId: String)
    case sendRejectTelemetry(prefix: String, completion: String, reason: String, appBundleId: String)
}

public struct LatencyBudgetMetrics: Equatable, Sendable {
    public static let defaultBudgetMs: Double = 60.0

    public let budgetMs: Double
    public let totalCompletions: Int
    public let budgetViolations: Int
    public let lastLatencyMs: Double?
    public let maxLatencyMs: Double?
    public let lastWithinBudget: Bool

    public init(
        budgetMs: Double = LatencyBudgetMetrics.defaultBudgetMs,
        totalCompletions: Int = 0,
        budgetViolations: Int = 0,
        lastLatencyMs: Double? = nil,
        maxLatencyMs: Double? = nil,
        lastWithinBudget: Bool = true
    ) {
        self.budgetMs = budgetMs
        self.totalCompletions = totalCompletions
        self.budgetViolations = budgetViolations
        self.lastLatencyMs = lastLatencyMs
        self.maxLatencyMs = maxLatencyMs
        self.lastWithinBudget = lastWithinBudget
    }

    public func recording(latencyMs: Double) -> LatencyBudgetMetrics {
        let within = latencyMs < budgetMs
        let nextViolations = budgetViolations + (within ? 0 : 1)
        let nextMax = maxLatencyMs.map { max($0, latencyMs) } ?? latencyMs
        return LatencyBudgetMetrics(
            budgetMs: budgetMs,
            totalCompletions: totalCompletions + 1,
            budgetViolations: nextViolations,
            lastLatencyMs: latencyMs,
            maxLatencyMs: nextMax,
            lastWithinBudget: within
        )
    }
}

public struct GhostTextEngine: Equatable, Sendable {
    public private(set) var state: GhostTextState
    public private(set) var metrics: LatencyBudgetMetrics
    public let debounceWindowMs: Int64
    public private(set) var lastInputTimestampMs: Int64?

    public init(
        state: GhostTextState = .idle,
        metrics: LatencyBudgetMetrics = LatencyBudgetMetrics(),
        debounceWindowMs: Int64 = 35,
        lastInputTimestampMs: Int64? = nil
    ) {
        self.state = state
        self.metrics = metrics
        self.debounceWindowMs = debounceWindowMs
        self.lastInputTimestampMs = lastInputTimestampMs
    }

    /// Trims any overlapping suffix of `prefix` that matches a prefix of `suggestion`.
    /// For example, prefix `"func hel"` and suggestion `"hello()"` yields `"lo()"`.
    public static func trimOverlap(prefix: String, suggestion: String) -> String {
        guard !prefix.isEmpty, !suggestion.isEmpty else {
            return suggestion
        }
        let prefixChars = Array(prefix)
        let suggestionChars = Array(suggestion)
        let maxOverlap = min(prefixChars.count, suggestionChars.count)

        for overlapLength in stride(from: maxOverlap, through: 1, by: -1) {
            let prefixTail = prefixChars[(prefixChars.count - overlapLength)..<prefixChars.count]
            let suggestionHead = suggestionChars[0..<overlapLength]
            if prefixTail.elementsEqual(suggestionHead) {
                return String(suggestionChars[overlapLength...])
            }
        }
        return suggestion
    }

    /// Re-aligns an in-flight completion computed for `requestPrefix` against the user's latest
    /// `currentPrefix`. Returns the remaining suffix if the user typed through the suggestion,
    /// or `nil` if the user diverged or already consumed the full suggestion.
    public static func realignSuggestion(
        requestPrefix: String,
        currentPrefix: String,
        suggestion: String
    ) -> String? {
        guard !suggestion.isEmpty else { return nil }
        if currentPrefix == requestPrefix {
            return suggestion
        }
        guard currentPrefix.count > requestPrefix.count,
              currentPrefix.hasPrefix(requestPrefix)
        else {
            return nil
        }
        let typedDelta = String(currentPrefix.dropFirst(requestPrefix.count))
        guard suggestion.hasPrefix(typedDelta) else {
            return nil
        }
        let remaining = String(suggestion.dropFirst(typedDelta.count))
        return remaining.isEmpty ? nil : remaining
    }

    /// Returns true when the prefix is non-empty and the debounce window has elapsed.
    public func shouldRequestCompletion(prefix: String, nowMs: Int64) -> Bool {
        guard !prefix.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            return false
        }
        guard let lastInput = lastInputTimestampMs else {
            return true
        }
        return (nowMs - lastInput) >= debounceWindowMs
    }

    @discardableResult
    public mutating func handle(_ event: GhostTextEvent) -> [GhostTextEffect] {
        switch event {
        case let .inputChanged(prefix: newPrefix, appBundleId: newBundleId, caretPoint: newCaretPoint, timestampMs: timestampMs):
            lastInputTimestampMs = timestampMs
            if case let .suggesting(ctx) = state {
                // Keep overlay steady (zero flicker) when the user types through the active suggestion
                if ctx.appBundleId == newBundleId,
                   newPrefix.count > ctx.prefix.count,
                   newPrefix.hasPrefix(ctx.prefix)
                {
                    let typedDelta = String(newPrefix.dropFirst(ctx.prefix.count))
                    if ctx.suggestion.hasPrefix(typedDelta) {
                        let remaining = String(ctx.suggestion.dropFirst(typedDelta.count))
                        if remaining.isEmpty {
                            state = .idle
                            return [.hideOverlay]
                        }
                        let updatedCtx = SuggestionContext(
                            prefix: newPrefix,
                            suggestion: remaining,
                            caretPoint: newCaretPoint,
                            latencyMs: ctx.latencyMs,
                            withinLatencyBudget: ctx.withinLatencyBudget,
                            adapterVersion: ctx.adapterVersion,
                            appBundleId: ctx.appBundleId,
                            timestampMs: timestampMs
                        )
                        state = .suggesting(updatedCtx)
                        return [.showOverlay(suggestion: remaining, caretPoint: newCaretPoint)]
                    }
                }
                state = .dismissed(.inputChanged)
                if ctx.appBundleId == newBundleId, newPrefix.count > ctx.prefix.count {
                    return [
                        .hideOverlay,
                        .sendRejectTelemetry(
                            prefix: ctx.prefix,
                            completion: ctx.suggestion,
                            reason: "override",
                            appBundleId: ctx.appBundleId
                        ),
                    ]
                }
                return [.hideOverlay]
            }
            if case .accepted = state {
                state = .idle
            } else if case .dismissed = state {
                state = .idle
            }
            return []

        case let .completionReceived(
            prefix: prefix,
            rawSuggestion: rawSuggestion,
            caretPoint: caretPoint,
            latencyMs: latencyMs,
            adapterVersion: adapterVersion,
            appBundleId: appBundleId,
            timestampMs: timestampMs
        ):
            metrics = metrics.recording(latencyMs: latencyMs)
            let trimmed = Self.trimOverlap(prefix: prefix, suggestion: rawSuggestion)
            guard !trimmed.isEmpty else {
                state = .dismissed(.emptySuggestion)
                return [.hideOverlay]
            }

            let withinBudget = latencyMs < metrics.budgetMs
            let context = SuggestionContext(
                prefix: prefix,
                suggestion: trimmed,
                caretPoint: caretPoint,
                latencyMs: latencyMs,
                withinLatencyBudget: withinBudget,
                adapterVersion: adapterVersion,
                appBundleId: appBundleId,
                timestampMs: timestampMs
            )
            state = .suggesting(context)
            return [.showOverlay(suggestion: trimmed, caretPoint: caretPoint)]

        case let .acceptPressed(timestampMs: timestampMs):
            guard case let .suggesting(context) = state else {
                return []
            }
            let accepted = AcceptedContext(
                prefix: context.prefix,
                completion: context.suggestion,
                appBundleId: context.appBundleId,
                timestampMs: timestampMs
            )
            state = .accepted(accepted)
            return [
                .hideOverlay,
                .insertText(context.suggestion),
                .sendAcceptTelemetry(
                    prefix: context.prefix,
                    completion: context.suggestion,
                    appBundleId: context.appBundleId
                ),
            ]

        case .dismissPressed:
            switch state {
            case let .suggesting(context):
                state = .dismissed(.userEscape)
                return [
                    .hideOverlay,
                    .sendRejectTelemetry(
                        prefix: context.prefix,
                        completion: context.suggestion,
                        reason: "escape",
                        appBundleId: context.appBundleId
                    ),
                ]
            case .idle, .accepted, .dismissed:
                return []
            }

        case .reset:
            let wasSuggesting: Bool
            if case .suggesting = state {
                wasSuggesting = true
            } else {
                wasSuggesting = false
            }
            state = .idle
            return wasSuggesting ? [.hideOverlay] : []
        }
    }
}

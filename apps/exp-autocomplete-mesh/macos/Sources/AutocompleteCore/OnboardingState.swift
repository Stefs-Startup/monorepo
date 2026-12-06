import Foundation

public enum OnboardingStep: Int, CaseIterable, Comparable, Equatable, Sendable {
    case welcome = 1
    case permissions = 2
    case playground = 3
    case guardrails = 4
    case complete = 5

    public static func < (lhs: OnboardingStep, rhs: OnboardingStep) -> Bool {
        lhs.rawValue < rhs.rawValue
    }

    public static let totalSteps = 5

    public var stepNumber: Int { rawValue }

    public var title: String {
        switch self {
        case .welcome:
            return "Welcome & Privacy"
        case .permissions:
            return "Accessibility Permission"
        case .playground:
            return "Interactive Playground"
        case .guardrails:
            return "Privacy Guardrails & Hotkeys"
        case .complete:
            return "All Set!"
        }
    }

    public var nextStep: OnboardingStep? {
        OnboardingStep(rawValue: rawValue + 1)
    }

    public var previousStep: OnboardingStep? {
        OnboardingStep(rawValue: rawValue - 1)
    }
}

public struct SensitiveAppOption: Equatable, Identifiable, Sendable {
    public let bundleId: String
    public let displayName: String
    public var isExcluded: Bool

    public var id: String { bundleId }

    public init(bundleId: String, displayName: String, isExcluded: Bool) {
        self.bundleId = bundleId
        self.displayName = displayName
        self.isExcluded = isExcluded
    }

    public static let defaultExcludedBundleIDs: Set<String> = [
        "com.1password.1password",
        "com.apple.keychainaccess",
        "com.bitwarden.desktop",
        "com.agilebits.onepassword7",
    ]

    public static let defaultOptions: [SensitiveAppOption] = [
        SensitiveAppOption(
            bundleId: "com.1password.1password",
            displayName: "1Password",
            isExcluded: true
        ),
        SensitiveAppOption(
            bundleId: "com.apple.keychainaccess",
            displayName: "Keychain Access",
            isExcluded: true
        ),
        SensitiveAppOption(
            bundleId: "com.bitwarden.desktop",
            displayName: "Bitwarden",
            isExcluded: true
        ),
        SensitiveAppOption(
            bundleId: "com.agilebits.onepassword7",
            displayName: "1Password 7",
            isExcluded: true
        ),
        SensitiveAppOption(
            bundleId: "com.apple.Terminal",
            displayName: "Terminal",
            isExcluded: false
        ),
    ]
}

public enum OnboardingEvent: Equatable, Sendable {
    case next
    case back
    case skipPermissions
    case accessibilityChanged(Bool)
    case daemonHealthChanged(Bool)
    case playgroundAccepted
    case toggleExcludedApp(String)
    case finish
}

public enum OnboardingEffect: Equatable, Sendable {
    case persistExcludedApps([String])
    case persistOnboardingCompleted(Bool)
    case closeOnboardingWindow
}

public struct OnboardingState: Equatable, Sendable {
    public private(set) var currentStep: OnboardingStep
    public private(set) var isAccessibilityGranted: Bool
    public private(set) var isDaemonHealthy: Bool
    public private(set) var playgroundAcceptedCount: Int
    public private(set) var sensitiveApps: [SensitiveAppOption]
    public private(set) var hasCompletedOnboarding: Bool

    public init(
        currentStep: OnboardingStep = .welcome,
        isAccessibilityGranted: Bool = false,
        isDaemonHealthy: Bool = false,
        playgroundAcceptedCount: Int = 0,
        sensitiveApps: [SensitiveAppOption] = SensitiveAppOption.defaultOptions,
        hasCompletedOnboarding: Bool = false
    ) {
        self.currentStep = currentStep
        self.isAccessibilityGranted = isAccessibilityGranted
        self.isDaemonHealthy = isDaemonHealthy
        self.playgroundAcceptedCount = playgroundAcceptedCount
        self.sensitiveApps = sensitiveApps
        self.hasCompletedOnboarding = hasCompletedOnboarding
    }

    public init(
        excludedBundleIDs: Set<String>,
        isAccessibilityGranted: Bool = false,
        isDaemonHealthy: Bool = false,
        hasCompletedOnboarding: Bool = false
    ) {
        let options = SensitiveAppOption.defaultOptions.map { option in
            SensitiveAppOption(
                bundleId: option.bundleId,
                displayName: option.displayName,
                isExcluded: excludedBundleIDs.contains(option.bundleId)
            )
        }
        self.init(
            currentStep: .welcome,
            isAccessibilityGranted: isAccessibilityGranted,
            isDaemonHealthy: isDaemonHealthy,
            playgroundAcceptedCount: 0,
            sensitiveApps: options,
            hasCompletedOnboarding: hasCompletedOnboarding
        )
    }

    public var excludedBundleIDs: Set<String> {
        Set(sensitiveApps.filter(\.isExcluded).map(\.bundleId))
    }

    public func shouldSuppressCapture(bundleId: String) -> Bool {
        Self.shouldSuppressCapture(bundleId: bundleId, excludedBundleIDs: excludedBundleIDs)
    }

    public static func shouldSuppressCapture(
        bundleId: String,
        excludedBundleIDs: Set<String>
    ) -> Bool {
        guard !bundleId.isEmpty else { return false }
        return excludedBundleIDs.contains { excluded in
            excluded.caseInsensitiveCompare(bundleId) == .orderedSame
        }
    }

    @discardableResult
    public mutating func handle(_ event: OnboardingEvent) -> [OnboardingEffect] {
        switch event {
        case .next:
            if let next = currentStep.nextStep {
                currentStep = next
            }
            return []

        case .back:
            if let prev = currentStep.previousStep {
                currentStep = prev
            }
            return []

        case .skipPermissions:
            if currentStep == .permissions {
                currentStep = .playground
            }
            return []

        case let .accessibilityChanged(granted):
            isAccessibilityGranted = granted
            if granted, currentStep == .permissions {
                currentStep = .playground
            }
            return []

        case let .daemonHealthChanged(healthy):
            isDaemonHealthy = healthy
            return []

        case .playgroundAccepted:
            playgroundAcceptedCount += 1
            return []

        case let .toggleExcludedApp(bundleId):
            for index in sensitiveApps.indices where sensitiveApps[index].bundleId == bundleId {
                sensitiveApps[index].isExcluded.toggle()
            }
            return [.persistExcludedApps(Array(excludedBundleIDs).sorted())]

        case .finish:
            hasCompletedOnboarding = true
            return [
                .persistExcludedApps(Array(excludedBundleIDs).sorted()),
                .persistOnboardingCompleted(true),
                .closeOnboardingWindow,
            ]
        }
    }
}

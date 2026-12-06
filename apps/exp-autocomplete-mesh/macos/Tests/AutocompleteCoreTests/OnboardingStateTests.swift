import Testing
@testable import AutocompleteCore

@Suite("OnboardingStateTests")
struct OnboardingStateTests {
    @Test("Step navigation advances and retreats within bounds")
    func stepNavigation() {
        var state = OnboardingState()
        #expect(state.currentStep == .welcome)
        #expect(state.currentStep.stepNumber == 1)

        // Cannot go back past welcome
        state.handle(.back)
        #expect(state.currentStep == .welcome)

        state.handle(.next)
        #expect(state.currentStep == .permissions)
        state.handle(.next)
        #expect(state.currentStep == .playground)
        state.handle(.next)
        #expect(state.currentStep == .guardrails)
        state.handle(.next)
        #expect(state.currentStep == .complete)

        // Cannot advance past complete
        state.handle(.next)
        #expect(state.currentStep == .complete)

        state.handle(.back)
        #expect(state.currentStep == .guardrails)
    }

    @Test("Granting accessibility on permissions step auto-advances to playground")
    func autoAdvanceOnAccessibilityGranted() {
        var state = OnboardingState(currentStep: .permissions, isAccessibilityGranted: false)
        state.handle(.accessibilityChanged(true))
        #expect(state.isAccessibilityGranted)
        #expect(state.currentStep == .playground)

        // Changing AX on other steps updates flag without jumping steps
        state.handle(.next) // guardrails
        state.handle(.accessibilityChanged(false))
        #expect(!state.isAccessibilityGranted)
        #expect(state.currentStep == .guardrails)
    }

    @Test("Skip permissions moves from permissions to playground")
    func skipPermissionsPath() {
        var state = OnboardingState(currentStep: .permissions)
        state.handle(.skipPermissions)
        #expect(state.currentStep == .playground)
        #expect(!state.isAccessibilityGranted)
    }

    @Test("Playground acceptance counter increments and daemon health updates")
    func playgroundCounterAndHealth() {
        var state = OnboardingState(currentStep: .playground)
        #expect(state.playgroundAcceptedCount == 0)
        #expect(!state.isDaemonHealthy)

        state.handle(.daemonHealthChanged(true))
        #expect(state.isDaemonHealthy)

        state.handle(.playgroundAccepted)
        state.handle(.playgroundAccepted)
        #expect(state.playgroundAcceptedCount == 2)
    }

    @Test("Sensitive app exclusion defaults and toggling")
    func sensitiveAppSuppressionAndToggle() {
        var state = OnboardingState()

        // Default password managers are suppressed; Terminal and Xcode are not
        #expect(state.shouldSuppressCapture(bundleId: "com.1password.1password"))
        #expect(state.shouldSuppressCapture(bundleId: "com.apple.keychainaccess"))
        #expect(state.shouldSuppressCapture(bundleId: "com.bitwarden.desktop"))
        #expect(state.shouldSuppressCapture(bundleId: "com.agilebits.onepassword7"))
        #expect(!state.shouldSuppressCapture(bundleId: "com.apple.Terminal"))
        #expect(!state.shouldSuppressCapture(bundleId: "com.apple.dt.Xcode"))

        // Toggle Terminal ON -> suppressed
        let effects = state.handle(.toggleExcludedApp("com.apple.Terminal"))
        #expect(state.shouldSuppressCapture(bundleId: "com.apple.Terminal"))
        #expect(effects == [.persistExcludedApps(Array(state.excludedBundleIDs).sorted())])

        // Toggle 1Password OFF -> no longer suppressed
        state.handle(.toggleExcludedApp("com.1password.1password"))
        #expect(!state.shouldSuppressCapture(bundleId: "com.1password.1password"))
    }

    @Test("Finish persists preferences and closes onboarding window")
    func finishEmitsPersistenceAndCloseEffects() {
        var state = OnboardingState(currentStep: .complete)
        let effects = state.handle(.finish)
        #expect(state.hasCompletedOnboarding)
        #expect(effects == [
            .persistExcludedApps(Array(state.excludedBundleIDs).sorted()),
            .persistOnboardingCompleted(true),
            .closeOnboardingWindow,
        ])
    }
}

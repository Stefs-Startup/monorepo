import AppKit
import AutocompleteCore
import Foundation

@MainActor
public final class OnboardingWindowController: NSWindowController, NSWindowDelegate, NSTextViewDelegate {
    private var state: OnboardingState
    private let socketClient: UnixSocketClient
    private let axProvider: AccessibilityContextProvider
    private let ghostWindow: GhostTextWindow

    private var ghostEngine = GhostTextEngine()
    private var axPollTimer: Timer?
    private var daemonPollTimer: Timer?

    private let onExcludedAppsChanged: ([String]) -> Void
    private let onOnboardingCompleted: () -> Void

    // Header UI
    private let stepLabel = NSTextField(labelWithString: "")
    private let progressBar = NSProgressIndicator()
    private let contentContainer = NSView()

    // Footer UI
    private let backButton = NSButton(title: "Back", target: nil, action: nil)
    private let secondaryButton = NSButton(title: "", target: nil, action: nil)
    private let primaryButton = NSButton(title: "", target: nil, action: nil)

    // Dynamic Step Views
    private var daemonStatusBadge: NSTextField?
    private var axStatusLabel: NSTextField?
    private var playgroundTextView: NSTextView?
    private var playgroundLatencyLabel: NSTextField?
    private var playgroundBadgeLabel: NSTextField?

    public init(
        initialState: OnboardingState,
        socketClient: UnixSocketClient,
        axProvider: AccessibilityContextProvider,
        ghostWindow: GhostTextWindow,
        onExcludedAppsChanged: @escaping ([String]) -> Void,
        onOnboardingCompleted: @escaping () -> Void
    ) {
        self.state = initialState
        self.socketClient = socketClient
        self.axProvider = axProvider
        self.ghostWindow = ghostWindow
        self.onExcludedAppsChanged = onExcludedAppsChanged
        self.onOnboardingCompleted = onOnboardingCompleted

        let window = NSWindow(
            contentRect: NSRect(x: 0, y: 0, width: 640, height: 480),
            styleMask: [.titled, .closable],
            backing: .buffered,
            defer: false
        )
        window.title = "Sovereign Autocomplete Setup"
        window.isReleasedWhenClosed = false
        window.backgroundColor = .windowBackgroundColor
        window.center()

        super.init(window: window)
        window.delegate = self

        setupLayout()
        renderCurrentStep()
        startPollingTimers()
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    public func showOnboarding() {
        window?.center()
        showWindow(nil)
        NSApp.activate(ignoringOtherApps: true)
        startPollingTimers()
        renderCurrentStep()
    }

    public func windowWillClose(_ notification: Notification) {
        stopPollingTimers()
        ghostWindow.hideOverlay()
    }

    private func setupLayout() {
        guard let root = window?.contentView else { return }

        stepLabel.font = NSFont.systemFont(ofSize: 12, weight: .semibold)
        stepLabel.textColor = .secondaryLabelColor
        stepLabel.translatesAutoresizingMaskIntoConstraints = false

        progressBar.isIndeterminate = false
        progressBar.minValue = 1
        progressBar.maxValue = Double(OnboardingStep.totalSteps)
        progressBar.controlSize = .small
        progressBar.translatesAutoresizingMaskIntoConstraints = false

        contentContainer.translatesAutoresizingMaskIntoConstraints = false

        let separatorTop = NSBox()
        separatorTop.boxType = .separator
        separatorTop.translatesAutoresizingMaskIntoConstraints = false

        let separatorBottom = NSBox()
        separatorBottom.boxType = .separator
        separatorBottom.translatesAutoresizingMaskIntoConstraints = false

        backButton.target = self
        backButton.action = #selector(handleBack)
        backButton.bezelStyle = .rounded
        backButton.translatesAutoresizingMaskIntoConstraints = false

        secondaryButton.target = self
        secondaryButton.action = #selector(handleSecondary)
        secondaryButton.bezelStyle = .rounded
        secondaryButton.translatesAutoresizingMaskIntoConstraints = false

        primaryButton.target = self
        primaryButton.action = #selector(handlePrimary)
        primaryButton.bezelStyle = .rounded
        primaryButton.keyEquivalent = "\r"
        primaryButton.translatesAutoresizingMaskIntoConstraints = false

        root.addSubview(stepLabel)
        root.addSubview(progressBar)
        root.addSubview(separatorTop)
        root.addSubview(contentContainer)
        root.addSubview(separatorBottom)
        root.addSubview(backButton)
        root.addSubview(secondaryButton)
        root.addSubview(primaryButton)

        NSLayoutConstraint.activate([
            stepLabel.topAnchor.constraint(equalTo: root.topAnchor, constant: 18),
            stepLabel.leadingAnchor.constraint(equalTo: root.leadingAnchor, constant: 24),

            progressBar.centerYAnchor.constraint(equalTo: stepLabel.centerYAnchor),
            progressBar.trailingAnchor.constraint(equalTo: root.trailingAnchor, constant: -24),
            progressBar.widthAnchor.constraint(equalToConstant: 180),

            separatorTop.topAnchor.constraint(equalTo: stepLabel.bottomAnchor, constant: 14),
            separatorTop.leadingAnchor.constraint(equalTo: root.leadingAnchor),
            separatorTop.trailingAnchor.constraint(equalTo: root.trailingAnchor),

            contentContainer.topAnchor.constraint(equalTo: separatorTop.bottomAnchor, constant: 18),
            contentContainer.leadingAnchor.constraint(equalTo: root.leadingAnchor, constant: 24),
            contentContainer.trailingAnchor.constraint(equalTo: root.trailingAnchor, constant: -24),
            contentContainer.bottomAnchor.constraint(equalTo: separatorBottom.topAnchor, constant: -18),

            separatorBottom.leadingAnchor.constraint(equalTo: root.leadingAnchor),
            separatorBottom.trailingAnchor.constraint(equalTo: root.trailingAnchor),
            separatorBottom.bottomAnchor.constraint(equalTo: primaryButton.topAnchor, constant: -14),

            backButton.leadingAnchor.constraint(equalTo: root.leadingAnchor, constant: 24),
            backButton.bottomAnchor.constraint(equalTo: root.bottomAnchor, constant: -16),

            primaryButton.trailingAnchor.constraint(equalTo: root.trailingAnchor, constant: -24),
            primaryButton.bottomAnchor.constraint(equalTo: root.bottomAnchor, constant: -16),

            secondaryButton.trailingAnchor.constraint(equalTo: primaryButton.leadingAnchor, constant: -10),
            secondaryButton.bottomAnchor.constraint(equalTo: root.bottomAnchor, constant: -16),
        ])
    }

    private func renderCurrentStep() {
        let step = state.currentStep
        stepLabel.stringValue = "Step \(step.stepNumber) of \(OnboardingStep.totalSteps) — \(step.title)"
        progressBar.doubleValue = Double(step.stepNumber)

        contentContainer.subviews.forEach { $0.removeFromSuperview() }
        ghostWindow.hideOverlay()

        backButton.isHidden = (step == .welcome)

        switch step {
        case .welcome:
            secondaryButton.isHidden = true
            primaryButton.title = "Get Started"
            renderWelcomeStep()
        case .permissions:
            secondaryButton.isHidden = false
            secondaryButton.title = "Skip for now (try Playground)"
            primaryButton.title = state.isAccessibilityGranted
                ? "Continue"
                : "Open System Settings -> Accessibility"
            renderPermissionsStep()
        case .playground:
            secondaryButton.isHidden = true
            primaryButton.title = "Continue"
            renderPlaygroundStep()
        case .guardrails:
            secondaryButton.isHidden = true
            primaryButton.title = "Continue"
            renderGuardrailsStep()
        case .complete:
            secondaryButton.isHidden = true
            primaryButton.title = "Finish & Run in Menu Bar"
            renderCompleteStep()
        }
    }

    // MARK: - Step 1: Welcome

    private func renderWelcomeStep() {
        let stack = makeVerticalStack(spacing: 14)

        let title = makeTitleLabel("Welcome to Sovereign Autocomplete")
        let subtitle = makeBodyLabel(
            "Inline ghost-text completions powered by your local Apple Silicon daemon — fast, private, and completely offline-capable."
        )

        let bullet1 = makeBulletLabel("100% local on Apple Silicon")
        let bullet2 = makeBulletLabel("Zero cloud keystrokes")
        let bullet3 = makeBulletLabel("Password managers excluded by default")

        let badge = NSTextField(labelWithString: "")
        badge.font = NSFont.monospacedSystemFont(ofSize: 12, weight: .medium)
        daemonStatusBadge = badge
        updateDaemonBadge()

        stack.addArrangedSubview(title)
        stack.addArrangedSubview(subtitle)
        stack.addArrangedSubview(makeSpacer(height: 6))
        stack.addArrangedSubview(bullet1)
        stack.addArrangedSubview(bullet2)
        stack.addArrangedSubview(bullet3)
        stack.addArrangedSubview(makeSpacer(height: 10))
        stack.addArrangedSubview(badge)

        pinToContainer(stack)
    }

    // MARK: - Step 2: Accessibility Permission

    private func renderPermissionsStep() {
        let stack = makeVerticalStack(spacing: 12)

        let title = makeTitleLabel("Enable Accessibility for System-Wide Ghost Text")
        let body = makeBodyLabel(
            "Sovereign Autocomplete uses macOS Accessibility to read the text before your cursor and position the non-activating ghost-text overlay at the caret in any app."
        )

        let status = NSTextField(labelWithString: "")
        status.font = NSFont.systemFont(ofSize: 13, weight: .semibold)
        axStatusLabel = status
        updateAXStatusLabel()

        let cacheTip = NSTextField(wrappingLabelWithString:
            "Tip: If Accessibility is already toggled On after a rebuild, toggle it Off and back On in System Settings -> Privacy & Security -> Accessibility."
        )
        cacheTip.font = NSFont.systemFont(ofSize: 11, weight: .regular)
        cacheTip.textColor = .secondaryLabelColor

        stack.addArrangedSubview(title)
        stack.addArrangedSubview(body)
        stack.addArrangedSubview(makeSpacer(height: 6))
        stack.addArrangedSubview(status)
        stack.addArrangedSubview(makeSpacer(height: 8))
        stack.addArrangedSubview(cacheTip)

        pinToContainer(stack)
    }

    // MARK: - Step 3: Interactive Playground

    private func renderPlaygroundStep() {
        let stack = makeVerticalStack(spacing: 10)

        let headerRow = NSStackView()
        headerRow.orientation = .horizontal
        headerRow.distribution = .fill
        headerRow.spacing = 8

        let banner = NSTextField(labelWithString: "Type to see ghost text — press Tab to accept or Esc to dismiss")
        banner.font = NSFont.systemFont(ofSize: 13, weight: .medium)
        banner.textColor = .labelColor

        let latency = NSTextField(labelWithString: "-- ms • <60ms budget")
        latency.font = NSFont.monospacedSystemFont(ofSize: 11, weight: .medium)
        latency.textColor = .secondaryLabelColor
        latency.alignment = .right
        playgroundLatencyLabel = latency

        headerRow.addArrangedSubview(banner)
        headerRow.addArrangedSubview(latency)

        let promptRow = NSStackView()
        promptRow.orientation = .horizontal
        promptRow.spacing = 8
        let codeBtn = NSButton(title: "Sample: Code", target: self, action: #selector(loadCodeSample))
        codeBtn.bezelStyle = .rounded
        codeBtn.controlSize = .small
        let emailBtn = NSButton(title: "Sample: Email", target: self, action: #selector(loadEmailSample))
        emailBtn.bezelStyle = .rounded
        emailBtn.controlSize = .small
        promptRow.addArrangedSubview(codeBtn)
        promptRow.addArrangedSubview(emailBtn)

        let scrollView = NSScrollView()
        scrollView.hasVerticalScroller = true
        scrollView.borderType = .bezelBorder
        scrollView.translatesAutoresizingMaskIntoConstraints = false

        let textView = NSTextView()
        textView.font = NSFont.monospacedSystemFont(ofSize: 13, weight: .regular)
        textView.isAutomaticQuoteSubstitutionEnabled = false
        textView.isAutomaticDashSubstitutionEnabled = false
        textView.delegate = self
        textView.string = "func handleRequest"
        textView.setSelectedRange(NSRange(location: textView.string.utf16.count, length: 0))
        scrollView.documentView = textView
        playgroundTextView = textView

        let badge = NSTextField(labelWithString: "")
        badge.font = NSFont.systemFont(ofSize: 12, weight: .semibold)
        playgroundBadgeLabel = badge
        updatePlaygroundBadge()

        stack.addArrangedSubview(headerRow)
        stack.addArrangedSubview(promptRow)
        stack.addArrangedSubview(scrollView)
        stack.addArrangedSubview(badge)

        pinToContainer(stack)
        scrollView.heightAnchor.constraint(greaterThanOrEqualToConstant: 210).isActive = true

        window?.makeFirstResponder(textView)
        triggerPlaygroundCompletion(for: textView)
    }

    // MARK: - Step 4: Privacy Guardrails & Hotkeys

    private func renderGuardrailsStep() {
        let stack = makeVerticalStack(spacing: 12)

        let title = makeTitleLabel("Privacy Guardrails & Hotkeys")
        let subtitle = makeBodyLabel(
            "Excluded apps are blocked before any Accessibility read or IPC request:"
        )

        let checksStack = makeVerticalStack(spacing: 6)
        for option in state.sensitiveApps {
            let checkbox = NSButton(
                checkboxWithTitle: "\(option.displayName) (\(option.bundleId))",
                target: self,
                action: #selector(handleAppCheckboxToggle(_:))
            )
            checkbox.state = option.isExcluded ? .on : .off
            checkbox.identifier = NSUserInterfaceItemIdentifier(option.bundleId)
            checksStack.addArrangedSubview(checkbox)
        }

        let hotkeyCard = NSTextField(wrappingLabelWithString:
            "Hotkeys:   [Tab] Accept ghost-text suggestion   •   [Esc] Dismiss suggestion"
        )
        hotkeyCard.font = NSFont.monospacedSystemFont(ofSize: 12, weight: .medium)
        hotkeyCard.textColor = .secondaryLabelColor

        stack.addArrangedSubview(title)
        stack.addArrangedSubview(subtitle)
        stack.addArrangedSubview(checksStack)
        stack.addArrangedSubview(makeSpacer(height: 8))
        stack.addArrangedSubview(hotkeyCard)

        pinToContainer(stack)
    }

    // MARK: - Step 5: Complete

    private func renderCompleteStep() {
        let stack = makeVerticalStack(spacing: 14)

        let title = makeTitleLabel("You're All Set!")
        let body = makeBodyLabel(
            "Sovereign Autocomplete (Mesh ●) is running quietly in your menu bar. You can check daemon health, latency, or re-open this setup anytime from the Mesh menu."
        )
        let axNote = makeBodyLabel(
            state.isAccessibilityGranted
                ? "✓ System-wide Accessibility is enabled."
                : "○ Accessibility is currently skipped — use the Playground or grant permission later via the menu bar."
        )
        axNote.textColor = state.isAccessibilityGranted ? .systemGreen : .secondaryLabelColor

        stack.addArrangedSubview(title)
        stack.addArrangedSubview(body)
        stack.addArrangedSubview(axNote)

        pinToContainer(stack)
    }

    // MARK: - Actions

    @objc private func handleBack() {
        state.handle(.back)
        renderCurrentStep()
    }

    @objc private func handleSecondary() {
        if state.currentStep == .permissions {
            state.handle(.skipPermissions)
            renderCurrentStep()
        }
    }

    @objc private func handlePrimary() {
        switch state.currentStep {
        case .welcome, .playground, .guardrails:
            state.handle(.next)
            renderCurrentStep()
        case .permissions:
            if state.isAccessibilityGranted {
                state.handle(.next)
                renderCurrentStep()
            } else {
                axProvider.openAccessibilitySettings()
            }
        case .complete:
            let effects = state.handle(.finish)
            applyOnboardingEffects(effects)
        }
    }

    @objc private func handleAppCheckboxToggle(_ sender: NSButton) {
        guard let bundleId = sender.identifier?.rawValue else { return }
        let effects = state.handle(.toggleExcludedApp(bundleId))
        applyOnboardingEffects(effects)
    }

    @objc private func loadCodeSample() {
        guard let tv = playgroundTextView else { return }
        tv.string = "func handleRequest"
        tv.setSelectedRange(NSRange(location: tv.string.utf16.count, length: 0))
        triggerPlaygroundCompletion(for: tv)
    }

    @objc private func loadEmailSample() {
        guard let tv = playgroundTextView else { return }
        tv.string = "Thank you for reaching out"
        tv.setSelectedRange(NSRange(location: tv.string.utf16.count, length: 0))
        triggerPlaygroundCompletion(for: tv)
    }

    private func applyOnboardingEffects(_ effects: [OnboardingEffect]) {
        for effect in effects {
            switch effect {
            case let .persistExcludedApps(bundleIDs):
                onExcludedAppsChanged(bundleIDs)
            case .persistOnboardingCompleted:
                onOnboardingCompleted()
            case .closeOnboardingWindow:
                window?.close()
            }
        }
    }

    // MARK: - Polling

    private func startPollingTimers() {
        if axPollTimer == nil {
            axPollTimer = Timer.scheduledTimer(withTimeInterval: 0.5, repeats: true) { [weak self] _ in
                Task { @MainActor in
                    self?.pollAccessibilityStatus()
                }
            }
        }
        if daemonPollTimer == nil {
            daemonPollTimer = Timer.scheduledTimer(withTimeInterval: 1.5, repeats: true) { [weak self] _ in
                Task { @MainActor in
                    self?.pollDaemonHealth()
                }
            }
        }
    }

    private func stopPollingTimers() {
        axPollTimer?.invalidate()
        axPollTimer = nil
        daemonPollTimer?.invalidate()
        daemonPollTimer = nil
    }

    private func pollAccessibilityStatus() {
        let granted = axProvider.isTrusted(prompt: false)
        let previousStep = state.currentStep
        state.handle(.accessibilityChanged(granted))
        if state.currentStep != previousStep {
            renderCurrentStep()
        } else if state.currentStep == .permissions {
            updateAXStatusLabel()
            primaryButton.title = granted ? "Continue" : "Open System Settings -> Accessibility"
        }
    }

    private func pollDaemonHealth() {
        let healthy = (try? socketClient.health().ok) ?? false
        state.handle(.daemonHealthChanged(healthy))
        updateDaemonBadge()
    }

    private func updateDaemonBadge() {
        guard let badge = daemonStatusBadge else { return }
        if state.isDaemonHealthy {
            badge.stringValue = "● Connected to local mesh-daemon"
            badge.textColor = .systemGreen
        } else {
            badge.stringValue = "○ Starting local mesh-daemon..."
            badge.textColor = .secondaryLabelColor
        }
    }

    private func updateAXStatusLabel() {
        guard let label = axStatusLabel else { return }
        if state.isAccessibilityGranted {
            label.stringValue = "✓ Accessibility Permission Granted"
            label.textColor = .systemGreen
        } else {
            label.stringValue = "○ Waiting for Accessibility permission..."
            label.textColor = .secondaryLabelColor
        }
    }

    private func updatePlaygroundBadge() {
        guard let badge = playgroundBadgeLabel else { return }
        if state.playgroundAcceptedCount >= 1 {
            badge.stringValue = "✓ Ghost-text accepted (\(state.playgroundAcceptedCount)) — muscle memory unlocked!"
            badge.textColor = .systemGreen
        } else {
            badge.stringValue = "Waiting for first Tab-accept..."
            badge.textColor = .secondaryLabelColor
        }
    }

    // MARK: - NSTextViewDelegate (Playground)

    public func textDidChange(_ notification: Notification) {
        guard let tv = playgroundTextView else { return }
        triggerPlaygroundCompletion(for: tv)
    }

    public func textView(_ textView: NSTextView, doCommandBy commandSelector: Selector) -> Bool {
        if commandSelector == #selector(NSResponder.insertTab(_:)) {
            if case .suggesting = ghostEngine.state {
                let nowMs = Int64(Date().timeIntervalSince1970 * 1000)
                let effects = ghostEngine.handle(.acceptPressed(timestampMs: nowMs))
                for effect in effects {
                    switch effect {
                    case .hideOverlay:
                        ghostWindow.hideOverlay()
                    case let .insertText(text):
                        textView.insertText(text, replacementRange: textView.selectedRange())
                    case let .sendAcceptTelemetry(prefix, completion, bundleId):
                        _ = try? socketClient.accept(AcceptRequest(
                            id: UUID().uuidString,
                            prefix: prefix,
                            completion: completion,
                            appBundleId: bundleId
                        ))
                    case .showOverlay, .sendRejectTelemetry:
                        break
                    }
                }
                state.handle(.playgroundAccepted)
                updatePlaygroundBadge()
                return true
            }
        } else if commandSelector == #selector(NSResponder.cancelOperation(_:)) {
            if case .suggesting = ghostEngine.state {
                _ = ghostEngine.handle(.dismissPressed)
                ghostWindow.hideOverlay()
                return true
            }
        }
        return false
    }

    private func triggerPlaygroundCompletion(for textView: NSTextView) {
        let selection = textView.selectedRange()
        let nsText = textView.string as NSString
        let caretLoc = min(selection.location, nsText.length)
        let prefix = String(nsText.substring(to: caretLoc).suffix(256))

        guard !prefix.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            ghostWindow.hideOverlay()
            return
        }

        var axCaret = CGPoint(x: 360, y: 360)
        var caretHeight: CGFloat = 18.0
        if let layoutManager = textView.layoutManager,
           let textContainer = textView.textContainer,
           let win = textView.window
        {
            let glyphRange = layoutManager.glyphRange(
                forCharacterRange: NSRange(location: caretLoc, length: 0),
                actualCharacterRange: nil
            )
            let rectInView = layoutManager.boundingRect(forGlyphRange: glyphRange, in: textContainer)
            let pointInView = NSPoint(x: rectInView.maxX, y: rectInView.minY)
            let pointInWindow = textView.convert(pointInView, to: nil)
            let cocoaScreenPt = win.convertPoint(toScreen: pointInWindow)
            let primaryHeight = NSScreen.screens.first?.frame.height ?? 1080.0
            axCaret = CGPoint(x: cocoaScreenPt.x, y: primaryHeight - cocoaScreenPt.y)
            if rectInView.height > 0 {
                caretHeight = rectInView.height
            }
        }

        let nowMs = Int64(Date().timeIntervalSince1970 * 1000)
        let req = CompleteRequest(
            id: UUID().uuidString,
            prefix: prefix,
            appBundleId: "com.cmp.autocomplete.playground"
        )

        do {
            let start = DispatchTime.now().uptimeNanoseconds
            let resp = try socketClient.complete(req)
            let elapsedMs = Double(DispatchTime.now().uptimeNanoseconds - start) / 1_000_000.0
            let latency = resp.latencyMs ?? elapsedMs
            let budgetTag = latency < 60.0 ? "<60ms budget" : "OVER 60ms"
            playgroundLatencyLabel?.stringValue = String(format: "%.2f ms • %@", latency, budgetTag)

            guard resp.ok, let suggestion = resp.suggestion, !suggestion.isEmpty else {
                ghostWindow.hideOverlay()
                return
            }

            let effects = ghostEngine.handle(.completionReceived(
                prefix: prefix,
                rawSuggestion: suggestion,
                caretPoint: axCaret,
                latencyMs: latency,
                adapterVersion: resp.adapterVersion ?? "unknown",
                appBundleId: "com.cmp.autocomplete.playground",
                timestampMs: nowMs
            ))
            for effect in effects {
                if case let .showOverlay(trimmed, caret) = effect {
                    ghostWindow.showSuggestion(trimmed, axCaretOrigin: caret, caretHeight: caretHeight)
                } else if case .hideOverlay = effect {
                    ghostWindow.hideOverlay()
                }
            }
        } catch {
            playgroundLatencyLabel?.stringValue = "Daemon offline"
            ghostWindow.hideOverlay()
        }
    }

    // MARK: - UI Helpers

    private func makeTitleLabel(_ text: String) -> NSTextField {
        let label = NSTextField(wrappingLabelWithString: text)
        label.font = NSFont.systemFont(ofSize: 18, weight: .semibold)
        label.textColor = .labelColor
        return label
    }

    private func makeBodyLabel(_ text: String) -> NSTextField {
        let label = NSTextField(wrappingLabelWithString: text)
        label.font = NSFont.systemFont(ofSize: 13, weight: .regular)
        label.textColor = .secondaryLabelColor
        return label
    }

    private func makeBulletLabel(_ text: String) -> NSTextField {
        let label = NSTextField(labelWithString: "•  \(text)")
        label.font = NSFont.systemFont(ofSize: 13, weight: .medium)
        label.textColor = .labelColor
        return label
    }

    private func makeVerticalStack(spacing: CGFloat) -> NSStackView {
        let stack = NSStackView()
        stack.orientation = .vertical
        stack.alignment = .leading
        stack.spacing = spacing
        stack.translatesAutoresizingMaskIntoConstraints = false
        return stack
    }

    private func makeSpacer(height: CGFloat) -> NSView {
        let view = NSView()
        view.translatesAutoresizingMaskIntoConstraints = false
        view.heightAnchor.constraint(equalToConstant: height).isActive = true
        return view
    }

    private func pinToContainer(_ view: NSView) {
        contentContainer.addSubview(view)
        NSLayoutConstraint.activate([
            view.topAnchor.constraint(equalTo: contentContainer.topAnchor),
            view.leadingAnchor.constraint(equalTo: contentContainer.leadingAnchor),
            view.trailingAnchor.constraint(equalTo: contentContainer.trailingAnchor),
            view.bottomAnchor.constraint(lessThanOrEqualTo: contentContainer.bottomAnchor),
        ])
    }
}

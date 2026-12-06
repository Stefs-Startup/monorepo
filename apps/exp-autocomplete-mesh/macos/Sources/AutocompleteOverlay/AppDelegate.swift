import AppKit
import AutocompleteCore
import Foundation
import os

private final class TapSharedState: @unchecked Sendable {
    struct Snapshot {
        var isSuggesting: Bool = false
        var isLocalOverlayWindowKey: Bool = false
    }

    private let lock = OSAllocatedUnfairLock(initialState: Snapshot())
    var eventTap: CFMachPort?
    weak var delegate: AppDelegate?

    func setSuggesting(_ value: Bool) {
        lock.withLock { $0.isSuggesting = value }
    }

    func setLocalOverlayWindowKey(_ value: Bool) {
        lock.withLock { $0.isLocalOverlayWindowKey = value }
    }

    func readSnapshot() -> Snapshot {
        lock.withLock { $0 }
    }
}

private func cgEventTapCallback(
    proxy: CGEventTapProxy,
    type: CGEventType,
    event: CGEvent,
    userInfo: UnsafeMutableRawPointer?
) -> Unmanaged<CGEvent>? {
    guard let userInfo else {
        return Unmanaged.passUnretained(event)
    }
    let shared = Unmanaged<TapSharedState>.fromOpaque(userInfo).takeUnretainedValue()

    if type == .tapDisabledByTimeout || type == .tapDisabledByUserInput {
        if let tap = shared.eventTap {
            CGEvent.tapEnable(tap: tap, enable: true)
        }
        return Unmanaged.passUnretained(event)
    }

    let snapshot = shared.readSnapshot()
    if snapshot.isLocalOverlayWindowKey {
        return Unmanaged.passUnretained(event)
    }

    if type == .leftMouseDown {
        Task { @MainActor in
            shared.delegate?.handleMouseClickAndFocusPoll()
        }
        return Unmanaged.passUnretained(event)
    }

    guard type == .keyDown else {
        return Unmanaged.passUnretained(event)
    }

    let keyCode = event.getIntegerValueField(.keyboardEventKeycode)
    let flags = event.flags

    // Tab (48) without modifiers consumes event and accepts active suggestion,
    // or polls the newly focused form field if no suggestion is currently active.
    let modifierMask: CGEventFlags = [.maskShift, .maskControl, .maskAlternate, .maskCommand]
    if keyCode == 48, flags.intersection(modifierMask).isEmpty {
        if snapshot.isSuggesting {
            Task { @MainActor in
                shared.delegate?.acceptActiveSuggestionFromTap()
            }
            return nil
        }
        Task { @MainActor in
            shared.delegate?.handleFocusNavigationPoll()
        }
        return Unmanaged.passUnretained(event)
    }

    // Esc (53) consumes event and dismisses active suggestion
    if keyCode == 53, snapshot.isSuggesting {
        Task { @MainActor in
            shared.delegate?.dismissActiveSuggestionFromTap()
        }
        return nil
    }

    // Return (36/76) observes completed phrase then resets; Arrow keys (123..126) reset
    if keyCode == 36 || keyCode == 76 {
        Task { @MainActor in
            shared.delegate?.handleReturnSubmit()
        }
        return Unmanaged.passUnretained(event)
    }
    if keyCode >= 123 && keyCode <= 126 {
        Task { @MainActor in
            shared.delegate?.handleMouseOrNavigationReset()
        }
        return Unmanaged.passUnretained(event)
    }

    let hasShortcutModifier = flags.contains(.maskCommand) || flags.contains(.maskControl) || flags.contains(.maskAlternate)
    var length = 0
    var buffer = [UniChar](repeating: 0, count: 8)
    event.keyboardGetUnicodeString(maxStringLength: 8, actualStringLength: &length, unicodeString: &buffer)
    let chars = length > 0 ? String(utf16CodeUnits: buffer, count: length) : ""

    Task { @MainActor in
        shared.delegate?.handleTapKeystroke(
            keyCode: keyCode,
            characters: chars,
            hasShortcutModifier: hasShortcutModifier
        )
    }
    return Unmanaged.passUnretained(event)
}

@MainActor
public final class AppDelegate: NSObject, NSApplicationDelegate, NSTextViewDelegate {
    private enum DefaultsKeys {
        static let hasCompletedOnboarding = "hasCompletedOnboarding"
        static let excludedBundleIDs = "excludedBundleIDs"
    }

    private var statusItem: NSStatusItem?
    private let socketClient = UnixSocketClient()
    private let axProvider = AccessibilityContextProvider()
    private let ocrProvider = ScreenOCRProvider()
    private let ghostWindow = GhostTextWindow()
    private var engine = GhostTextEngine()
    private var keystrokeBuffer = KeystrokeBuffer()
    private var activityRing = ActivityContextRing()
    private var cachedOCRLinesByCaretKey: [String: (lines: [String], capturedAt: Date)] = [:]
    private var lastObservedSentence: String = ""
    private var lastActivePrefix: String = ""
    private var lastActiveBundleId: String = ""
    private var lastPollFireTime: Date = .distantPast
    private var completionInFlight: Bool = false
    private var completionInFlightStartedAt: Date = .distantPast
    private var lastRequestedPrefix: String = ""
    private var lastRequestedBundleId: String = ""
    private var inFlightRequestID: UInt64 = 0
    private var lastCaretOrigin: CGPoint = .zero
    private var lastCaretHeight: CGFloat = 18.0
    private var ocrTask: Task<Void, Never>?
    private var completionTask: Task<Void, Never>?
    private var completionGeneration: UInt64 = 0

    private var spawnedDaemonProcess: Process?
    private var onboardingController: OnboardingWindowController?

    private var healthTimer: Timer?
    private var debounceTimer: Timer?
    private let tapShared = TapSharedState()
    private var runLoopSource: CFRunLoopSource?
    private var globalKeyMonitor: Any?
    private var localKeyMonitor: Any?
    private var appActivationObserver: NSObjectProtocol?

    // Menu items updated dynamically
    private let healthMenuItem = NSMenuItem(title: "Daemon: Checking...", action: nil, keyEquivalent: "")
    private let latencyMenuItem = NSMenuItem(title: "Last Latency: -- ms", action: nil, keyEquivalent: "")
    private let adapterMenuItem = NSMenuItem(title: "Adapter: --", action: nil, keyEquivalent: "")
    private let targetDiagMenuItem = NSMenuItem(title: "Last Target: --", action: nil, keyEquivalent: "")
    private let suggestionDiagMenuItem = NSMenuItem(title: "Last Suggestion: --", action: nil, keyEquivalent: "")
    private let axStatusMenuItem = NSMenuItem(title: "Accessibility: Checking...", action: nil, keyEquivalent: "")
    private let axGrantMenuItem = NSMenuItem(
        title: "Open System Settings -> Accessibility...",
        action: #selector(openAccessibilitySettings),
        keyEquivalent: ""
    )
    private let ocrStatusMenuItem = NSMenuItem(title: "Screen Recording (OCR): Checking...", action: nil, keyEquivalent: "")
    private let ocrGrantMenuItem = NSMenuItem(
        title: "Open System Settings -> Screen Recording...",
        action: #selector(openScreenRecordingSettings),
        keyEquivalent: ""
    )

    // Interactive Scratchpad / Demo Mode window
    private var scratchpadWindow: NSWindow?
    private var scratchpadTextView: NSTextView?

    public func applicationDidFinishLaunching(_ notification: Notification) {
        tapShared.delegate = self
        ensureBundledDaemonRunningIfNeeded()
        setupStatusBarMenu()
        setupKeyMonitors()
        setupWorkspaceObserver()
        refreshHealthAndPermissions()

        healthTimer = Timer.scheduledTimer(withTimeInterval: 2.0, repeats: true) { [weak self] _ in
            Task { @MainActor in
                self?.refreshHealthAndPermissions()
            }
        }

        let forceOnboarding = CommandLine.arguments.contains("--onboarding")
        let hasCompleted = UserDefaults.standard.bool(forKey: DefaultsKeys.hasCompletedOnboarding)
        if forceOnboarding || !hasCompleted {
            openOnboarding()
        }
    }

    public func applicationWillTerminate(_ notification: Notification) {
        healthTimer?.invalidate()
        debounceTimer?.invalidate()
        if let tap = tapShared.eventTap {
            CGEvent.tapEnable(tap: tap, enable: false)
        }
        if let source = runLoopSource {
            CFRunLoopRemoveSource(CFRunLoopGetMain(), source, .commonModes)
        }
        if let globalKeyMonitor {
            NSEvent.removeMonitor(globalKeyMonitor)
        }
        if let localKeyMonitor {
            NSEvent.removeMonitor(localKeyMonitor)
        }
        if let appActivationObserver {
            NSWorkspace.shared.notificationCenter.removeObserver(appActivationObserver)
        }
        if let process = spawnedDaemonProcess, process.isRunning {
            process.terminate()
        }
    }

    private func ensureBundledDaemonRunningIfNeeded() {
        if (try? socketClient.health().ok) == true {
            return
        }

        guard let executableURL = Bundle.main.executableURL else { return }
        let daemonURL = executableURL.deletingLastPathComponent().appendingPathComponent("mesh-daemon")
        guard FileManager.default.isExecutableFile(atPath: daemonURL.path) else {
            return
        }

        let appSupport = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
            ?? URL(fileURLWithPath: NSTemporaryDirectory())
        let dataDir = appSupport.appendingPathComponent("SovereignAutocomplete", isDirectory: true)
        try? FileManager.default.createDirectory(at: dataDir, withIntermediateDirectories: true)

        let process = Process()
        process.executableURL = daemonURL
        process.arguments = [
            "--socket", IPCConstants.defaultSocketPath,
            "--data-dir", dataDir.path,
            "--role", "desktop",
            "--ollama-url", "http://127.0.0.1:11434",
            "--ollama-model", "smollm2:135m",
            "--ollama-timeout", "250ms",
        ]
        process.standardOutput = FileHandle.nullDevice
        process.standardError = FileHandle.nullDevice

        do {
            try process.run()
            spawnedDaemonProcess = process
        } catch {
            // Non-fatal: menu bar reflects offline daemon state cleanly.
        }
    }

    private func loadExcludedBundleIDs() -> Set<String> {
        if let saved = UserDefaults.standard.stringArray(forKey: DefaultsKeys.excludedBundleIDs) {
            return Set(saved)
        }
        return SensitiveAppOption.defaultExcludedBundleIDs
    }

    private func setupStatusBarMenu() {
        let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
        item.button?.title = "Mesh"
        item.button?.toolTip = "Sovereign Autocomplete Mesh"

        let menu = NSMenu()
        menu.addItem(healthMenuItem)
        menu.addItem(latencyMenuItem)
        menu.addItem(adapterMenuItem)
        menu.addItem(targetDiagMenuItem)
        menu.addItem(suggestionDiagMenuItem)
        menu.addItem(NSMenuItem.separator())
        menu.addItem(axStatusMenuItem)

        axGrantMenuItem.target = self
        menu.addItem(axGrantMenuItem)
        menu.addItem(ocrStatusMenuItem)
        ocrGrantMenuItem.target = self
        menu.addItem(ocrGrantMenuItem)
        menu.addItem(NSMenuItem.separator())

        let profileItem = NSMenuItem(
            title: "Edit Personal Profile (profile.json)...",
            action: #selector(openPersonalProfile),
            keyEquivalent: "p"
        )
        profileItem.target = self
        menu.addItem(profileItem)

        let onboardingItem = NSMenuItem(
            title: "Setup & Onboarding...",
            action: #selector(openOnboarding),
            keyEquivalent: "o"
        )
        onboardingItem.target = self
        menu.addItem(onboardingItem)

        let demoItem = NSMenuItem(
            title: "Open Interactive Scratchpad (Demo Mode)",
            action: #selector(openScratchpad),
            keyEquivalent: "d"
        )
        demoItem.target = self
        menu.addItem(demoItem)

        menu.addItem(NSMenuItem.separator())
        let quitItem = NSMenuItem(
            title: "Quit AutocompleteOverlay",
            action: #selector(quitApp),
            keyEquivalent: "q"
        )
        quitItem.target = self
        menu.addItem(quitItem)

        item.menu = menu
        statusItem = item
    }

    private func setupWorkspaceObserver() {
        appActivationObserver = NSWorkspace.shared.notificationCenter.addObserver(
            forName: NSWorkspace.didActivateApplicationNotification,
            object: nil,
            queue: .main
        ) { [weak self] notification in
            let app = notification.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication
            let bundleId = app?.bundleIdentifier ?? ""
            let pid = app?.processIdentifier ?? 0
            Task { @MainActor in
                self?.handleAppActivated(bundleId: bundleId, pid: pid)
            }
        }
    }

    private func handleAppActivated(bundleId: String, pid: pid_t) {
        keystrokeBuffer.handleAppSwitch(to: bundleId)
        _ = engine.handle(.reset)
        syncSuggestingFlag()
        ghostWindow.hideOverlay()

        if !OnboardingState.shouldSuppressCapture(bundleId: bundleId, excludedBundleIDs: loadExcludedBundleIDs()),
           let title = axProvider.captureActiveWindowTitle(for: pid),
           !title.isEmpty
        {
            let nowMs = Int64(Date().timeIntervalSince1970 * 1000)
            activityRing.record(
                appBundleId: bundleId,
                windowTitle: title,
                snippet: "",
                timestampMs: nowMs,
                excludedBundleIDs: loadExcludedBundleIDs()
            )
        }
    }

    private func setupKeyMonitors() {
        installCGEventTapIfPossible()

        if tapShared.eventTap == nil {
            globalKeyMonitor = NSEvent.addGlobalMonitorForEvents(matching: [.keyDown]) { [weak self] event in
                Task { @MainActor in
                    self?.handleFallbackGlobalKeyDown(event)
                }
            }
        }

        localKeyMonitor = NSEvent.addLocalMonitorForEvents(matching: [.keyDown]) { [weak self] event in
            guard let self else { return event }
            if self.handleLocalKeyDown(event) {
                return nil
            }
            return event
        }
    }

    private func installCGEventTapIfPossible() {
        guard tapShared.eventTap == nil else { return }
        let mask = CGEventMask(
            (1 << CGEventType.keyDown.rawValue) |
            (1 << CGEventType.leftMouseDown.rawValue)
        )
        let userInfo = Unmanaged.passUnretained(tapShared).toOpaque()
        guard let tap = CGEvent.tapCreate(
            tap: .cgSessionEventTap,
            place: .headInsertEventTap,
            options: .defaultTap,
            eventsOfInterest: mask,
            callback: cgEventTapCallback,
            userInfo: userInfo
        ) else {
            return
        }

        tapShared.eventTap = tap
        let source = CFMachPortCreateRunLoopSource(kCFAllocatorDefault, tap, 0)
        runLoopSource = source
        CFRunLoopAddSource(CFRunLoopGetMain(), source, .commonModes)
        CGEvent.tapEnable(tap: tap, enable: true)

        if let globalKeyMonitor {
            NSEvent.removeMonitor(globalKeyMonitor)
            self.globalKeyMonitor = nil
        }
    }

    @discardableResult
    private func handleLocalKeyDown(_ event: NSEvent) -> Bool {
        if onboardingController?.window?.isKeyWindow == true {
            return false
        }

        let nowMs = Int64(Date().timeIntervalSince1970 * 1000)
        if event.keyCode == 48 {
            if case .suggesting = engine.state {
                let effects = engine.handle(.acceptPressed(timestampMs: nowMs))
                syncSuggestingFlag()
                applyEffects(effects, isLocalScratchpad: true)
                return true
            }
            return false
        }
        if event.keyCode == 53 {
            if case .suggesting = engine.state {
                let effects = engine.handle(.dismissPressed)
                syncSuggestingFlag()
                applyEffects(effects, isLocalScratchpad: true)
                return true
            }
            return false
        }
        return false
    }

    private func handleFallbackGlobalKeyDown(_ event: NSEvent) {
        let nowMs = Int64(Date().timeIntervalSince1970 * 1000)
        if event.keyCode == 48 {
            if case .suggesting = engine.state {
                let effects = engine.handle(.acceptPressed(timestampMs: nowMs))
                syncSuggestingFlag()
                applyEffects(effects, isLocalScratchpad: false)
            }
            return
        }
        if event.keyCode == 53 {
            if case .suggesting = engine.state {
                let effects = engine.handle(.dismissPressed)
                syncSuggestingFlag()
                applyEffects(effects, isLocalScratchpad: false)
            }
            return
        }
        let hasShortcut = event.modifierFlags.contains(.command) || event.modifierFlags.contains(.control) || event.modifierFlags.contains(.option)
        handleTapKeystroke(
            keyCode: Int64(event.keyCode),
            characters: event.characters ?? "",
            hasShortcutModifier: hasShortcut
        )
    }

    func acceptActiveSuggestionFromTap() {
        let nowMs = Int64(Date().timeIntervalSince1970 * 1000)
        guard case .suggesting = engine.state else { return }
        let effects = engine.handle(.acceptPressed(timestampMs: nowMs))
        syncSuggestingFlag()
        keystrokeBuffer.clear()
        applyEffects(effects, isLocalScratchpad: false)
    }

    func dismissActiveSuggestionFromTap() {
        guard case .suggesting = engine.state else { return }
        let effects = engine.handle(.dismissPressed)
        syncSuggestingFlag()
        ghostWindow.hideOverlay()
        applyEffects(effects, isLocalScratchpad: false)
    }

    func handleMouseClickAndFocusPoll() {
        handleMouseOrNavigationReset()
    }

    func handleFocusNavigationPoll() {
        handleMouseOrNavigationReset()
    }

    func handleReturnSubmit() {
        let prefix = !lastActivePrefix.isEmpty ? lastActivePrefix : keystrokeBuffer.text
        let bundleId = !lastActiveBundleId.isEmpty
            ? lastActiveBundleId
            : (NSWorkspace.shared.frontmostApplication?.bundleIdentifier ?? "")
        if !prefix.isEmpty,
           !bundleId.isEmpty,
           !OnboardingState.shouldSuppressCapture(bundleId: bundleId, excludedBundleIDs: loadExcludedBundleIDs())
        {
            observeCompletedSentenceIfNeeded(from: prefix, appBundleId: bundleId, submitted: true)
        }
        handleMouseOrNavigationReset()
    }

    func handleMouseOrNavigationReset() {
        completionGeneration &+= 1
        completionTask?.cancel()
        completionInFlight = false
        lastRequestedPrefix = ""
        lastRequestedBundleId = ""
        ocrTask?.cancel()
        keystrokeBuffer.clear()
        lastActivePrefix = ""
        lastActiveBundleId = ""
        _ = engine.handle(.reset)
        syncSuggestingFlag()
        ghostWindow.hideOverlay()
    }

    func handleTapKeystroke(keyCode: Int64, characters: String, hasShortcutModifier: Bool) {
        let bundleId = NSWorkspace.shared.frontmostApplication?.bundleIdentifier ?? "unknown.app"
        if OnboardingState.shouldSuppressCapture(
            bundleId: bundleId,
            excludedBundleIDs: loadExcludedBundleIDs()
        ) {
            completionGeneration &+= 1
            completionTask?.cancel()
            completionInFlight = false
            lastRequestedPrefix = ""
            lastRequestedBundleId = ""
            keystrokeBuffer.clear()
            _ = engine.handle(.reset)
            syncSuggestingFlag()
            ghostWindow.hideOverlay()
            return
        }

        if !hasShortcutModifier {
            if keyCode == 51 {
                keystrokeBuffer.backspace(forBundleId: bundleId)
            } else if !characters.isEmpty {
                keystrokeBuffer.append(characters, forBundleId: bundleId)
            }
        }
        scheduleStreamingCompletionPoll()
    }

    private func scheduleStreamingCompletionPoll() {
        let now = Date()
        let throttleElapsed = now.timeIntervalSince(lastPollFireTime) >= 0.10
        let staleInFlight = !completionInFlight || now.timeIntervalSince(completionInFlightStartedAt) > 0.22
        if staleInFlight && throttleElapsed {
            lastPollFireTime = now
            pollAXAndRequestCompletion()
        }
        scheduleAXCompletionPoll(delaySeconds: 0.085)
    }

    private func scheduleAXCompletionPoll(delaySeconds: TimeInterval = 0.085) {
        debounceTimer?.invalidate()
        debounceTimer = Timer.scheduledTimer(withTimeInterval: delaySeconds, repeats: false) { [weak self] _ in
            Task { @MainActor in
                self?.lastPollFireTime = Date()
                self?.pollAXAndRequestCompletion()
            }
        }
    }

    private func pollAXAndRequestCompletion() {
        let excluded = loadExcludedBundleIDs()
        let frontmostBundleId = NSWorkspace.shared.frontmostApplication?.bundleIdentifier ?? ""
        if OnboardingState.shouldSuppressCapture(
            bundleId: frontmostBundleId,
            excludedBundleIDs: excluded
        ) {
            lastActivePrefix = ""
            lastActiveBundleId = ""
            _ = engine.handle(.reset)
            syncSuggestingFlag()
            ghostWindow.hideOverlay()
            return
        }

        switch axProvider.captureFocusedContext() {
        case .secureField:
            completionGeneration &+= 1
            completionTask?.cancel()
            completionInFlight = false
            lastRequestedPrefix = ""
            ocrTask?.cancel()
            keystrokeBuffer.clear()
            lastActivePrefix = ""
            lastActiveBundleId = ""
            _ = engine.handle(.reset)
            syncSuggestingFlag()
            ghostWindow.hideOverlay()
            targetDiagMenuItem.title = "Last Target: \(frontmostBundleId) (secure-suppressed)"
        case .nativeAutocompleteSuppressed:
            completionGeneration &+= 1
            completionTask?.cancel()
            completionInFlight = false
            lastRequestedPrefix = ""
            ocrTask?.cancel()
            keystrokeBuffer.clear()
            lastActivePrefix = ""
            lastActiveBundleId = ""
            _ = engine.handle(.reset)
            syncSuggestingFlag()
            ghostWindow.hideOverlay()
            targetDiagMenuItem.title = "Last Target: \(frontmostBundleId) (omnibox-suppressed)"
        case .unavailable:
            break
        case let .captured(ctx):
            if OnboardingState.shouldSuppressCapture(bundleId: ctx.appBundleId, excludedBundleIDs: excluded) {
                ghostWindow.hideOverlay()
                return
            }
            let adjustedCaret = ctx.caretIsExact
                ? CGPoint(x: ctx.caretOrigin.x + 1, y: ctx.caretOrigin.y)
                : ctx.caretOrigin
            dispatchCapturedContext(
                prefix: ctx.prefix,
                appBundleId: ctx.appBundleId,
                appPid: ctx.appPid,
                caretOrigin: adjustedCaret,
                caretHeight: ctx.caretHeight,
                strategy: ctx.strategy,
                axLabel: ctx.fieldLabel,
                axPlaceholder: ctx.placeholder,
                windowTitle: ctx.windowTitle,
                nearbyLabels: ctx.nearbyLabels,
                excluded: excluded
            )
        case let .needsKeystrokeBuffer(appBundleId, appPid, caretOrigin, caretHeight, caretIsExact, fieldLabel, placeholder, windowTitle, nearbyLabels):
            if OnboardingState.shouldSuppressCapture(bundleId: appBundleId, excludedBundleIDs: excluded) {
                ghostWindow.hideOverlay()
                return
            }
            let adjustedCaret = caretIsExact
                ? CGPoint(x: caretOrigin.x + 1, y: caretOrigin.y)
                : caretOrigin
            dispatchCapturedContext(
                prefix: keystrokeBuffer.text,
                appBundleId: appBundleId,
                appPid: appPid,
                caretOrigin: adjustedCaret,
                caretHeight: caretHeight,
                strategy: .keystrokeBuffer,
                axLabel: fieldLabel,
                axPlaceholder: placeholder,
                windowTitle: windowTitle,
                nearbyLabels: nearbyLabels,
                excluded: excluded
            )
        }
    }

    private func dispatchCapturedContext(
        prefix: String,
        appBundleId: String,
        appPid: pid_t,
        caretOrigin: CGPoint,
        caretHeight: CGFloat,
        strategy: CaptureStrategy,
        axLabel: String,
        axPlaceholder: String,
        windowTitle: String,
        nearbyLabels: [String],
        excluded: Set<String>
    ) {
        lastActivePrefix = prefix
        lastActiveBundleId = appBundleId
        lastCaretOrigin = caretOrigin
        lastCaretHeight = caretHeight
        observeCompletedSentenceIfNeeded(from: prefix, appBundleId: appBundleId, submitted: false)

        let cacheKey = "\(appPid):\(Int(caretOrigin.x / 60)):\(Int(caretOrigin.y / 40)):\(windowTitle)"
        let cachedOCR: [String]
        if let hit = cachedOCRLinesByCaretKey[cacheKey], Date().timeIntervalSince(hit.capturedAt) <= 4.0 {
            cachedOCR = hit.lines
        } else {
            cachedOCR = []
        }

        let fieldCtx = FieldContextExtractor.extract(
            axTitle: axLabel,
            axDescription: nil,
            axPlaceholder: axPlaceholder,
            axTitleElementText: nil,
            windowTitle: windowTitle,
            nearbyLabels: nearbyLabels,
            ocrLines: cachedOCR
        )

        let nowMs = Int64(Date().timeIntervalSince1970 * 1000)
        activityRing.record(
            appBundleId: appBundleId,
            windowTitle: fieldCtx.windowTitle,
            snippet: fieldCtx.ocrSnippet,
            timestampMs: nowMs,
            excludedBundleIDs: excluded
        )

        let ocrTag = cachedOCR.isEmpty ? "" : "+ocr"
        targetDiagMenuItem.title = "Last Target: \(appBundleId) (\(strategy.rawValue)\(ocrTag))"

        let activeEpoch = completionGeneration

        requestCompletion(
            prefix: prefix,
            appBundleId: appBundleId,
            axCaretOrigin: caretOrigin,
            caretHeight: caretHeight,
            fieldContext: fieldCtx,
            activityContext: activityRing.compactSummary(),
            epoch: activeEpoch
        )

        // When Screen Recording is granted and cache missed, proactively capture surrounding prose OCR
        // asynchronously so subsequent transformer suggestions and form fields have live screen context.
        if cachedOCR.isEmpty && ocrProvider.hasPermission() {
            ocrTask?.cancel()
            ocrTask = Task { [weak self] in
                guard let self else { return }
                let lines = await self.ocrProvider.captureNearbyTextLines(
                    axCaretOrigin: caretOrigin,
                    appPid: appPid,
                    windowTitle: windowTitle
                )
                guard !Task.isCancelled, !lines.isEmpty else { return }
                await MainActor.run {
                    guard activeEpoch == self.completionGeneration else { return }
                    if self.cachedOCRLinesByCaretKey.count > 24 {
                        self.cachedOCRLinesByCaretKey.removeAll()
                    }
                    self.cachedOCRLinesByCaretKey[cacheKey] = (lines, Date())
                    let enriched = FieldContextExtractor.extract(
                        axTitle: axLabel,
                        axDescription: nil,
                        axPlaceholder: axPlaceholder,
                        axTitleElementText: nil,
                        windowTitle: windowTitle,
                        nearbyLabels: nearbyLabels,
                        ocrLines: lines
                    )
                    self.activityRing.record(
                        appBundleId: appBundleId,
                        windowTitle: enriched.windowTitle,
                        snippet: enriched.ocrSnippet,
                        timestampMs: Int64(Date().timeIntervalSince1970 * 1000),
                        excludedBundleIDs: excluded
                    )
                    self.targetDiagMenuItem.title = "Last Target: \(appBundleId) (\(strategy.rawValue)+ocr)"
                    self.requestCompletion(
                        prefix: self.lastActivePrefix.isEmpty ? prefix : self.lastActivePrefix,
                        appBundleId: appBundleId,
                        axCaretOrigin: self.lastCaretOrigin,
                        caretHeight: self.lastCaretHeight,
                        fieldContext: enriched,
                        activityContext: self.activityRing.compactSummary(),
                        epoch: activeEpoch,
                        forceRefresh: true
                    )
                }
            }
        }
    }

    private func requestCompletion(
        prefix: String,
        appBundleId: String,
        axCaretOrigin: CGPoint,
        caretHeight: CGFloat,
        fieldContext: FieldContext? = nil,
        activityContext: String = "",
        epoch: UInt64? = nil,
        forceRefresh: Bool = false
    ) {
        let activeEpoch = epoch ?? completionGeneration

        let nowMs = Int64(Date().timeIntervalSince1970 * 1000)
        let preEffects = engine.handle(.inputChanged(
            prefix: prefix,
            appBundleId: appBundleId,
            caretPoint: axCaretOrigin,
            timestampMs: nowMs
        ))
        syncSuggestingFlag()
        let isScratchpad = scratchpadWindow?.isKeyWindow == true
        applyEffects(preEffects, caretHeight: caretHeight, isLocalScratchpad: isScratchpad)

        let trimmedPrefix = prefix.trimmingCharacters(in: .whitespacesAndNewlines)
        let hasExplicitFormField = !(fieldContext?.fieldLabel ?? "").isEmpty || !(fieldContext?.placeholder ?? "").isEmpty
        guard trimmedPrefix.count >= 3 || (trimmedPrefix.isEmpty && hasExplicitFormField) else {
            ghostWindow.hideOverlay()
            return
        }

        // Steady type-through hold: if the user is smoothly typing through a suggestion with >= 10 chars left,
        // keep it pinned with zero flicker instead of tearing it down on redundant daemon requests.
        if !forceRefresh, case let .suggesting(ctx) = engine.state, ctx.appBundleId == appBundleId, ctx.suggestion.count >= 10 {
            return
        }

        // Streaming continuation guard: let a recent (<220ms) in-flight request complete instead of cancelling
        // on every keystroke; when it finishes, realignSuggestion() matches or immediately re-polls.
        let now = Date()
        if !forceRefresh, completionInFlight, lastRequestedBundleId == appBundleId, now.timeIntervalSince(completionInFlightStartedAt) < 0.22 {
            return
        }

        let req = CompleteRequest(
            id: UUID().uuidString,
            prefix: prefix,
            appBundleId: appBundleId,
            fieldLabel: fieldContext?.fieldLabel.isEmpty == false ? fieldContext?.fieldLabel : nil,
            placeholder: fieldContext?.placeholder.isEmpty == false ? fieldContext?.placeholder : nil,
            windowTitle: fieldContext?.windowTitle.isEmpty == false ? fieldContext?.windowTitle : nil,
            ocrContext: fieldContext?.ocrSnippet.isEmpty == false ? fieldContext?.ocrSnippet : nil,
            activityContext: activityContext.isEmpty ? nil : activityContext
        )

        inFlightRequestID &+= 1
        let activeReqID = inFlightRequestID
        completionInFlight = true
        completionInFlightStartedAt = now
        lastRequestedPrefix = prefix
        lastRequestedBundleId = appBundleId

        let client = socketClient
        completionTask?.cancel()
        completionTask = Task.detached(priority: .userInitiated) { [weak self] in
            let start = DispatchTime.now().uptimeNanoseconds
            do {
                let resp = try client.complete(req)
                let elapsedMs = Double(DispatchTime.now().uptimeNanoseconds - start) / 1_000_000.0
                await MainActor.run {
                    guard let self,
                          !Task.isCancelled,
                          activeEpoch == self.completionGeneration,
                          activeReqID == self.inFlightRequestID
                    else { return }
                    self.completionInFlight = false
                    let reportedLatency = resp.latencyMs ?? elapsedMs
                    let livePrefix = self.lastActivePrefix.isEmpty ? prefix : self.lastActivePrefix
                    let liveCaretOrigin = self.lastCaretOrigin == .zero ? axCaretOrigin : self.lastCaretOrigin
                    let liveCaretHeight = self.lastCaretHeight > 0 ? self.lastCaretHeight : caretHeight

                    guard resp.ok, let rawSuggestion = resp.suggestion, !rawSuggestion.isEmpty else {
                        self.suggestionDiagMenuItem.title = "Last Suggestion: (none)"
                        if case .suggesting = self.engine.state {
                            // Keep valid type-through suggestion if any
                        } else if livePrefix != prefix && livePrefix.trimmingCharacters(in: .whitespacesAndNewlines).count >= 3 {
                            self.scheduleAXCompletionPoll(delaySeconds: 0.02)
                        } else {
                            self.ghostWindow.hideOverlay()
                        }
                        return
                    }

                    guard let alignedSuggestion = GhostTextEngine.realignSuggestion(
                        requestPrefix: prefix,
                        currentPrefix: livePrefix,
                        suggestion: rawSuggestion
                    ) else {
                        // User typed past/diverged while inference ran: stream the updated prefix right away.
                        if livePrefix.trimmingCharacters(in: .whitespacesAndNewlines).count >= 3 {
                            self.scheduleAXCompletionPoll(delaySeconds: 0.02)
                        }
                        return
                    }

                    let effects = self.engine.handle(.completionReceived(
                        prefix: livePrefix,
                        rawSuggestion: alignedSuggestion,
                        caretPoint: liveCaretOrigin,
                        latencyMs: reportedLatency,
                        adapterVersion: resp.adapterVersion ?? "unknown",
                        appBundleId: appBundleId,
                        timestampMs: Int64(Date().timeIntervalSince1970 * 1000)
                    ))
                    self.syncSuggestingFlag()
                    let truncated = alignedSuggestion.count > 28 ? String(alignedSuggestion.prefix(28)) + "…" : alignedSuggestion
                    self.suggestionDiagMenuItem.title = "Last Suggestion: \(truncated)"

                    self.applyEffects(effects, caretHeight: liveCaretHeight, isLocalScratchpad: self.scratchpadWindow?.isKeyWindow == true)
                    self.updateMenuMetrics()
                }
            } catch {
                await MainActor.run {
                    guard let self,
                          !Task.isCancelled,
                          activeEpoch == self.completionGeneration,
                          activeReqID == self.inFlightRequestID
                    else { return }
                    self.completionInFlight = false
                    self.healthMenuItem.title = "Daemon: Disconnected (\(error.localizedDescription))"
                    self.syncSuggestingFlag()
                    self.ghostWindow.hideOverlay()
                }
            }
        }
    }

    private func isMonospaceApp(_ bundleId: String) -> Bool {
        let lower = bundleId.lowercased()
        return lower.contains("vscode")
            || lower.contains("xcode")
            || lower.contains("terminal")
            || lower.contains("iterm")
            || lower.contains("cursor")
            || lower.contains("antigravity")
            || lower.contains("scratchpad")
    }

    private func syncSuggestingFlag() {
        if case .suggesting = engine.state {
            tapShared.setSuggesting(true)
        } else {
            tapShared.setSuggesting(false)
        }
    }

    private func applyEffects(
        _ effects: [GhostTextEffect],
        caretHeight: CGFloat = 18.0,
        isLocalScratchpad: Bool
    ) {
        for effect in effects {
            switch effect {
            case let .showOverlay(suggestion: suggestion, caretPoint: caretPoint):
                let activeBundleId: String
                if case let .suggesting(ctx) = engine.state {
                    activeBundleId = ctx.appBundleId
                } else {
                    activeBundleId = NSWorkspace.shared.frontmostApplication?.bundleIdentifier ?? ""
                }
                ghostWindow.showSuggestion(
                    suggestion,
                    axCaretOrigin: caretPoint,
                    caretHeight: caretHeight,
                    useMonospace: isMonospaceApp(activeBundleId)
                )
            case .hideOverlay:
                ghostWindow.hideOverlay()
            case let .insertText(text):
                if isLocalScratchpad, let tv = scratchpadTextView {
                    tv.insertText(text, replacementRange: tv.selectedRange())
                } else {
                    axProvider.insertTextViaCGEvent(text)
                }
            case let .sendAcceptTelemetry(prefix: prefix, completion: completion, appBundleId: appBundleId):
                let acceptReq = AcceptRequest(
                    id: UUID().uuidString,
                    prefix: prefix,
                    completion: completion,
                    appBundleId: appBundleId
                )
                let client = socketClient
                Task.detached(priority: .utility) {
                    _ = try? client.accept(acceptReq)
                }
            case let .sendRejectTelemetry(prefix: prefix, completion: completion, reason: reason, appBundleId: appBundleId):
                let rejectReq = RejectRequest(
                    id: UUID().uuidString,
                    prefix: prefix,
                    completion: completion,
                    reason: reason,
                    appBundleId: appBundleId
                )
                let client = socketClient
                Task.detached(priority: .utility) {
                    _ = try? client.reject(rejectReq)
                }
            }
        }
    }

    private func observeCompletedSentenceIfNeeded(from prefix: String, appBundleId: String, submitted: Bool) {
        guard let sentence = FieldContextExtractor.extractCompletedSentence(from: prefix, submitted: submitted) else {
            return
        }
        guard sentence != lastObservedSentence else {
            return
        }
        lastObservedSentence = sentence
        let observeReq = ObserveRequest(
            id: UUID().uuidString,
            text: sentence,
            appBundleId: appBundleId
        )
        let client = socketClient
        Task.detached(priority: .utility) {
            _ = try? client.observe(observeReq)
        }
    }

    private func refreshHealthAndPermissions() {
        let trusted = axProvider.isTrusted(prompt: false)
        if trusted {
            installCGEventTapIfPossible()
        }
        tapShared.setLocalOverlayWindowKey(
            (onboardingController?.window?.isKeyWindow == true) || (scratchpadWindow?.isKeyWindow == true)
        )

        axStatusMenuItem.title = trusted
            ? "Accessibility: Granted"
            : "Accessibility: Not Granted (Demo Mode available)"
        axGrantMenuItem.isHidden = trusted

        let ocrGranted = ocrProvider.hasPermission()
        ocrStatusMenuItem.title = ocrGranted
            ? "Screen Recording (OCR): Granted"
            : "Screen Recording (OCR): Optional (Not Granted)"
        ocrGrantMenuItem.isHidden = ocrGranted

        do {
            let health = try socketClient.health()
            if health.ok {
                let engineName = health.engine ?? "local-fast"
                healthMenuItem.title = "Daemon: Healthy (\(engineName))"
                adapterMenuItem.title = "Adapter: \(health.adapterVersion ?? "v0")"
                statusItem?.button?.title = "Mesh ●"
            } else {
                healthMenuItem.title = "Daemon: Error (\(health.error ?? "unknown"))"
                statusItem?.button?.title = "Mesh ○"
            }
        } catch {
            healthMenuItem.title = "Daemon: Offline"
            statusItem?.button?.title = "Mesh ○"
        }
        updateMenuMetrics()
    }

    private func updateMenuMetrics() {
        if let last = engine.metrics.lastLatencyMs {
            let budgetTag = engine.metrics.lastWithinBudget ? "OK <60ms" : "OVER 60ms"
            latencyMenuItem.title = String(format: "Last Latency: %.2f ms (%@)", last, budgetTag)
        }
    }

    @objc private func openAccessibilitySettings() {
        axProvider.openAccessibilitySettings()
    }

    @objc private func openScreenRecordingSettings() {
        ocrProvider.openScreenRecordingSettings()
    }

    @objc private func openPersonalProfile() {
        let appSupport = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
            ?? URL(fileURLWithPath: NSTemporaryDirectory())
        let profileURL = appSupport
            .appendingPathComponent("SovereignAutocomplete", isDirectory: true)
            .appendingPathComponent("profile.json")
        if FileManager.default.fileExists(atPath: profileURL.path) {
            NSWorkspace.shared.open(profileURL)
        }
    }

    @objc private func openOnboarding() {
        if let controller = onboardingController {
            controller.showOnboarding()
            return
        }

        let initialState = OnboardingState(
            excludedBundleIDs: loadExcludedBundleIDs(),
            isAccessibilityGranted: axProvider.isTrusted(prompt: false),
            isDaemonHealthy: (try? socketClient.health().ok) ?? false,
            hasCompletedOnboarding: UserDefaults.standard.bool(forKey: DefaultsKeys.hasCompletedOnboarding)
        )

        let controller = OnboardingWindowController(
            initialState: initialState,
            socketClient: socketClient,
            axProvider: axProvider,
            ghostWindow: ghostWindow,
            onExcludedAppsChanged: { bundleIDs in
                UserDefaults.standard.set(bundleIDs, forKey: DefaultsKeys.excludedBundleIDs)
            },
            onOnboardingCompleted: {
                UserDefaults.standard.set(true, forKey: DefaultsKeys.hasCompletedOnboarding)
            }
        )
        onboardingController = controller
        controller.showOnboarding()
    }

    @objc private func openScratchpad() {
        if let existing = scratchpadWindow {
            existing.makeKeyAndOrderFront(nil)
            NSApp.activate(ignoringOtherApps: true)
            return
        }

        let window = NSWindow(
            contentRect: NSRect(x: 240, y: 320, width: 620, height: 340),
            styleMask: [.titled, .closable, .resizable],
            backing: .buffered,
            defer: false
        )
        window.title = "Sovereign Autocomplete Scratchpad (Tab: Accept, Esc: Dismiss)"
        window.isReleasedWhenClosed = false

        let scrollView = NSScrollView(frame: window.contentView?.bounds ?? .zero)
        scrollView.autoresizingMask = [.width, .height]
        scrollView.hasVerticalScroller = true

        let textView = NSTextView(frame: scrollView.bounds)
        textView.autoresizingMask = [.width, .height]
        textView.font = NSFont.monospacedSystemFont(ofSize: 14, weight: .regular)
        textView.isAutomaticQuoteSubstitutionEnabled = false
        textView.isAutomaticDashSubstitutionEnabled = false
        textView.delegate = self
        textView.string = "// Type here to test live ghost-text completions (e.g. func , import , struct )\n"
        textView.setSelectedRange(NSRange(location: textView.string.utf16.count, length: 0))

        scrollView.documentView = textView
        window.contentView = scrollView
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)

        scratchpadWindow = window
        scratchpadTextView = textView
    }

    public func textDidChange(_ notification: Notification) {
        guard let textView = scratchpadTextView else { return }
        let selection = textView.selectedRange()
        let nsText = textView.string as NSString
        let caretLoc = min(selection.location, nsText.length)
        let prefix = nsText.substring(to: caretLoc)

        var axCaret = CGPoint(x: 300, y: 300)
        var caretHeight: CGFloat = 18.0
        if let layoutManager = textView.layoutManager,
           let textContainer = textView.textContainer,
           let window = textView.window
        {
            let glyphRange = layoutManager.glyphRange(forCharacterRange: NSRange(location: caretLoc, length: 0), actualCharacterRange: nil)
            let rectInView = layoutManager.boundingRect(forGlyphRange: glyphRange, in: textContainer)
            let pointInView = NSPoint(x: rectInView.maxX, y: rectInView.minY)
            let pointInWindow = textView.convert(pointInView, to: nil)
            let cocoaScreenPt = window.convertPoint(toScreen: pointInWindow)
            let primaryHeight = NSScreen.screens.first?.frame.height ?? 1080.0
            axCaret = CGPoint(x: cocoaScreenPt.x, y: primaryHeight - cocoaScreenPt.y)
            if rectInView.height > 0 {
                caretHeight = rectInView.height
            }
        }

        requestCompletion(
            prefix: String(prefix.suffix(256)),
            appBundleId: "com.cmp.autocomplete.scratchpad",
            axCaretOrigin: axCaret,
            caretHeight: caretHeight
        )
    }

    @objc private func quitApp() {
        NSApp.terminate(nil)
    }
}

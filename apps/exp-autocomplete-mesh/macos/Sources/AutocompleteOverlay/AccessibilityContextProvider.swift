import AppKit
import ApplicationServices
import Foundation

public enum CaptureStrategy: String, Sendable {
    case axValue
    case axRange
    case axMarker
    case keystrokeBuffer
}

public struct FocusedInputContext: Sendable {
    public let prefix: String
    public let appBundleId: String
    public let appPid: pid_t
    public let caretOrigin: CGPoint
    public let caretHeight: CGFloat
    public let caretIsExact: Bool
    public let strategy: CaptureStrategy
    public let fieldLabel: String
    public let placeholder: String
    public let windowTitle: String
    public let nearbyLabels: [String]
}

public enum CaptureOutcome: Sendable {
    case captured(FocusedInputContext)
    case needsKeystrokeBuffer(
        appBundleId: String,
        appPid: pid_t,
        caretOrigin: CGPoint,
        caretHeight: CGFloat,
        caretIsExact: Bool,
        fieldLabel: String,
        placeholder: String,
        windowTitle: String,
        nearbyLabels: [String]
    )
    case secureField
    case nativeAutocompleteSuppressed
    case unavailable
}

public final class AccessibilityContextProvider {
    private var manualAccessibilityAppliedPids: Set<pid_t> = []

    public init() {}

    public func isTrusted(prompt: Bool = false) -> Bool {
        if prompt {
            let key = "AXTrustedCheckOptionPrompt" as CFString
            let options = [key: kCFBooleanTrue as AnyObject] as CFDictionary
            return AXIsProcessTrustedWithOptions(options)
        }
        return AXIsProcessTrusted()
    }

    public func openAccessibilitySettings() {
        guard let url = URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility") else {
            return
        }
        NSWorkspace.shared.open(url)
    }

    private func ensureManualAccessibilityIfNeeded(for app: NSRunningApplication?) {
        guard let app else { return }
        let pid = app.processIdentifier
        guard !manualAccessibilityAppliedPids.contains(pid) else { return }
        manualAccessibilityAppliedPids.insert(pid)
        let appElement = AXUIElementCreateApplication(pid)
        _ = AXUIElementSetAttributeValue(
            appElement,
            "AXManualAccessibility" as CFString,
            kCFBooleanTrue
        )
        _ = AXUIElementSetAttributeValue(
            appElement,
            "AXEnhancedUserInterface" as CFString,
            kCFBooleanTrue
        )
    }

    public func captureFocusedContext(maxPrefixChars: Int = 512) -> CaptureOutcome {
        guard isTrusted(prompt: false) else {
            return .unavailable
        }

        let frontApp = NSWorkspace.shared.frontmostApplication
        ensureManualAccessibilityIfNeeded(for: frontApp)
        let bundleId = frontApp?.bundleIdentifier ?? "unknown.app"
        let appPid = frontApp?.processIdentifier ?? 0
        let windowTitle = readFocusedWindowTitle(for: appPid) ?? ""

        let systemWide = AXUIElementCreateSystemWide()
        var focusedRef: CFTypeRef?
        guard AXUIElementCopyAttributeValue(
            systemWide,
            kAXFocusedUIElementAttribute as CFString,
            &focusedRef
        ) == .success,
              let focusedElement = focusedRef
        else {
            let fallbackCaret = mouseFallbackAXPoint(offsetY: 18)
            return .needsKeystrokeBuffer(
                appBundleId: bundleId,
                appPid: appPid,
                caretOrigin: fallbackCaret,
                caretHeight: 18.0,
                caretIsExact: false,
                fieldLabel: "",
                placeholder: "",
                windowTitle: windowTitle,
                nearbyLabels: []
            )
        }

        let element = unsafeDowncast(focusedElement, to: AXUIElement.self)

        // Immediately suppress capture on secure text fields
        if isSecureField(element) {
            return .secureField
        }

        // Suppress native browser omnibox / search bars where OS dropdowns conflict with inline ghost text
        if isNativeAutocompleteField(element) {
            return .nativeAutocompleteSuppressed
        }

        let fieldMeta = extractFieldMetadata(from: element)
        let effectiveWindowTitle = windowTitle.isEmpty ? (readWindowTitleFromElement(element) ?? "") : windowTitle

        let selectedRange = readSelectedTextRange(element)
        let textMarkerRange = readSelectedTextMarkerRange(element)
        let fullTextValue = readStringAttribute(element, attribute: kAXValueAttribute as CFString)

        // Strategy A: kAXValueAttribute + kAXSelectedTextRangeAttribute
        if let fullText = fullTextValue {
            let caretLoc = selectedRange.map { max(0, min($0.location, fullText.utf16.count)) } ?? fullText.utf16.count
            let prefixEnd = String.Index(utf16Offset: caretLoc, in: fullText)
            let rawPrefix = String(fullText[..<prefixEnd])
            let prefix = rawPrefix.count > maxPrefixChars ? String(rawPrefix.suffix(maxPrefixChars)) : rawPrefix
            let (caretOrigin, caretHeight, caretIsExact) = resolveCaretGeometry(
                element: element,
                selectedRange: selectedRange,
                textMarkerRange: textMarkerRange,
                prefixForEstimate: prefix
            )
            return .captured(FocusedInputContext(
                prefix: prefix,
                appBundleId: bundleId,
                appPid: appPid,
                caretOrigin: caretOrigin,
                caretHeight: caretHeight,
                caretIsExact: caretIsExact,
                strategy: .axValue,
                fieldLabel: fieldMeta.label,
                placeholder: fieldMeta.placeholder,
                windowTitle: effectiveWindowTitle,
                nearbyLabels: fieldMeta.nearbyLabels
            ))
        }

        // Strategy B: kAXStringForRangeParameterizedAttribute
        if let range = selectedRange, range.location >= 0 {
            let start = max(0, range.location - maxPrefixChars)
            let length = range.location - start
            var prefixRange = CFRange(location: start, length: length)
            if let rangeVal = AXValueCreate(.cfRange, &prefixRange) {
                var strRef: CFTypeRef?
                if AXUIElementCopyParameterizedAttributeValue(
                    element,
                    kAXStringForRangeParameterizedAttribute as CFString,
                    rangeVal,
                    &strRef
                ) == .success,
                   let prefix = strRef as? String
                {
                    let (caretOrigin, caretHeight, caretIsExact) = resolveCaretGeometry(
                        element: element,
                        selectedRange: selectedRange,
                        textMarkerRange: textMarkerRange,
                        prefixForEstimate: prefix
                    )
                    return .captured(FocusedInputContext(
                        prefix: prefix,
                        appBundleId: bundleId,
                        appPid: appPid,
                        caretOrigin: caretOrigin,
                        caretHeight: caretHeight,
                        caretIsExact: caretIsExact,
                        strategy: .axRange,
                        fieldLabel: fieldMeta.label,
                        placeholder: fieldMeta.placeholder,
                        windowTitle: effectiveWindowTitle,
                        nearbyLabels: fieldMeta.nearbyLabels
                    ))
                }
            }
        }

        // Strategy C: kAXSelectedTextMarkerRangeAttribute + kAXStringForTextMarkerRangeParameterizedAttribute
        if let markerRange = textMarkerRange {
            var strRef: CFTypeRef?
            if AXUIElementCopyParameterizedAttributeValue(
                element,
                "AXStringForTextMarkerRange" as CFString,
                markerRange,
                &strRef
            ) == .success,
               let text = strRef as? String,
               !text.isEmpty
            {
                let prefix = text.count > maxPrefixChars ? String(text.suffix(maxPrefixChars)) : text
                let (caretOrigin, caretHeight, caretIsExact) = resolveCaretGeometry(
                    element: element,
                    selectedRange: selectedRange,
                    textMarkerRange: textMarkerRange,
                    prefixForEstimate: prefix
                )
                return .captured(FocusedInputContext(
                    prefix: prefix,
                    appBundleId: bundleId,
                    appPid: appPid,
                    caretOrigin: caretOrigin,
                    caretHeight: caretHeight,
                    caretIsExact: caretIsExact,
                    strategy: .axMarker,
                    fieldLabel: fieldMeta.label,
                    placeholder: fieldMeta.placeholder,
                    windowTitle: effectiveWindowTitle,
                    nearbyLabels: fieldMeta.nearbyLabels
                ))
            }
        }

        let (caretOrigin, caretHeight, caretIsExact) = resolveCaretGeometry(
            element: element,
            selectedRange: selectedRange,
            textMarkerRange: textMarkerRange,
            prefixForEstimate: ""
        )

        // Strategy D: Caller falls back to KeystrokeBuffer while using AX/mouse caret geometry
        return .needsKeystrokeBuffer(
            appBundleId: bundleId,
            appPid: appPid,
            caretOrigin: caretOrigin,
            caretHeight: caretHeight,
            caretIsExact: caretIsExact,
            fieldLabel: fieldMeta.label,
            placeholder: fieldMeta.placeholder,
            windowTitle: effectiveWindowTitle,
            nearbyLabels: fieldMeta.nearbyLabels
        )
    }

    public func insertTextViaCGEvent(_ text: String) {
        guard isTrusted(prompt: false), !text.isEmpty else { return }
        let utf16 = Array(text.utf16)
        guard let source = CGEventSource(stateID: .hidSystemState),
              let keyDown = CGEvent(keyboardEventSource: source, virtualKey: 0, keyDown: true),
              let keyUp = CGEvent(keyboardEventSource: source, virtualKey: 0, keyDown: false)
        else {
            return
        }
        keyDown.keyboardSetUnicodeString(stringLength: utf16.count, unicodeString: utf16)
        keyUp.keyboardSetUnicodeString(stringLength: utf16.count, unicodeString: utf16)
        keyDown.post(tap: .cghidEventTap)
        keyUp.post(tap: .cghidEventTap)
    }

    // MARK: - Private AX Helpers

    private func isSecureField(_ element: AXUIElement) -> Bool {
        if let subrole = readStringAttribute(element, attribute: kAXSubroleAttribute as CFString),
           subrole == "AXSecureTextField" || subrole.localizedCaseInsensitiveContains("Secure")
        {
            return true
        }
        if let role = readStringAttribute(element, attribute: kAXRoleAttribute as CFString),
           role == "AXSecureTextField"
        {
            return true
        }
        return false
    }

    private func readStringAttribute(_ element: AXUIElement, attribute: CFString) -> String? {
        var ref: CFTypeRef?
        guard AXUIElementCopyAttributeValue(element, attribute, &ref) == .success else {
            return nil
        }
        return ref as? String
    }

    private func readSelectedTextRange(_ element: AXUIElement) -> CFRange? {
        var rangeRef: CFTypeRef?
        guard AXUIElementCopyAttributeValue(
            element,
            kAXSelectedTextRangeAttribute as CFString,
            &rangeRef
        ) == .success,
              let rangeValue = rangeRef
        else {
            return nil
        }
        var cfRange = CFRange(location: 0, length: 0)
        let axRangeVal = unsafeDowncast(rangeValue, to: AXValue.self)
        guard AXValueGetValue(axRangeVal, .cfRange, &cfRange) else {
            return nil
        }
        return cfRange
    }

    private func readSelectedTextMarkerRange(_ element: AXUIElement) -> CFTypeRef? {
        var markerRef: CFTypeRef?
        guard AXUIElementCopyAttributeValue(
            element,
            "AXSelectedTextMarkerRange" as CFString,
            &markerRef
        ) == .success
        else {
            return nil
        }
        return markerRef
    }

    private func isNativeAutocompleteField(_ element: AXUIElement) -> Bool {
        let title = readStringAttribute(element, attribute: kAXTitleAttribute as CFString) ?? ""
        let desc = readStringAttribute(element, attribute: kAXDescriptionAttribute as CFString) ?? ""
        let combined = "\(title) \(desc)".lowercased()
        return combined.contains("address and search bar")
            || combined.contains("smart search field")
            || combined.contains("search tabs")
    }

    private func readElementFrame(_ element: AXUIElement) -> CGRect? {
        var posRef: CFTypeRef?
        guard AXUIElementCopyAttributeValue(element, kAXPositionAttribute as CFString, &posRef) == .success,
              let posVal = posRef
        else {
            return nil
        }
        var pt = CGPoint.zero
        let axPos = unsafeDowncast(posVal, to: AXValue.self)
        guard AXValueGetValue(axPos, .cgPoint, &pt) else { return nil }

        var size = CGSize(width: 240, height: 24)
        var sizeRef: CFTypeRef?
        if AXUIElementCopyAttributeValue(element, kAXSizeAttribute as CFString, &sizeRef) == .success,
           let sizeVal = sizeRef
        {
            let axSize = unsafeDowncast(sizeVal, to: AXValue.self)
            _ = AXValueGetValue(axSize, .cgSize, &size)
        }
        return CGRect(origin: pt, size: size)
    }

    private func isPlausibleCaretRect(_ rect: CGRect, elementFrame: CGRect?) -> Bool {
        if rect.height <= 0 || rect.height > 120 {
            return false
        }
        if rect.origin.x <= 1 && rect.origin.y <= 1 {
            return false
        }
        if let frame = elementFrame {
            return frame.insetBy(dx: -40, dy: -40).contains(rect.origin)
        }
        return true
    }

    private func resolveCaretGeometry(
        element: AXUIElement,
        selectedRange: CFRange?,
        textMarkerRange: CFTypeRef?,
        prefixForEstimate: String
    ) -> (CGPoint, CGFloat, Bool) {
        let elementFrame = readElementFrame(element)

        // 1. Try kAXBoundsForRangeParameterizedAttribute at (caretLocation, 0)
        if let range = selectedRange {
            var zeroLenRange = CFRange(location: max(0, range.location), length: 0)
            if let rect = boundsForCFRange(element, range: &zeroLenRange),
               isPlausibleCaretRect(rect, elementFrame: elementFrame)
            {
                return (rect.origin, rect.height, true)
            }
            // Retry with (caretLocation - 1, 1) and position at (rect.maxX, rect.minY)
            if range.location > 0 {
                var prevCharRange = CFRange(location: range.location - 1, length: 1)
                if let rect = boundsForCFRange(element, range: &prevCharRange),
                   isPlausibleCaretRect(rect, elementFrame: elementFrame)
                {
                    return (CGPoint(x: rect.maxX, y: rect.minY), rect.height, true)
                }
            }
        }

        // 2. Try kAXBoundsForTextMarkerRangeParameterizedAttribute
        if let markerRange = textMarkerRange {
            var boundsRef: CFTypeRef?
            if AXUIElementCopyParameterizedAttributeValue(
                element,
                "AXBoundsForTextMarkerRange" as CFString,
                markerRange,
                &boundsRef
            ) == .success,
               let boundsVal = boundsRef
            {
                var rect = CGRect.zero
                let axBounds = unsafeDowncast(boundsVal, to: AXValue.self)
                if AXValueGetValue(axBounds, .cgRect, &rect),
                   isPlausibleCaretRect(rect, elementFrame: elementFrame)
                {
                    return (CGPoint(x: rect.maxX, y: rect.minY), rect.height, true)
                }
            }
        }

        // 3. Inline estimate inside elementFrame using trailing line character count
        if let frame = elementFrame {
            let lastLine = prefixForEstimate.components(separatedBy: .newlines).last ?? ""
            let estimatedX = min(frame.width - 24, CGFloat(lastLine.count) * 7.6 + 12)
            let topInset = frame.height > 44 ? 10.0 : max(2.0, (frame.height - 18.0) / 2.0)
            let inlineOrigin = CGPoint(x: frame.origin.x + max(10, estimatedX), y: frame.origin.y + topInset)
            return (inlineOrigin, 18.0, false)
        }

        // 4. Final fallback: mouse location shifted slightly below cursor
        return (mouseFallbackAXPoint(offsetY: 18), 18.0, false)
    }

    private func boundsForCFRange(_ element: AXUIElement, range: inout CFRange) -> CGRect? {
        guard let rangeVal = AXValueCreate(.cfRange, &range) else { return nil }
        var boundsRef: CFTypeRef?
        guard AXUIElementCopyParameterizedAttributeValue(
            element,
            kAXBoundsForRangeParameterizedAttribute as CFString,
            rangeVal,
            &boundsRef
        ) == .success,
              let boundsVal = boundsRef
        else {
            return nil
        }
        var rect = CGRect.zero
        let axBounds = unsafeDowncast(boundsVal, to: AXValue.self)
        guard AXValueGetValue(axBounds, .cgRect, &rect) else {
            return nil
        }
        return rect
    }

    public func captureActiveWindowTitle(for pid: pid_t) -> String? {
        readFocusedWindowTitle(for: pid)
    }

    private func readFocusedWindowTitle(for pid: pid_t) -> String? {
        guard pid > 0, isTrusted(prompt: false) else { return nil }
        let appElem = AXUIElementCreateApplication(pid)
        var winRef: CFTypeRef?
        guard AXUIElementCopyAttributeValue(appElem, kAXFocusedWindowAttribute as CFString, &winRef) == .success,
              let winVal = winRef
        else {
            return nil
        }
        let winElem = unsafeDowncast(winVal, to: AXUIElement.self)
        return readStringAttribute(winElem, attribute: kAXTitleAttribute as CFString)
    }

    private func readWindowTitleFromElement(_ element: AXUIElement) -> String? {
        var winRef: CFTypeRef?
        guard AXUIElementCopyAttributeValue(element, kAXWindowAttribute as CFString, &winRef) == .success,
              let winVal = winRef
        else {
            return nil
        }
        let winElem = unsafeDowncast(winVal, to: AXUIElement.self)
        return readStringAttribute(winElem, attribute: kAXTitleAttribute as CFString)
    }

    private func extractFieldMetadata(from element: AXUIElement) -> (label: String, placeholder: String, nearbyLabels: [String]) {
        var titleElementText: String?
        var titleElemRef: CFTypeRef?
        if AXUIElementCopyAttributeValue(element, kAXTitleUIElementAttribute as CFString, &titleElemRef) == .success,
           let teVal = titleElemRef
        {
            let te = unsafeDowncast(teVal, to: AXUIElement.self)
            titleElementText = readStringAttribute(te, attribute: kAXValueAttribute as CFString)
                ?? readStringAttribute(te, attribute: kAXTitleAttribute as CFString)
        }

        let axTitle = readStringAttribute(element, attribute: kAXTitleAttribute as CFString)
        let axDesc = readStringAttribute(element, attribute: kAXDescriptionAttribute as CFString)
        let axPlaceholder = readStringAttribute(element, attribute: kAXPlaceholderValueAttribute as CFString) ?? ""

        var labelParts: [String] = []
        for candidate in [titleElementText, axTitle, axDesc] {
            if let text = candidate?.trimmingCharacters(in: .whitespacesAndNewlines), !text.isEmpty {
                if !labelParts.contains(where: { $0.caseInsensitiveCompare(text) == .orderedSame }) {
                    labelParts.append(text)
                }
            }
        }

        var nearby: [String] = []
        var parentRef: CFTypeRef?
        if AXUIElementCopyAttributeValue(element, kAXParentAttribute as CFString, &parentRef) == .success,
           let pVal = parentRef
        {
            let parent = unsafeDowncast(pVal, to: AXUIElement.self)
            var childrenRef: CFTypeRef?
            if AXUIElementCopyAttributeValue(parent, kAXChildrenAttribute as CFString, &childrenRef) == .success,
               let children = childrenRef as? [AXUIElement]
            {
                for child in children.prefix(8) {
                    if let role = readStringAttribute(child, attribute: kAXRoleAttribute as CFString),
                       role == kAXStaticTextRole as String,
                       let val = readStringAttribute(child, attribute: kAXValueAttribute as CFString)?
                        .trimmingCharacters(in: .whitespacesAndNewlines),
                       !val.isEmpty
                    {
                        nearby.append(val)
                        if nearby.count >= 6 { break }
                    }
                }
            }
        }

        return (labelParts.joined(separator: " "), axPlaceholder, nearby)
    }

    private func mouseFallbackAXPoint(offsetY: CGFloat = 0) -> CGPoint {
        let mouseLoc = NSEvent.mouseLocation
        let primaryHeight = NSScreen.screens.first?.frame.height ?? 1080.0
        return CGPoint(x: mouseLoc.x + 8, y: (primaryHeight - mouseLoc.y) + offsetY)
    }
}

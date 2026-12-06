import Foundation

/// Rolling in-memory per-app keystroke buffer (never persisted to disk).
/// Used as a fallback context source when a GUI app's Accessibility tree
/// does not expose `AXValue` or `AXStringForRange`.
public struct KeystrokeBuffer: Equatable, Sendable {
    public let maxCharacters: Int
    public private(set) var activeBundleId: String?
    public private(set) var text: String

    public init(maxCharacters: Int = 256) {
        self.maxCharacters = max(1, maxCharacters)
        self.activeBundleId = nil
        self.text = ""
    }

    public mutating func append(_ characters: String, forBundleId bundleId: String) {
        if let current = activeBundleId, current != bundleId {
            text = ""
        }
        activeBundleId = bundleId

        for scalar in characters.unicodeScalars {
            if scalar == "\n" || scalar == "\r" {
                text = ""
                continue
            }
            // Ignore control characters (except space/tab)
            if CharacterSet.controlCharacters.contains(scalar) && scalar != "\t" {
                continue
            }
            text.unicodeScalars.append(scalar)
        }

        if text.count > maxCharacters {
            text = String(text.suffix(maxCharacters))
        }
    }

    public mutating func backspace(forBundleId bundleId: String) {
        if let current = activeBundleId, current != bundleId {
            text = ""
            activeBundleId = bundleId
            return
        }
        if !text.isEmpty {
            text.removeLast()
        }
    }

    public mutating func clear() {
        text = ""
    }

    public mutating func handleAppSwitch(to bundleId: String) {
        if activeBundleId != bundleId {
            text = ""
            activeBundleId = bundleId
        }
    }
}

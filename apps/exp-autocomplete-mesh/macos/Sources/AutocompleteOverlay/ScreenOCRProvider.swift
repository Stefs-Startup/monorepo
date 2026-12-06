import AppKit
import CoreGraphics
import Foundation
@preconcurrency import ScreenCaptureKit
import Vision

public actor ScreenOCRProvider {
    private struct CacheKey: Hashable {
        let pid: pid_t
        let gridX: Int
        let gridY: Int
        let windowTitle: String
    }

    private struct CacheEntry {
        let lines: [String]
        let capturedAt: Date
    }

    private var cache: [CacheKey: CacheEntry] = [:]
    private let cacheTTL: TimeInterval = 4.0

    public init() {}

    public nonisolated func hasPermission() -> Bool {
        CGPreflightScreenCaptureAccess()
    }

    public nonisolated func openScreenRecordingSettings() {
        guard let url = URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture") else {
            return
        }
        NSWorkspace.shared.open(url)
    }

    public func cachedLines(
        axCaretOrigin: CGPoint,
        appPid: pid_t,
        windowTitle: String
    ) -> [String]? {
        let key = makeKey(axCaretOrigin: axCaretOrigin, appPid: appPid, windowTitle: windowTitle)
        guard let entry = cache[key] else { return nil }
        if Date().timeIntervalSince(entry.capturedAt) > cacheTTL {
            cache.removeValue(forKey: key)
            return nil
        }
        return entry.lines
    }

    public func captureNearbyTextLines(
        axCaretOrigin: CGPoint,
        appPid: pid_t,
        windowTitle: String
    ) async -> [String] {
        guard CGPreflightScreenCaptureAccess() else {
            return []
        }

        let key = makeKey(axCaretOrigin: axCaretOrigin, appPid: appPid, windowTitle: windowTitle)
        if let entry = cache[key], Date().timeIntervalSince(entry.capturedAt) <= cacheTTL {
            return entry.lines
        }

        do {
            let content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true)
            guard let display = content.displays.first(where: { $0.frame.contains(axCaretOrigin) }) ?? content.displays.first else {
                return []
            }

            let ownPid = ProcessInfo.processInfo.processIdentifier
            let selfWindows = content.windows.filter { $0.owningApplication?.processID == ownPid }
            let filter = SCContentFilter(display: display, excludingWindows: selfWindows)

            // Capture surrounding prose above and to the left of the caret
            let relX = axCaretOrigin.x - display.frame.origin.x
            let relY = axCaretOrigin.y - display.frame.origin.y
            let rawX = max(0, relX - 320)
            let rawY = max(0, relY - 220)
            let width = min(640, max(120, display.frame.width - rawX))
            let height = min(260, max(60, display.frame.height - rawY))
            let cropRect = CGRect(x: rawX, y: rawY, width: width, height: height)

            let config = SCStreamConfiguration()
            config.sourceRect = cropRect
            config.width = max(120, Int(cropRect.width * 2))
            config.height = max(60, Int(cropRect.height * 2))
            config.showsCursor = false
            config.scalesToFit = false

            let image = try await SCScreenshotManager.captureImage(contentFilter: filter, configuration: config)
            let lines = recognizeFastLines(from: image)

            if cache.count > 24 {
                cache.removeAll(keepingCapacity: true)
            }
            cache[key] = CacheEntry(lines: lines, capturedAt: Date())
            return lines
        } catch {
            return []
        }
    }

    private func makeKey(axCaretOrigin: CGPoint, appPid: pid_t, windowTitle: String) -> CacheKey {
        CacheKey(
            pid: appPid,
            gridX: Int(axCaretOrigin.x / 60.0),
            gridY: Int(axCaretOrigin.y / 40.0),
            windowTitle: windowTitle
        )
    }

    private func recognizeFastLines(from image: CGImage) -> [String] {
        autoreleasepool {
            let request = VNRecognizeTextRequest()
            request.recognitionLevel = .fast
            request.usesLanguageCorrection = false
            request.minimumTextHeight = 0.03

            let handler = VNImageRequestHandler(cgImage: image, options: [:])
            do {
                try handler.perform([request])
            } catch {
                return []
            }
            guard let observations = request.results else { return [] }
            // Vision origin is bottom-left; sort top-to-bottom by descending maxY
            let sorted = observations.sorted { $0.boundingBox.maxY > $1.boundingBox.maxY }
            return sorted.compactMap { $0.topCandidates(1).first?.string }
        }
    }
}

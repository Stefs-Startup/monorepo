import CoreGraphics
import Foundation

public struct ScreenBounds: Equatable, Sendable {
    public let frame: CGRect
    public let visibleFrame: CGRect
    public let isPrimary: Bool

    public init(frame: CGRect, visibleFrame: CGRect? = nil, isPrimary: Bool = false) {
        self.frame = frame
        self.visibleFrame = visibleFrame ?? frame
        self.isPrimary = isPrimary
    }
}

public enum OverlayGeometry {
    /// Converts a point from macOS Accessibility (top-left origin on primary screen, +Y downward)
    /// to Cocoa screen coordinates (bottom-left origin on primary screen, +Y upward).
    public static func axPointToCocoa(
        _ axPoint: CGPoint,
        primaryScreenHeight: CGFloat
    ) -> CGPoint {
        CGPoint(
            x: axPoint.x,
            y: primaryScreenHeight - axPoint.y
        )
    }

    /// Computes the Cocoa NSWindow frame for a ghost-text overlay aligned to an AX caret position,
    /// clamping within the visible bounds of the target display in multi-monitor setups.
    public static func windowFrame(
        axCaretOrigin: CGPoint,
        caretHeight: CGFloat,
        overlaySize: CGSize,
        screens: [ScreenBounds]
    ) -> CGRect {
        let primaryScreen = screens.first(where: \.isPrimary) ?? screens.first
        let primaryHeight = primaryScreen?.frame.height ?? 1080.0

        let cocoaCaretTop = axPointToCocoa(axCaretOrigin, primaryScreenHeight: primaryHeight)
        // Align the overlay vertically with the caret line.
        // In Cocoa (+Y up), the top of the caret is cocoaCaretTop.y, so placing the
        // window's top edge at cocoaCaretTop.y puts origin.y at cocoaCaretTop.y - overlaySize.height.
        let effectiveHeight = max(overlaySize.height, caretHeight)
        var origin = CGPoint(
            x: cocoaCaretTop.x,
            y: cocoaCaretTop.y - effectiveHeight
        )

        if let targetScreen = screenContaining(cocoaPoint: cocoaCaretTop, in: screens) ?? primaryScreen {
            let visible = targetScreen.visibleFrame
            let maxX = max(visible.minX, visible.maxX - overlaySize.width)
            let maxY = max(visible.minY, visible.maxY - overlaySize.height)
            origin.x = min(max(origin.x, visible.minX), maxX)
            origin.y = min(max(origin.y, visible.minY), maxY)
        }

        return CGRect(origin: origin, size: overlaySize)
    }

    private static func screenContaining(
        cocoaPoint: CGPoint,
        in screens: [ScreenBounds]
    ) -> ScreenBounds? {
        if let exact = screens.first(where: { $0.frame.contains(cocoaPoint) }) {
            return exact
        }
        // Fallback: pick the screen whose frame center is closest to cocoaPoint.
        return screens.min { lhs, rhs in
            let lDist = hypot(lhs.frame.midX - cocoaPoint.x, lhs.frame.midY - cocoaPoint.y)
            let rDist = hypot(rhs.frame.midX - cocoaPoint.x, rhs.frame.midY - cocoaPoint.y)
            return lDist < rDist
        }
    }
}

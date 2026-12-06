import CoreGraphics
import Testing
@testable import AutocompleteCore

@Suite("OverlayGeometryTests")
struct OverlayGeometryTests {
    @Test("AX top-left point converts to Cocoa bottom-left point")
    func axPointToCocoaPrimaryScreen() {
        let cocoa = OverlayGeometry.axPointToCocoa(
            CGPoint(x: 200, y: 100),
            primaryScreenHeight: 1080
        )
        #expect(cocoa == CGPoint(x: 200, y: 980))
    }

    @Test("windowFrame clamps to primary screen visible bounds")
    func windowFrameClampsToPrimaryVisibleBounds() {
        let primary = ScreenBounds(
            frame: CGRect(x: 0, y: 0, width: 1440, height: 900),
            visibleFrame: CGRect(x: 0, y: 40, width: 1440, height: 835),
            isPrimary: true
        )

        // Near right edge: x=1400 with width=200 should clamp to 1240
        let frame = OverlayGeometry.windowFrame(
            axCaretOrigin: CGPoint(x: 1400, y: 100),
            caretHeight: 18,
            overlaySize: CGSize(width: 200, height: 24),
            screens: [primary]
        )

        #expect(abs(frame.origin.x - 1240) < 0.01)
        // cocoaCaretTop.y = 900 - 100 = 800; window origin.y = 800 - 24 = 776
        #expect(abs(frame.origin.y - 776) < 0.01)
        #expect(frame.size == CGSize(width: 200, height: 24))
    }

    @Test("windowFrame handles multi-monitor secondary display to the right")
    func windowFrameMultiMonitorSecondaryToRight() {
        let primary = ScreenBounds(
            frame: CGRect(x: 0, y: 0, width: 1920, height: 1080),
            visibleFrame: CGRect(x: 0, y: 0, width: 1920, height: 1055),
            isPrimary: true
        )
        let secondary = ScreenBounds(
            frame: CGRect(x: 1920, y: 0, width: 2560, height: 1440),
            visibleFrame: CGRect(x: 1920, y: 0, width: 2560, height: 1415),
            isPrimary: false
        )

        // Caret on secondary display at x=2100, axY=200 -> cocoaY = 1080 - 200 = 880
        let frame = OverlayGeometry.windowFrame(
            axCaretOrigin: CGPoint(x: 2100, y: 200),
            caretHeight: 20,
            overlaySize: CGSize(width: 300, height: 24),
            screens: [primary, secondary]
        )

        #expect(abs(frame.origin.x - 2100) < 0.01)
        #expect(abs(frame.origin.y - 856) < 0.01)
    }
}

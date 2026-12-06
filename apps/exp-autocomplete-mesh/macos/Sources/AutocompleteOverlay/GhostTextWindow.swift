import AppKit
import AutocompleteCore

public final class GhostTextWindow: NSPanel {
    private let textField: NSTextField
    private let container: NSView

    public init() {
        self.textField = NSTextField(labelWithString: "")
        self.container = NSView(frame: NSRect(x: 0, y: 0, width: 320, height: 22))

        super.init(
            contentRect: NSRect(x: 0, y: 0, width: 320, height: 22),
            styleMask: [.borderless, .nonactivatingPanel],
            backing: .buffered,
            defer: false
        )

        isOpaque = false
        backgroundColor = .clear
        ignoresMouseEvents = true
        level = .popUpMenu
        hasShadow = false
        collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .ignoresCycle]

        container.wantsLayer = true
        container.layer?.backgroundColor = NSColor.clear.cgColor
        container.layer?.borderWidth = 0

        textField.font = NSFont.systemFont(ofSize: 13.5, weight: .regular)
        textField.textColor = NSColor(calibratedWhite: 0.56, alpha: 0.68)
        textField.backgroundColor = .clear
        textField.drawsBackground = false
        textField.lineBreakMode = .byTruncatingTail
        textField.translatesAutoresizingMaskIntoConstraints = false

        container.addSubview(textField)

        NSLayoutConstraint.activate([
            textField.leadingAnchor.constraint(equalTo: container.leadingAnchor, constant: 1),
            textField.trailingAnchor.constraint(lessThanOrEqualTo: container.trailingAnchor, constant: -2),
            textField.centerYAnchor.constraint(equalTo: container.centerYAnchor),
        ])

        contentView = container
    }

    public func showSuggestion(
        _ suggestion: String,
        axCaretOrigin: CGPoint,
        caretHeight: CGFloat = 18.0,
        useMonospace: Bool = false
    ) {
        let singleLine = suggestion.replacingOccurrences(of: "\n", with: " ")
        textField.stringValue = singleLine

        let fontSize = max(12.0, min(caretHeight * 0.76, 20.0))
        let font = useMonospace
            ? NSFont.monospacedSystemFont(ofSize: fontSize, weight: .regular)
            : NSFont.systemFont(ofSize: fontSize, weight: .regular)
        textField.font = font
        textField.textColor = NSColor(calibratedWhite: 0.56, alpha: 0.68)

        let measured = (singleLine as NSString).size(withAttributes: [.font: font])
        let overlaySize = CGSize(
            width: min(max(measured.width + 6, 24), 520),
            height: max(caretHeight, 16)
        )

        let screenBounds = NSScreen.screens.enumerated().map { index, screen in
            ScreenBounds(
                frame: screen.frame,
                visibleFrame: screen.visibleFrame,
                isPrimary: index == 0
            )
        }

        let targetFrame = OverlayGeometry.windowFrame(
            axCaretOrigin: axCaretOrigin,
            caretHeight: caretHeight,
            overlaySize: overlaySize,
            screens: screenBounds
        )
        setFrame(targetFrame, display: true)
        orderFrontRegardless()
    }

    public func hideOverlay() {
        orderOut(nil)
    }
}

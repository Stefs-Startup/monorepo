import Testing
@testable import AutocompleteCore

@Suite("KeystrokeBufferTests")
struct KeystrokeBufferTests {
    @Test("Appends printable text and caps at maxCharacters")
    func appendAndCap() {
        var buffer = KeystrokeBuffer(maxCharacters: 10)
        buffer.append("hello ", forBundleId: "com.apple.Notes")
        buffer.append("world!", forBundleId: "com.apple.Notes")
        #expect(buffer.text == "llo world!")
        #expect(buffer.activeBundleId == "com.apple.Notes")
    }

    @Test("Backspace removes trailing character safely")
    func backspaceBehavior() {
        var buffer = KeystrokeBuffer()
        buffer.append("func", forBundleId: "com.apple.dt.Xcode")
        buffer.backspace(forBundleId: "com.apple.dt.Xcode")
        #expect(buffer.text == "fun")

        buffer.backspace(forBundleId: "com.apple.dt.Xcode")
        buffer.backspace(forBundleId: "com.apple.dt.Xcode")
        buffer.backspace(forBundleId: "com.apple.dt.Xcode")
        buffer.backspace(forBundleId: "com.apple.dt.Xcode")
        #expect(buffer.text == "")
    }

    @Test("Newline and explicit clear reset buffer")
    func newlineAndClearReset() {
        var buffer = KeystrokeBuffer()
        buffer.append("Thank you", forBundleId: "com.tinyspeck.slackmacgap")
        buffer.append("\n", forBundleId: "com.tinyspeck.slackmacgap")
        #expect(buffer.text == "")

        buffer.append("Sounds good", forBundleId: "com.tinyspeck.slackmacgap")
        buffer.clear()
        #expect(buffer.text == "")
    }

    @Test("App switch resets buffer")
    func appSwitchReset() {
        var buffer = KeystrokeBuffer()
        buffer.append("secret", forBundleId: "com.app.one")
        buffer.handleAppSwitch(to: "com.app.two")
        #expect(buffer.text == "")
        #expect(buffer.activeBundleId == "com.app.two")

        buffer.append("hello", forBundleId: "com.app.three")
        #expect(buffer.text == "hello")
        #expect(buffer.activeBundleId == "com.app.three")
    }
}

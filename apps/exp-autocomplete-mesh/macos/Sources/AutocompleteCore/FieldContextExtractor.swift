import Foundation

public struct FieldContext: Equatable, Sendable {
    public let fieldLabel: String
    public let placeholder: String
    public let windowTitle: String
    public let ocrSnippet: String

    public var hasFieldSignal: Bool {
        !fieldLabel.isEmpty || !placeholder.isEmpty || !ocrSnippet.isEmpty
    }

    public init(
        fieldLabel: String,
        placeholder: String,
        windowTitle: String,
        ocrSnippet: String
    ) {
        self.fieldLabel = fieldLabel
        self.placeholder = placeholder
        self.windowTitle = windowTitle
        self.ocrSnippet = ocrSnippet
    }
}

public enum FieldContextExtractor {
    public static func extract(
        axTitle: String?,
        axDescription: String?,
        axPlaceholder: String?,
        axTitleElementText: String?,
        windowTitle: String?,
        nearbyLabels: [String] = [],
        ocrLines: [String] = [],
        maxSnippetChars: Int = 480
    ) -> FieldContext {
        let labelCandidates = [axTitleElementText, axTitle, axDescription]
            .compactMap { cleanText($0) }
        var seenLabels = Set<String>()
        var uniqueLabels: [String] = []
        for candidate in labelCandidates {
            let key = candidate.lowercased()
            if seenLabels.insert(key).inserted {
                uniqueLabels.append(candidate)
            }
        }
        let fieldLabel = uniqueLabels.joined(separator: " ")

        let placeholder = cleanText(axPlaceholder) ?? ""
        let cleanWindowTitle = cleanText(windowTitle) ?? ""

        var seenOCR = Set<String>()
        var snippetParts: [String] = []
        for raw in nearbyLabels + ocrLines {
            guard let line = cleanText(raw), line.count >= 2 else { continue }
            let key = line.lowercased()
            if seenOCR.insert(key).inserted {
                snippetParts.append(line)
            }
        }
        let joinedOCR = snippetParts.joined(separator: " | ")
        let ocrSnippet = joinedOCR.count > maxSnippetChars
            ? String(joinedOCR.prefix(maxSnippetChars))
            : joinedOCR

        return FieldContext(
            fieldLabel: fieldLabel,
            placeholder: placeholder,
            windowTitle: cleanWindowTitle,
            ocrSnippet: ocrSnippet
        )
    }

    private static func cleanText(_ raw: String?) -> String? {
        guard let raw else { return nil }
        let collapsed = raw
            .components(separatedBy: .whitespacesAndNewlines)
            .filter { !$0.isEmpty }
            .joined(separator: " ")
            .trimmingCharacters(in: .whitespacesAndNewlines)
        return collapsed.isEmpty ? nil : collapsed
    }

    /// Extracts the most recent complete natural-language sentence (>= 18 chars) from a prefix
    /// when ended by sentence punctuation or submitted via Return.
    public static func extractCompletedSentence(from text: String, submitted: Bool = false) -> String? {
        let trimmedRight = text.replacingOccurrences(of: "[ \\t]+$", with: "", options: .regularExpression)
        guard !trimmedRight.isEmpty else { return nil }

        let lastScalar = trimmedRight.unicodeScalars.last
        let hasTerminalPunctuation = lastScalar == "." || lastScalar == "!" || lastScalar == "?"
        guard submitted || hasTerminalPunctuation else {
            return nil
        }

        // Take only the current line or final clause since the previous newline.
        let lastLine: Substring
        if let nl = trimmedRight.lastIndex(where: { $0 == "\n" || $0 == "\r" }) {
            lastLine = trimmedRight[trimmedRight.index(after: nl)...]
        } else {
            lastLine = trimmedRight[...]
        }

        let lineStr = String(lastLine).trimmingCharacters(in: .whitespacesAndNewlines)
        guard lineStr.count >= 18 else { return nil }

        // If punctuated sentence follows an earlier sentence on the same line, grab only the latest sentence.
        let searchEnd = lineStr.index(before: lineStr.endIndex)
        let candidate: String
        if searchEnd > lineStr.startIndex,
           let prevBoundary = lineStr[..<searchEnd].lastIndex(where: { $0 == "." || $0 == "!" || $0 == "?" })
        {
            let start = lineStr.index(after: prevBoundary)
            candidate = String(lineStr[start...]).trimmingCharacters(in: .whitespacesAndNewlines)
        } else {
            candidate = lineStr
        }

        guard candidate.count >= 18, candidate.count <= 200 else {
            return nil
        }
        return candidate
    }
}

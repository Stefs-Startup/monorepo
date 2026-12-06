import Foundation

public enum IPCConstants {
    public static let defaultSocketPath = "/tmp/sovereign-autocomplete.sock"
    public static let defaultMaxTokens = 16
    public static let defaultTimeoutMs = 2.0
}

public enum IPCOperation: String, Codable, Equatable, Sendable {
    case complete
    case accept
    case reject
    case observe
    case health
}

public struct CompleteRequest: Codable, Equatable, Sendable {
    public let op: IPCOperation
    public let id: String
    public let prefix: String
    public let appBundleId: String
    public let maxTokens: Int
    public let fieldLabel: String?
    public let placeholder: String?
    public let windowTitle: String?
    public let ocrContext: String?
    public let activityContext: String?

    enum CodingKeys: String, CodingKey {
        case op
        case id
        case prefix
        case appBundleId = "app_bundle_id"
        case maxTokens = "max_tokens"
        case fieldLabel = "field_label"
        case placeholder
        case windowTitle = "window_title"
        case ocrContext = "ocr_context"
        case activityContext = "activity_context"
    }

    public init(
        id: String,
        prefix: String,
        appBundleId: String,
        maxTokens: Int = IPCConstants.defaultMaxTokens,
        fieldLabel: String? = nil,
        placeholder: String? = nil,
        windowTitle: String? = nil,
        ocrContext: String? = nil,
        activityContext: String? = nil
    ) {
        self.op = .complete
        self.id = id
        self.prefix = prefix
        self.appBundleId = appBundleId
        self.maxTokens = maxTokens
        self.fieldLabel = fieldLabel
        self.placeholder = placeholder
        self.windowTitle = windowTitle
        self.ocrContext = ocrContext
        self.activityContext = activityContext
    }
}

public struct AcceptRequest: Codable, Equatable, Sendable {
    public let op: IPCOperation
    public let id: String
    public let prefix: String
    public let completion: String
    public let appBundleId: String

    enum CodingKeys: String, CodingKey {
        case op
        case id
        case prefix
        case completion
        case appBundleId = "app_bundle_id"
    }

    public init(
        id: String,
        prefix: String,
        completion: String,
        appBundleId: String
    ) {
        self.op = .accept
        self.id = id
        self.prefix = prefix
        self.completion = completion
        self.appBundleId = appBundleId
    }
}

public struct RejectRequest: Codable, Equatable, Sendable {
    public let op: IPCOperation
    public let id: String
    public let prefix: String
    public let completion: String
    public let reason: String
    public let appBundleId: String

    enum CodingKeys: String, CodingKey {
        case op
        case id
        case prefix
        case completion
        case reason
        case appBundleId = "app_bundle_id"
    }

    public init(
        id: String,
        prefix: String,
        completion: String,
        reason: String,
        appBundleId: String
    ) {
        self.op = .reject
        self.id = id
        self.prefix = prefix
        self.completion = completion
        self.reason = reason
        self.appBundleId = appBundleId
    }
}

public struct ObserveRequest: Codable, Equatable, Sendable {
    public let op: IPCOperation
    public let id: String
    public let text: String
    public let appBundleId: String

    enum CodingKeys: String, CodingKey {
        case op
        case id
        case text
        case appBundleId = "app_bundle_id"
    }

    public init(
        id: String,
        text: String,
        appBundleId: String
    ) {
        self.op = .observe
        self.id = id
        self.text = text
        self.appBundleId = appBundleId
    }
}

public struct HealthRequest: Codable, Equatable, Sendable {
    public let op: IPCOperation
    public let id: String

    public init(id: String) {
        self.op = .health
        self.id = id
    }
}

public struct CompleteResponse: Codable, Equatable, Sendable {
    public let id: String
    public let ok: Bool
    public let suggestion: String?
    public let latencyMs: Double?
    public let adapterVersion: String?
    public let engine: String?
    public let error: String?

    enum CodingKeys: String, CodingKey {
        case id
        case ok
        case suggestion
        case latencyMs = "latency_ms"
        case adapterVersion = "adapter_version"
        case engine
        case error
    }

    public init(
        id: String,
        ok: Bool,
        suggestion: String? = nil,
        latencyMs: Double? = nil,
        adapterVersion: String? = nil,
        engine: String? = nil,
        error: String? = nil
    ) {
        self.id = id
        self.ok = ok
        self.suggestion = suggestion
        self.latencyMs = latencyMs
        self.adapterVersion = adapterVersion
        self.engine = engine
        self.error = error
    }
}

public struct AcceptResponse: Codable, Equatable, Sendable {
    public let id: String
    public let ok: Bool
    public let recorded: Bool?
    public let error: String?

    public init(
        id: String,
        ok: Bool,
        recorded: Bool? = nil,
        error: String? = nil
    ) {
        self.id = id
        self.ok = ok
        self.recorded = recorded
        self.error = error
    }
}

public struct HealthResponse: Codable, Equatable, Sendable {
    public let id: String
    public let ok: Bool
    public let status: String?
    public let adapterVersion: String?
    public let adapterSha256: String?
    public let engine: String?
    public let walEntries: Int?
    public let error: String?

    enum CodingKeys: String, CodingKey {
        case id
        case ok
        case status
        case adapterVersion = "adapter_version"
        case adapterSha256 = "adapter_sha256"
        case engine
        case walEntries = "wal_entries"
        case error
    }

    public init(
        id: String,
        ok: Bool,
        status: String? = nil,
        adapterVersion: String? = nil,
        adapterSha256: String? = nil,
        engine: String? = nil,
        walEntries: Int? = nil,
        error: String? = nil
    ) {
        self.id = id
        self.ok = ok
        self.status = status
        self.adapterVersion = adapterVersion
        self.adapterSha256 = adapterSha256
        self.engine = engine
        self.walEntries = walEntries
        self.error = error
    }
}

public enum IPCProtocolError: Error, Equatable, Sendable {
    case encodingFailed(String)
    case decodingFailed(String)
    case emptyPayload
}

public enum NDJSONCodec {
    public static func encodeLine<T: Encodable>(_ value: T) throws -> Data {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys]
        do {
            var data = try encoder.encode(value)
            data.append(0x0A) // '\n'
            return data
        } catch {
            throw IPCProtocolError.encodingFailed(error.localizedDescription)
        }
    }

    public static func decodeLine<T: Decodable>(_ type: T.Type, from data: Data) throws -> T {
        guard let raw = String(data: data, encoding: .utf8) else {
            throw IPCProtocolError.decodingFailed("Invalid UTF-8 payload")
        }
        return try decodeLineString(type, from: raw)
    }

    public static func decodeLineString<T: Decodable>(_ type: T.Type, from line: String) throws -> T {
        let trimmed = line.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty, let lineData = trimmed.data(using: .utf8) else {
            throw IPCProtocolError.emptyPayload
        }
        let decoder = JSONDecoder()
        do {
            return try decoder.decode(T.self, from: lineData)
        } catch {
            throw IPCProtocolError.decodingFailed(error.localizedDescription)
        }
    }
}

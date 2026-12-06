import AutocompleteCore
import Darwin
import Foundation

public enum UnixSocketError: Error, LocalizedError {
    case socketCreationFailed(Int32)
    case pathTooLong(String)
    case connectFailed(Int32, String)
    case writeFailed(Int32)
    case readFailed(Int32)
    case timeout

    public var errorDescription: String? {
        switch self {
        case let .socketCreationFailed(code):
            return "socket() failed with errno \(code)"
        case let .pathTooLong(path):
            return "Unix socket path exceeds sun_path limit: \(path)"
        case let .connectFailed(code, path):
            return "connect(\(path)) failed with errno \(code)"
        case let .writeFailed(code):
            return "write() failed with errno \(code)"
        case let .readFailed(code):
            return "read() failed with errno \(code)"
        case .timeout:
            return "Unix socket I/O timed out"
        }
    }
}

public final class UnixSocketClient: Sendable {
    public let socketPath: String
    public let timeoutMs: Double

    public init(
        socketPath: String = IPCConstants.defaultSocketPath,
        timeoutMs: Double = 350.0
    ) {
        self.socketPath = socketPath
        self.timeoutMs = timeoutMs
    }

    public func complete(_ request: CompleteRequest) throws -> CompleteResponse {
        let payload = try NDJSONCodec.encodeLine(request)
        let responseData = try sendAndReceiveLine(payload)
        return try NDJSONCodec.decodeLine(CompleteResponse.self, from: responseData)
    }

    public func accept(_ request: AcceptRequest) throws -> AcceptResponse {
        let payload = try NDJSONCodec.encodeLine(request)
        let responseData = try sendAndReceiveLine(payload)
        return try NDJSONCodec.decodeLine(AcceptResponse.self, from: responseData)
    }

    public func reject(_ request: RejectRequest) throws -> AcceptResponse {
        let payload = try NDJSONCodec.encodeLine(request)
        let responseData = try sendAndReceiveLine(payload)
        return try NDJSONCodec.decodeLine(AcceptResponse.self, from: responseData)
    }

    public func observe(_ request: ObserveRequest) throws -> AcceptResponse {
        let payload = try NDJSONCodec.encodeLine(request)
        let responseData = try sendAndReceiveLine(payload)
        return try NDJSONCodec.decodeLine(AcceptResponse.self, from: responseData)
    }

    public func health(_ request: HealthRequest = HealthRequest(id: UUID().uuidString)) throws -> HealthResponse {
        let payload = try NDJSONCodec.encodeLine(request)
        let responseData = try sendAndReceiveLine(payload)
        return try NDJSONCodec.decodeLine(HealthResponse.self, from: responseData)
    }

    private func sendAndReceiveLine(_ payload: Data) throws -> Data {
        let fd = Darwin.socket(AF_UNIX, SOCK_STREAM, 0)
        guard fd >= 0 else {
            throw UnixSocketError.socketCreationFailed(errno)
        }
        defer { Darwin.close(fd) }

        var tv = makeTimeval(ms: timeoutMs)
        _ = Darwin.setsockopt(fd, SOL_SOCKET, SO_RCVTIMEO, &tv, socklen_t(MemoryLayout<timeval>.size))
        _ = Darwin.setsockopt(fd, SOL_SOCKET, SO_SNDTIMEO, &tv, socklen_t(MemoryLayout<timeval>.size))

        var addr = sockaddr_un()
        addr.sun_family = sa_family_t(AF_UNIX)
        let maxPathLen = MemoryLayout.size(ofValue: addr.sun_path)
        let pathCString = socketPath.utf8CString
        guard pathCString.count <= maxPathLen else {
            throw UnixSocketError.pathTooLong(socketPath)
        }

        withUnsafeMutablePointer(to: &addr.sun_path) { ptr in
            ptr.withMemoryRebound(to: CChar.self, capacity: maxPathLen) { cPtr in
                for (index, byte) in pathCString.enumerated() {
                    cPtr[index] = byte
                }
            }
        }

        let connectResult = withUnsafePointer(to: &addr) { ptr in
            ptr.withMemoryRebound(to: sockaddr.self, capacity: 1) { sockPtr in
                Darwin.connect(fd, sockPtr, socklen_t(MemoryLayout<sockaddr_un>.size))
            }
        }
        guard connectResult == 0 else {
            throw UnixSocketError.connectFailed(errno, socketPath)
        }

        try payload.withUnsafeBytes { rawBuffer in
            guard let baseAddress = rawBuffer.baseAddress else { return }
            var totalWritten = 0
            while totalWritten < rawBuffer.count {
                let written = Darwin.write(fd, baseAddress.advanced(by: totalWritten), rawBuffer.count - totalWritten)
                if written <= 0 {
                    if errno == EAGAIN || errno == EWOULDBLOCK {
                        throw UnixSocketError.timeout
                    }
                    throw UnixSocketError.writeFailed(errno)
                }
                totalWritten += written
            }
        }

        var response = Data()
        var buffer = [UInt8](repeating: 0, count: 4096)
        while true {
            let bytesRead = Darwin.read(fd, &buffer, buffer.count)
            if bytesRead > 0 {
                response.append(contentsOf: buffer[0..<bytesRead])
                if buffer[0..<bytesRead].contains(0x0A) {
                    break
                }
            } else if bytesRead == 0 {
                break
            } else {
                if errno == EAGAIN || errno == EWOULDBLOCK {
                    throw UnixSocketError.timeout
                }
                throw UnixSocketError.readFailed(errno)
            }
        }

        if let newlineIndex = response.firstIndex(of: 0x0A) {
            return response.subdata(in: 0..<newlineIndex)
        }
        return response
    }

    private func makeTimeval(ms: Double) -> timeval {
        let clampedMs = max(0.5, ms)
        let totalMicroseconds = Int(clampedMs * 1000.0)
        return timeval(
            tv_sec: totalMicroseconds / 1_000_000,
            tv_usec: __darwin_suseconds_t(totalMicroseconds % 1_000_000)
        )
    }
}

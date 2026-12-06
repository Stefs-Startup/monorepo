import Testing
@testable import AutocompleteCore

@Suite("IPCProtocolTests")
struct IPCProtocolTests {
    @Test("CompleteRequest encodes as NDJSON line and round-trips")
    func completeRequestEncodeDecode() throws {
        let req = CompleteRequest(
            id: "req-1",
            prefix: "func greet(",
            appBundleId: "com.apple.dt.Xcode",
            maxTokens: 24
        )
        let data = try NDJSONCodec.encodeLine(req)
        #expect(String(data: data, encoding: .utf8)?.hasSuffix("\n") == true)

        let decoded = try NDJSONCodec.decodeLine(CompleteRequest.self, from: data)
        #expect(decoded == req)
    }

    @Test("AcceptRequest encodes and round-trips")
    func acceptRequestEncodeDecode() throws {
        let req = AcceptRequest(
            id: "req-2",
            prefix: "let x = ",
            completion: "42",
            appBundleId: "com.microsoft.VSCode"
        )
        let data = try NDJSONCodec.encodeLine(req)
        let decoded = try NDJSONCodec.decodeLine(AcceptRequest.self, from: data)
        #expect(decoded == req)
    }

    @Test("RejectRequest and ObserveRequest encode and round-trip")
    func rejectAndObserveRequestsEncodeDecode() throws {
        let rejectReq = RejectRequest(
            id: "rej-1",
            prefix: "Maybe ",
            completion: "later.",
            reason: "escape",
            appBundleId: "com.google.Chrome"
        )
        let rejectData = try NDJSONCodec.encodeLine(rejectReq)
        let decodedReject = try NDJSONCodec.decodeLine(RejectRequest.self, from: rejectData)
        #expect(decodedReject == rejectReq)

        let obsReq = ObserveRequest(
            id: "obs-1",
            text: "Shipping the tiny transformer improvement today.",
            appBundleId: "com.apple.Notes"
        )
        let obsData = try NDJSONCodec.encodeLine(obsReq)
        let decodedObs = try NDJSONCodec.decodeLine(ObserveRequest.self, from: obsData)
        #expect(decodedObs == obsReq)
    }

    @Test("HealthRequest encodes and round-trips")
    func healthRequestEncodeDecode() throws {
        let req = HealthRequest(id: "health-1")
        let data = try NDJSONCodec.encodeLine(req)
        let decoded = try NDJSONCodec.decodeLine(HealthRequest.self, from: data)
        #expect(decoded == req)
    }

    @Test("CompleteResponse decodes with additive daemon fields")
    func completeResponseDecodesWithAdditiveDaemonFields() throws {
        let raw = """
        {"id":"req-1","ok":true,"suggestion":"name: String)","completion":"name: String)","latency_ms":1.45,"adapter_version":"v1.2.0","engine":"local-fast","budget_exceeded":false,"error":null}
        """
        let resp = try NDJSONCodec.decodeLineString(CompleteResponse.self, from: raw)
        #expect(resp.id == "req-1")
        #expect(resp.ok)
        #expect(resp.suggestion == "name: String)")
        #expect(resp.latencyMs == 1.45)
        #expect(resp.adapterVersion == "v1.2.0")
        #expect(resp.engine == "local-fast")
        #expect(resp.error == nil)
    }

    @Test("HealthResponse decodes with additive daemon fields")
    func healthResponseDecodesWithAdditiveDaemonFields() throws {
        let raw = """
        {"id":"h-1","ok":true,"status":"ok","adapter_version":"v1.0.0","adapter_sha256":"abc123","engine":"local-fast","wal_entries":12,"wal_cursor":12,"requests_served":50,"uptime_ms":1024,"error":null}
        """
        let resp = try NDJSONCodec.decodeLineString(HealthResponse.self, from: raw)
        #expect(resp.id == "h-1")
        #expect(resp.ok)
        #expect(resp.status == "ok")
        #expect(resp.adapterVersion == "v1.0.0")
        #expect(resp.adapterSha256 == "abc123")
        #expect(resp.walEntries == 12)
        #expect(resp.error == nil)
    }

    @Test("Empty NDJSON line throws emptyPayload")
    func emptyPayloadThrows() {
        #expect(throws: IPCProtocolError.emptyPayload) {
            _ = try NDJSONCodec.decodeLineString(HealthResponse.self, from: "   \n")
        }
    }
}

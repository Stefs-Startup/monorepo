package com.pocketchef.demo

import androidx.datastore.preferences.core.PreferenceDataStoreFactory
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.stringPreferencesKey
import com.pocketchef.demo.data.DataStoreServerConfigRepository
import com.pocketchef.demo.data.InMemoryServerConfigRepository
import com.pocketchef.demo.data.LocalChefAgentTransport
import com.pocketchef.demo.data.OkHttpRemoteEvalClient
import com.pocketchef.demo.data.PersistedAppConfig
import com.pocketchef.demo.data.RemoteMemoryCodec
import com.pocketchef.demo.data.RemoteSseA2UiTransport
import com.pocketchef.demo.data.SwitchableChefTransport
import com.pocketchef.demo.domain.a2ui.A2UiActionBody
import com.pocketchef.demo.domain.a2ui.A2UiClientActionEnvelope
import com.pocketchef.demo.domain.a2ui.A2UiComponentDef
import com.pocketchef.demo.domain.a2ui.A2UiStreamEvent
import com.pocketchef.demo.domain.a2ui.A2UiSurfaceStore
import com.pocketchef.demo.domain.a2ui.MY_KITCHEN_SURFACE_ID
import com.pocketchef.demo.ui.renderer.extractChefBubbleInsights
import com.pocketchef.demo.domain.model.Allergen
import com.pocketchef.demo.domain.model.ConnectionState
import com.pocketchef.demo.domain.model.DeviceContext
import com.pocketchef.demo.domain.model.EvalRating
import com.pocketchef.demo.domain.model.EvalTag
import com.pocketchef.demo.domain.model.ImplicitSignalEvent
import com.pocketchef.demo.domain.model.KitchenModuleType
import com.pocketchef.demo.domain.model.RelationshipMemory
import com.pocketchef.demo.domain.model.TransportMode
import com.pocketchef.demo.domain.model.TurnFeedbackSubmission
import com.pocketchef.demo.domain.model.ZeroPiiScrubber
import com.pocketchef.demo.ui.PocketChefViewModel
import com.pocketchef.demo.ui.RuntimeConnectionRefs
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.toList
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import okhttp3.OkHttpClient
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.SocketPolicy
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import java.util.concurrent.TimeUnit

@OptIn(ExperimentalCoroutinesApi::class)
class RemoteSseAndEvalTest {

    @get:Rule
    val tempFolder = TemporaryFolder()

    @Test
    fun `ADR-007 domain package contains zero android or androidx imports`() {
        val candidates = listOf(
            File("src/main/java/com/pocketchef/demo/domain"),
            File("app/src/main/java/com/pocketchef/demo/domain"),
        )
        val domainDir = candidates.firstOrNull { it.isDirectory }
            ?: error("Could not locate domain directory from ${File(".").absolutePath}")

        val kotlinFiles = domainDir.walkTopDown().filter { it.isFile && it.extension == "kt" }.toList()
        assertTrue("Expected Kotlin source files under domain/", kotlinFiles.isNotEmpty())

        for (file in kotlinFiles) {
            val badImports = file.readLines().filter { line ->
                val trimmed = line.trim()
                trimmed.startsWith("import android.") || trimmed.startsWith("import androidx.")
            }
            assertTrue("ADR-007 violation in ${file.name}: $badImports", badImports.isEmpty())
        }
    }

    @Test
    fun `REQ-PC-14 RemoteSseA2UiTransport streams incremental SSE frames with traceparent and syncs memory`() = runTest {
        val server = MockWebServer()
        server.start()
        try {
            val sseBody = buildString {
                append("id: 1\n")
                append("event: meta\n")
                append("""data: {"traceId":"0123456789abcdef0123456789abcdef","turnId":"turn_2","sessionId":"s-1","agentMode":"gemini","calibrationVersion":2,"activeDirectives":["INCREASE_CULINARY_SPECIFICITY"],"fallbackUsed":false}""")
                append("\n\n")
                append("id: 2\n")
                append("event: a2ui\n")
                append("""data: {"version":"1.0","createSurface":{"surfaceId":"turn_2","catalogId":"pocketchef/relationship-ui/v1","components":[{"id":"root","component":"ColumnShell","children":["b"]},{"id":"b","component":"ChefBubble","text":"Cool pan off heat before adding cheese."}]}}""")
                append("\n\n")
                append("id: 3\n")
                append("event: memory\n")
                append("""data: {"learnedFacts":[{"id":"fact_household","category":"Household","summary":"Family of 4"}],"hardAllergens":["PEANUT","SESAME"],"culinaryNotes":[],"graduatedModules":[],"declinedOffers":[],"vetoedVenueIds":[],"askedTopics":["household","allergens"],"userTurnCount":1}""")
                append("\n\n")
                append("id: 4\n")
                append("event: done\n")
                append("""data: {"traceId":"0123456789abcdef0123456789abcdef","turnId":"turn_2","sessionId":"s-1","frameCount":1,"latencyMs":42,"policyRevision":2,"fallbackUsed":false}""")
                append("\n\n")
            }
            server.enqueue(
                MockResponse()
                    .setResponseCode(200)
                    .setHeader("Content-Type", "text/event-stream; charset=utf-8")
                    .setBody(sseBody),
            )

            val baseUrl = server.url("/").toString().trimEnd('/')
            val remote = RemoteSseA2UiTransport(
                baseUrlProvider = { baseUrl },
                sessionIdProvider = { "sess-live-1" },
            )

            val events = remote.sendMessage("How do I make cacio e pepe?").toList()
            val req = server.takeRequest(2, TimeUnit.SECONDS)!!
            assertEquals("/api/v1/chef/stream", req.path)
            assertEquals("android", req.getHeader("X-Pocket-Chef-Surface"))
            val reqBody = req.body.readUtf8()
            assertTrue("Expected Android deviceContext in stream payload: $reqBody", "\"surface\":\"android\"" in reqBody)
            assertTrue("Expected supportsCamera=true in stream payload: $reqBody", "\"supportsCamera\":true" in reqBody)
            assertTrue("Expected health_connect in stream payload: $reqBody", "\"healthPlatform\":\"health_connect\"" in reqBody)
            val traceparent = req.getHeader("traceparent").orEmpty()
            assertTrue("Expected W3C traceparent, got $traceparent", Regex("""^00-[0-9a-f]{32}-[0-9a-f]{16}-01$""").matches(traceparent))

            val frames = events.filterIsInstance<A2UiStreamEvent.Frame>()
            assertEquals(1, frames.size)
            val metas = events.filterIsInstance<A2UiStreamEvent.TurnMeta>()
            assertTrue(metas.any { it.meta.agentMode == "gemini" && it.meta.calibrationVersion == 2 })

            val mem = remote.currentMemorySnapshot()
            assertEquals("Family of 4", mem.learnedFacts.single().summary)
            assertEquals(setOf(Allergen.PEANUT, Allergen.SESAME), mem.hardAllergens)
            assertEquals(1, mem.userTurnCount)
        } finally {
            server.shutdown()
        }
    }

    @Test
    fun `REQ-PC-14 SwitchableChefTransport falls back cleanly on HTTP 503 and first-frame timeout preserving memory`() = runTest {
        val server = MockWebServer()
        server.start()
        try {
            val baseUrl = server.url("/").toString().trimEnd('/')
            var latestState = ConnectionState.LOCAL_ONLY
            val local = LocalChefAgentTransport(frameDelayMs = 0L)
            val remote = RemoteSseA2UiTransport(
                baseUrlProvider = { baseUrl },
                sessionIdProvider = { "sess-fb" },
                client = OkHttpClient.Builder()
                    .connectTimeout(500, TimeUnit.MILLISECONDS)
                    .readTimeout(500, TimeUnit.MILLISECONDS)
                    .build(),
                firstFrameTimeoutMs = 250L,
            )
            val switchable = SwitchableChefTransport(
                remoteTransport = remote,
                localTransport = local,
                baseUrlProvider = { baseUrl },
                transportModeProvider = { TransportMode.AUTO_REMOTE },
                onConnectionStateChanged = { latestState = it },
            )

            // Seed memory locally first
            switchable.startSession().toList()
            local.sendMessage("My son has a peanut allergy").toList()
            switchable.restoreState(local.currentMemorySnapshot(), local.currentPolicy())

            // Case 1: HTTP 503 fallback
            server.enqueue(MockResponse().setResponseCode(503).setBody("unavailable"))
            val fbEvents = switchable.sendMessage("Show 2 quick 15-min ideas").toList()
            assertEquals(ConnectionState.OFFLINE_FALLBACK, latestState)
            assertTrue(fbEvents.any { it is A2UiStreamEvent.FallbackNotice })
            assertTrue(fbEvents.any { it is A2UiStreamEvent.Frame })
            assertTrue(Allergen.PEANUT in switchable.currentMemorySnapshot().hardAllergens)

            // Case 2: First-frame timeout fallback (server accepts connection then stalls)
            server.enqueue(MockResponse().setSocketPolicy(SocketPolicy.NO_RESPONSE))
            val timeoutEvents = switchable.sendMessage("We have chicken thighs and spinach").toList()
            assertEquals(ConnectionState.OFFLINE_FALLBACK, latestState)
            assertTrue(timeoutEvents.any { it is A2UiStreamEvent.FallbackNotice })
            assertTrue(timeoutEvents.any { it is A2UiStreamEvent.Frame })
        } finally {
            server.shutdown()
        }
    }

    @Test
    fun `REQ-PC-12 client firewall blocks adversarial peanut leak in remote SSE frame and falls back safely`() = runTest {
        val server = MockWebServer()
        server.start()
        try {
            val baseUrl = server.url("/").toString().trimEnd('/')
            val rogueFrame = """
                {"version":"1.0","createSurface":{"surfaceId":"turn_2","components":[{"id":"root","component":"ColumnShell","children":["b"]},{"id":"b","component":"ChefBubble","text":"Try Thai peanut satay skewers tonight!"}]}}
            """.trimIndent()
            server.enqueue(
                MockResponse()
                    .setResponseCode(200)
                    .setHeader("Content-Type", "text/event-stream")
                    .setBody("event: a2ui\ndata: $rogueFrame\n\nevent: done\ndata: {\"turnId\":\"turn_2\"}\n\n"),
            )

            val local = LocalChefAgentTransport(frameDelayMs = 0L)
            val remote = RemoteSseA2UiTransport(baseUrlProvider = { baseUrl }, sessionIdProvider = { "s-guard" })
            val switchable = SwitchableChefTransport(
                remoteTransport = remote,
                localTransport = local,
                baseUrlProvider = { baseUrl },
                transportModeProvider = { TransportMode.AUTO_REMOTE },
            )
            local.startSession().toList()
            local.sendMessage("Severe peanut allergy").toList()
            switchable.restoreState(local.currentMemorySnapshot())

            val events = switchable.sendMessage("Show 2 quick 15-min ideas").toList()
            assertTrue(events.any { it is A2UiStreamEvent.FallbackNotice })
            val emittedFrames = events.filterIsInstance<A2UiStreamEvent.Frame>().map { it.rawJson }.joinToString("\n")
            assertFalse("Peanut satay leaked past remote firewall!", "satay" in emittedFrames.lowercase())
        } finally {
            server.shutdown()
        }
    }

    @Test
    fun `REQ-PC-14 DataStore persists memory notes and graduated modules across relaunch and recovers corrupt JSON`() = runTest {
        val dispatcher = StandardTestDispatcher(testScheduler)
        Dispatchers.setMain(dispatcher)
        val dsScope = CoroutineScope(SupervisorJob() + dispatcher)
        val prefsFile = File(tempFolder.newFolder("ds_relaunch"), "pocket_chef_prefs.preferences_pb")
        val dataStore = PreferenceDataStoreFactory.create(scope = dsScope, produceFile = { prefsFile })
        val repo = DataStoreServerConfigRepository(dataStore)

        try {
            val vm1 = PocketChefViewModel(
                transport = LocalChefAgentTransport(frameDelayMs = 0L),
                configRepository = repo,
                ioDispatcher = dispatcher,
            )
            advanceUntilIdle()

            vm1.sendUserMessage("Family of 4 with peanut allergy")
            advanceUntilIdle()
            vm1.sendUserMessage("How do I get a silky cacio e pepe emulsion?")
            advanceUntilIdle()
            vm1.onA2UiAction(
                A2UiClientActionEnvelope(
                    action = A2UiActionBody(
                        name = "notes.save",
                        surfaceId = "turn_3",
                        sourceComponentId = "chef_note",
                        context = buildJsonObject {
                            put("noteId", "note_cacio_emulsion")
                            put("title", "Silky Cacio e Pepe Emulsion")
                            put("category", "Technique")
                            put("summary", "Cool pan off heat.")
                            put("bullets", buildJsonArray { add(JsonPrimitive("Whisk slowly")) })
                        },
                    ),
                ),
            )
            advanceUntilIdle()
            vm1.onA2UiAction(
                A2UiClientActionEnvelope(
                    action = A2UiActionBody(
                        name = "surface.graduate",
                        surfaceId = "turn_4",
                        sourceComponentId = "grad_chef_notes",
                        context = buildJsonObject { put("moduleId", KitchenModuleType.CHEF_NOTES.id) },
                    ),
                ),
            )
            advanceUntilIdle()

            // Simulate app relaunch with brand-new ViewModel against same DataStore file
            val vm2 = PocketChefViewModel(
                transport = LocalChefAgentTransport(frameDelayMs = 0L),
                configRepository = DataStoreServerConfigRepository(dataStore),
                ioDispatcher = dispatcher,
            )
            advanceUntilIdle()

            val restoredState = vm2.uiState.value
            assertTrue(Allergen.PEANUT in restoredState.memory.hardAllergens)
            assertEquals("Family of 4", restoredState.memory.householdNote)
            assertEquals(1, restoredState.memory.culinaryNotes.size)
            assertTrue(KitchenModuleType.CHEF_NOTES in restoredState.memory.graduatedModules)
            val mkSurface = restoredState.storeState.surfaces.getValue(MY_KITCHEN_SURFACE_ID)
            assertEquals(listOf("CulinaryNoteCard"), A2UiSurfaceStore.orderedChildrenOf(mkSurface).map { it.component })

            // Dirty-state recovery: write corrupt JSON directly to DataStore and relaunch
            dataStore.edit { it[stringPreferencesKey("relationship_memory_json")] = "{corrupt_not_json" }
            val vm3 = PocketChefViewModel(
                transport = LocalChefAgentTransport(frameDelayMs = 0L),
                configRepository = DataStoreServerConfigRepository(dataStore),
                ioDispatcher = dispatcher,
            )
            advanceUntilIdle()
            assertTrue(vm3.uiState.value.memory.learnedFacts.isEmpty())
            assertTrue(vm3.uiState.value.memory.culinaryNotes.isEmpty())
            assertNotNull(vm3.uiState.value.fallbackNotice)
        } finally {
            dsScope.cancel()
            Dispatchers.resetMain()
        }
    }

    @Test
    fun `REQ-PC-15 Zero-PII eval queue scrubs PII honors FIFO bounds retries with backoff and calibrates next turn`() = runTest {
        val dispatcher = StandardTestDispatcher(testScheduler)
        Dispatchers.setMain(dispatcher)
        val queueFile = File(tempFolder.root, "eval_queue.jsonl")
        val server = MockWebServer()
        server.start()

        try {
            val baseUrl = server.url("/").toString().trimEnd('/')
            var callbackPolicyRevision = 0
            val evalClient = OkHttpRemoteEvalClient(
                queueFile = queueFile,
                backoffDelaysMs = listOf(10L, 20L, 40L, 80L),
                ioDispatcher = dispatcher,
                onPolicyUpdated = { callbackPolicyRevision = it.revision },
            )

            // 1. Zero-PII scrubber verification
            val rawEmail = "alice.chef@example.com"
            val rawBearer = "Bearer super_secret_token_999"
            val rawYa29 = "ya29.a0AfH6SMBxSecretToken"
            val rawJwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ1c2VyMTIzIn0.signatureVal"
            val scrubbed = ZeroPiiScrubber.scrubSensitiveText(
                "Contact $rawEmail using $rawBearer and $rawYa29 and $rawJwt ?token=abc123",
            )
            assertFalse(rawEmail in scrubbed)
            assertFalse("super_secret_token_999" in scrubbed)
            assertFalse("ya29." in scrubbed)
            assertFalse("eyJhbGci" in scrubbed)
            assertFalse("abc123" in scrubbed)

            val pseudo = ZeroPiiScrubber.pseudonymizeSessionId("alice@example.com")
            assertNotEquals("alice@example.com", pseudo)
            assertEquals(16, pseudo.length)

            // 2. ViewModel feedback calibration updates local fallback immediately before network flush
            val vm = PocketChefViewModel(
                transport = LocalChefAgentTransport(frameDelayMs = 0L),
                configRepository = InMemoryServerConfigRepository(PersistedAppConfig(sessionId = "user-raw-id-42")),
                evalReporter = evalClient,
                ioDispatcher = dispatcher,
            )
            advanceUntilIdle()

            vm.sendUserMessage("We have chicken thighs and spinach")
            advanceUntilIdle()
            vm.selectTurnRating("turn_2", EvalRating.COACH)
            vm.toggleTurnFeedbackTag("turn_2", EvalTag.OVERBEARING)
            vm.updateTurnFeedbackComment("turn_2", "Too pushy $rawEmail $rawBearer $rawYa29")
            vm.submitTurnFeedback("turn_2")
            advanceUntilIdle()

            // Verify eval_queue.jsonl contains zero PII
            val diskText = queueFile.readText()
            assertFalse(rawEmail in diskText)
            assertFalse("super_secret_token_999" in diskText)
            assertFalse("ya29." in diskText)
            assertFalse("user-raw-id-42" in diskText)

            // Verify immediate local calibration suppresses graduation offer on very next offline turn
            assertTrue(vm.uiState.value.activePolicy.suppressUnsolicitedGraduations)
            vm.sendUserMessage("Add milk and avocados to my grocery list")
            advanceUntilIdle()
            val turn3Surface = vm.uiState.value.storeState.surfaces.getValue("turn_3")
            assertTrue(
                "Calibrated policy must suppress GraduationOfferCard on turn_N+1",
                A2UiSurfaceStore.orderedChildrenOf(turn3Surface).none { it.component == "GraduationOfferCard" },
            )

            // 3. Transient 503 x2 followed by 202 Accepted flushes queue atomically
            server.enqueue(MockResponse().setResponseCode(503))
            server.enqueue(MockResponse().setResponseCode(503))
            server.enqueue(
                MockResponse()
                    .setResponseCode(202)
                    .setBody("""{"accepted":1,"deduplicated":0,"policyRevision":5,"activePolicy":{"revision":5,"activeDirectives":["DEFER_GRADUATION_OFFERS"],"suppressUnsolicitedGraduations":true,"graduationCooldownTurns":3,"maxQuickReplies":3}}"""),
            )
            // Signal flush 202
            server.enqueue(MockResponse().setResponseCode(202).setBody("""{"accepted":1,"deduplicated":0}"""))

            val flushRes = evalClient.flushPending(baseUrl)
            assertEquals(0, flushRes.remainingCount)
            assertTrue(flushRes.flushedCount >= 1)
            assertEquals(5, callbackPolicyRevision)
            assertTrue(queueFile.readText().isBlank())

            // 4. Poisoned 400 payload is dropped cleanly without blocking future records
            evalClient.enqueueSignal(
                ImplicitSignalEvent(
                    eventId = "sig_bad",
                    sessionId = "s1",
                    turnId = "turn_2",
                    signalType = "wire_error",
                    timestampIso = "2026-12-07T00:00:00Z",
                ),
            )
            server.enqueue(MockResponse().setResponseCode(400).setBody("bad payload"))
            val poisonFlush = evalClient.flushPending(baseUrl)
            assertEquals(0, poisonFlush.remainingCount)
            assertEquals(1, poisonFlush.droppedMalformedCount)
            assertTrue(queueFile.readText().isBlank())

            // 5. FIFO queue bound <= 500 lines
            for (i in 1..510) {
                evalClient.enqueueFeedback(
                    TurnFeedbackSubmission(
                        eventId = "ev_$i",
                        sessionId = "s-fifo",
                        turnId = "turn_2",
                        rating = EvalRating.HELPFUL,
                        timestampIso = "2026-12-07T00:00:00Z",
                    ),
                )
            }
            assertEquals(500, evalClient.pendingCount())
            val lines = queueFile.readLines().filter { it.isNotBlank() }
            assertEquals(500, lines.size)
            assertFalse("\"ev_1\"" in lines.first())
            assertTrue("\"ev_11\"" in lines.first())
        } finally {
            server.shutdown()
            Dispatchers.resetMain()
        }
    }

    @Test
    fun `G2_4 RemoteMemoryCodec round-trips deviceContext and RemoteSseA2UiTransport fetchSession hydrates Web-Mobile sync`() = runTest {
        val original = RelationshipMemory(
            hardAllergens = setOf(Allergen.GLUTEN, Allergen.DAIRY),
            userTurnCount = 3,
            deviceContext = DeviceContext(
                surface = "android",
                supportsCamera = true,
                healthPlatform = "health_connect",
                healthConnected = true,
                healthGoalSummary = "High-protein mornings & steady energy",
            ),
        )
        val encoded = RemoteMemoryCodec.encodeMemory(original)
        val decoded = RemoteMemoryCodec.decodeMemorySafe(encoded).getOrThrow()
        assertEquals(original.deviceContext, decoded.deviceContext)
        assertEquals(original.hardAllergens, decoded.hardAllergens)

        // Legacy JSON without deviceContext decodes cleanly with null deviceContext
        val legacyDecoded = RemoteMemoryCodec.decodeMemorySafe("""{"learnedFacts":[],"userTurnCount":1}""").getOrThrow()
        assertEquals(null, legacyDecoded.deviceContext)
        assertEquals(1, legacyDecoded.userTurnCount)

        // fetchSession calls GET /api/v1/sessions/:sessionId and updates transport snapshots
        val server = MockWebServer()
        server.start()
        try {
            server.enqueue(
                MockResponse()
                    .setResponseCode(200)
                    .setHeader("Content-Type", "application/json")
                    .setBody(
                        """
                        {
                          "sessionId": "sync-sess-42",
                          "turnCount": 2,
                          "policyRevision": 4,
                          "policy": {
                            "revision": 4,
                            "activeDirectives": ["INCREASE_CULINARY_SPECIFICITY"],
                            "maxQuickReplies": 4
                          },
                          "memory": {
                            "learnedFacts": [{"id": "f1", "category": "Health", "summary": "Prefers high-protein meals"}],
                            "hardAllergens": ["PEANUT"],
                            "knownIngredients": [{"id": "ing_eggs", "name": "Eggs", "note": "On hand", "used": false}],
                            "userTurnCount": 2,
                            "deviceContext": {
                              "surface": "web",
                              "supportsCamera": false,
                              "healthPlatform": "none",
                              "healthConnected": true,
                              "healthGoalSummary": "Post-run protein focus"
                            }
                          }
                        }
                        """.trimIndent(),
                    ),
            )

            val baseUrl = server.url("/").toString().trimEnd('/')
            val remote = RemoteSseA2UiTransport(
                baseUrlProvider = { baseUrl },
                sessionIdProvider = { "sync-sess-42" },
            )
            val snapshot = remote.fetchSession("sync-sess-42").getOrThrow()
            val req = server.takeRequest(2, TimeUnit.SECONDS)!!
            assertEquals("GET", req.method)
            assertEquals("/api/v1/sessions/sync-sess-42", req.path)
            assertTrue(Regex("""^00-[0-9a-f]{32}-[0-9a-f]{16}-01$""").matches(req.getHeader("traceparent").orEmpty()))

            assertEquals("sync-sess-42", snapshot.sessionId)
            assertEquals(4, snapshot.policyRevision)
            assertEquals(4, remote.currentPolicy().revision)
            assertEquals(setOf(Allergen.PEANUT), remote.currentMemorySnapshot().hardAllergens)
            assertEquals("Post-run protein focus", remote.currentMemorySnapshot().deviceContext?.healthGoalSummary)
            assertEquals(true, remote.currentMemorySnapshot().deviceContext?.healthConnected)
            assertEquals(1, remote.currentMemorySnapshot().knownIngredients.size)
        } finally {
            server.shutdown()
        }
    }

    @Test
    fun `extractChefBubbleInsights parses multi-kind insights with bullets and deduplicates whyThisFits`() {
        val emptyModel = buildJsonObject {}

        // 1. Multi-insight array with overlapping whyThisFits deduplicates why_it_fits
        val multiDef = A2UiComponentDef(
            id = "chef_bubble",
            component = "ChefBubble",
            props = buildJsonObject {
                put("text", "Try soft-scrambled eggs over warm oats.")
                put("whyThisFits", "Fits your 8-minute morning routine.")
                put(
                    "insights",
                    buildJsonArray {
                        add(
                            buildJsonObject {
                                put("kind", "why_it_fits")
                                put("title", "Why this fits you")
                                put("body", "Fits your 8-minute morning routine.")
                            },
                        )
                        add(
                            buildJsonObject {
                                put("kind", "pantry_swaps")
                                put("title", "Pantry & easy swaps")
                                put("body", "Uses only everyday staples you already have.")
                                put(
                                    "bullets",
                                    buildJsonArray {
                                        add(JsonPrimitive("Swap oats for warm rice if preferred."))
                                        add(JsonPrimitive("Finish with black pepper."))
                                    },
                                )
                            },
                        )
                    },
                )
            },
        )
        val parsedMulti = extractChefBubbleInsights(emptyModel, multiDef)
        assertEquals(2, parsedMulti.size)
        assertEquals("why_it_fits", parsedMulti[0].kind)
        assertEquals("pantry_swaps", parsedMulti[1].kind)
        assertEquals(2, parsedMulti[1].bullets.size)

        // 2. Legacy ChefBubble with only whyThisFits falls back cleanly to 1 insight row
        val legacyDef = A2UiComponentDef(
            id = "chef_bubble",
            component = "ChefBubble",
            props = buildJsonObject {
                put("text", "Warm toast and eggs.")
                put("whyThisFits", "Fast and high protein.")
            },
        )
        val parsedLegacy = extractChefBubbleInsights(emptyModel, legacyDef)
        assertEquals(1, parsedLegacy.size)
        assertEquals("why_it_fits", parsedLegacy[0].kind)
        assertEquals("Why this fits you", parsedLegacy[0].title)
        assertEquals("Fast and high protein.", parsedLegacy[0].body)
    }

    @Test
    fun `DataStoreServerConfigRepository uses baked-in Tailscale default on fresh install and respects explicit Clear URL`() = runTest {
        val dispatcher = StandardTestDispatcher(testScheduler)
        val dsScope = CoroutineScope(SupervisorJob() + dispatcher)
        val prefsFile = File(tempFolder.newFolder("ds_default_url"), "pocket_chef_prefs.preferences_pb")
        val dataStore = PreferenceDataStoreFactory.create(scope = dsScope, produceFile = { prefsFile })
        val repo = DataStoreServerConfigRepository(dataStore)

        try {
            // 1. Fresh install picks up baked-in BuildConfig Tailscale HTTPS URL
            val fresh = repo.loadConfig()
            assertEquals(BuildConfig.DEFAULT_POCKET_CHEF_SERVER_URL, fresh.serverUrl)
            assertTrue(fresh.serverUrl.startsWith("https://"))

            // 2. Explicit Clear URL persists empty string and does NOT revert to default
            repo.saveServerUrl("")
            val cleared = repo.loadConfig()
            assertEquals("", cleared.serverUrl)

            // 3. Re-saving custom Tailscale URL normalizes trailing slash
            repo.saveServerUrl("https://raspberrypi.tail9b71e5.ts.net:8787/")
            val custom = repo.loadConfig()
            assertEquals("https://raspberrypi.tail9b71e5.ts.net:8787", custom.serverUrl)
        } finally {
            dsScope.cancel()
        }
    }
}
